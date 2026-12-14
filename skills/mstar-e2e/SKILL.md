---
name: mstar-e2e
description: Separately requested E2E / real-browser / device / installed-deployment verification. Load only for an explicit request or `amazing-e2e-check`; never from routine development acceptance or missing screenshots.
---

# Independent E2E Verification

## Load Order

Read `mstar-harness-core` first on `lead`/`standard` startup; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol. PM/executor role routes → `mstar-roles` only when identity resolution is needed; host tools → `mstar-host` only when needed. The workflow shell requires no external skill, CLI or MCP; an authorized scenario may load the selected `mstar-verification` § Execution practice and its actual helper.

## Scope

This is an explicitly requested verification workflow, separate from development iterations and routine development acceptance. Trigger phrases include “run these E2E scenarios”, “verify on this device”, “check the installed deployment”, and `/amazing-e2e-check`. A UI diff, missing screenshot, failed unit test, or reviewer suggestion does not authorize it.

External-dependency language in a development AC (live API, provider receipt, authenticated/named host or account, installed plugin/artifact, a device, deployed environment) does not itself trigger this skill. Prepare rewrites that AC to isolated/local proof; only the user's separate explicit scenario authorization triggers real-environment verification. A development plan's owner-confirmed `visual-e2e` mode is local capture of that plan's own final task, not this workflow: its gates stay in `mstar-phase-gates`, while `mstar-verification` § Execution owns evidence mapping, tool selection and helper fallbacks.

## Workflow

`lead`: PM orchestrates and the dispatched `ops-engineer` runs the scenarios.

1. **PM scopes the request.** Record the existing user authorization, build/ref, environment/device, named scenarios and expected results, permitted side effects, capability, and report path. Select those scenarios from the target project's feature map — the user-visible feature, the path that reaches it, and the evidence that proves it. When the project keeps none, the request stands unselected: scope each scenario from what the user named, and record in the report that the project has no map, so this run is the only record of the path. Drive the scenarios with the project's reusable driver when one exists; driving ad hoc costs tokens and leaves steps nobody can re-run. This selection governs this workflow only and never becomes a development acceptance gate. Ask only for missing required inputs; never infer production, accounts, or devices. Reuse relevant knowledge without a new global scan.
2. **PM registers independent work.** Use existing workflow `type: plan`, its own workflow/plan IDs and working context. Workflow states (read through the public workflow view against current authority) are `running | paused | completed | failed | stopped`; plan rows use `Todo → InProgress → InReview → Done/Blocked`. Do not insert an iteration phase, development acceptance gate, or automatic QC tri-review into a verification-only run. The scenario rows registered here are the legitimate exception to the "never a development plan's task" boundary in `mstar-harness-core` § 定向执行与验证边界 — that boundary governs development plans, not this verification-only workflow.
3. **PM dispatches ops.** Use the front matter keys `execute_as: ops-engineer`, `task_category: evidence-collection`, `delegation: forbidden`, and the existing Scope / Inputs / Constraints / Evidence Required / Acceptance Criteria body sections. The category selects `mstar-verification` § Execution and `mstar-roles/references/evidence-collection.md`; it does not broaden the scenario authority. Pass the concrete report path under `{WORKFLOW_DIR}/<workflow-id>/reports/e2e.md`. Ops executes only the named scenarios and records actual results using `references/report-template.md`.
4. **Run independent scenarios concurrently** when sessions, devices, data, and writable state are isolated. Serialize shared state. Stop when the assigned scenarios finish; new environments or broader suites need matching user authorization.
5. **PM reviews the scoped report and closes.** `InReview` means report acceptance against the scenario list, not another broad code review. Ops returns evidence and cannot mark Done. PM owns the final plan/workflow state and any bounded repair handoff; preserve the originating iteration's state and unit-test evidence.

### direct verification

`direct`: `/amazing-e2e-check`, or `drt` routing an explicitly requested run, is a `direct · verification` entry — the `ops-engineer` View owns and executes the run in this session, taking the scope of steps 1 and 4 from the request itself instead of a PM Assignment. It registers no workflow, plan row or scenario row, and writes the evidence report to the caller's named path — else an existing workflow's `{WORKFLOW_DIR}/<workflow-id>/reports/e2e.md` when the request names one, else the path it states before the first check. Explicit authorization, real-environment safety and `references/report-template.md` are unchanged; a request needing repair plans, multi-plan work or delivery stops and names `pm`.

## Decision Rules

- Global scope and full-test permission remain in `mstar-harness-core` → `## 定向执行与验证边界`. Explicit E2E permission authorizes only its named scenarios; it does not authorize a full suite. Permission for a full unit suite does not imply E2E permission.
- PM never executes this workflow or launches its browser/device runner: on the lead path PM dispatches ops directly, on the direct path the caller's own authorization is the only authority. `report-only` and `Skill presets: none` do not change the executor boundary.
- Verification-only work produces the E2E report, not a Deploy Plan. Production changes, installs, restarts, destructive steps, or deployment/rollback actions require scope-specific authorization; the ops role does not create that authorization.
- A missing capability or input is `blocked` or `not-run`, never a simulated pass. Report the exact missing prerequisite without improvising another environment.
- A failed product scenario can be a completed verification run when all assigned scenarios have determinate results and findings are handed off. `workflow completed` does not mean `product passed`. Unresolved execution blocks stay explicit.
- Defects go to bounded repair assignments/plans. Repairs use affected unit checks; any real scenario retest stays in this separate workflow. Findings do not automatically reopen or block the originating iteration.

## Evidence

Use actual build/environment identity, actions or commands, output/artifact links, and one outcome per scenario: `passed | failed | not-run | blocked`. State excluded scenarios and unavailable capabilities. Never substitute mocks, static checks, old-build screenshots, or workflow status for real scenario results. Keep secrets out of the report. Map observations through `mstar-verification/references/shared/evidence-contract.md`; this report keeps its own fields and statuses.

## References

- `references/report-template.md` — load when preparing or accepting the independent verification report.
- `mstar-harness-core` → `## 定向执行与验证边界` — shared scope and authorization policy.

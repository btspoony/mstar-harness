---
name: mstar-e2e
description: "Explicit E2E, browser, device or installed-deployment verification method for the `external-e2e` verification cadence. Load only for an explicitly authorized run or `amazing-e2e-check`; never for routine development acceptance or missing screenshots."
---

# Independent E2E Verification

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the owning execution identity — `mgr` for multi-scenario non-delivery orchestration, `pm` for a bounded verification workflow, or `drt` for direct verification — together with `mstar-dispatch-gates` when that identity dispatches seats. Read `mstar-harness-core` only on demand for a lifecycle or authorization conflict.

## Scope

This is an explicitly requested verification method for the unified verification model's `external-e2e` cadence (`mstar-phase-gates/references/verification.md`), separate from development plans and routine development acceptance. Trigger phrases include “run these E2E scenarios”, “verify on this device”, “check the installed deployment”, and `/amazing-e2e-check`. A UI diff, missing screenshot, failed unit test, or reviewer suggestion does not authorize it.

External-dependency language in a development AC (live API, provider receipt, authenticated/named host or account, installed plugin/artifact, a device, deployed environment) does not itself trigger this method. Prepare rewrites that AC to isolated/local proof; only the Owner's separate explicit scenario authorization triggers real-environment verification. A development plan's owner-confirmed `verification_surface: visual` with `verification_cadence: final` is local capture of that plan's own final task, not this method.

## Workflow

1. **Scope the request.** Record the existing Owner authorization, build/ref, environment/device, named scenarios and expected results, permitted side effects, capability and report path. Select scenarios from the target project's feature map — the user-visible feature, the path that reaches it, and the evidence that proves it. When none exists, scope each scenario from what the Owner named and record in the report that the project has no map. Drive scenarios with the project's reusable driver when one exists.
2. **Register lifecycle work (`pm` only).** Only `pm` may register an independent verification-only workflow/plan with its own workflow and plan IDs and scenario rows; workflow states are `running | paused | completed | failed | stopped`; plan rows use `Todo → InProgress → InReview → Done/Blocked`. `mgr` never writes `store.db` workflow, plan or scenario rows — it dispatches and consolidates the evidence report and returns it to `pm` when lifecycle rows are needed. A verification-only workflow adds no iteration phase, development acceptance gate or automatic QC dual-review. A `drt` direct verification registers no workflow, plan row or scenario row.
3. **Dispatch or execute.** `mgr` (non-delivery multi-scenario orchestration) or `pm` (a bounded verification workflow) dispatches bounded `drt` seats with `execute_as: ops-engineer`, `task_category: evidence-collection`, `delegation: forbidden`, and the existing Scope / Inputs / Constraints / Evidence Required / Acceptance Criteria body sections; `task_category` selects `mstar-verification` § Execution and `mstar-roles/references/evidence-collection.md` without broadening scenario authority. A direct `drt` verification is the `ops-engineer` View executing in its own session under the request's authorization. Pass the concrete report path under `{WORKFLOW_DIR}/<workflow-id>/reports/e2e.md`, or the caller's named path (else state the path before the first check). Ops executes only the named scenarios and records actual results using `references/report-template.md`.
4. **Run independent scenarios concurrently** when sessions, devices, data and writable state are isolated; serialize shared state. Stop when assigned scenarios finish; new environments or broader suites need matching Owner authorization.
5. **Review and close.** The owning orchestration identity reviews the scoped report against the scenario list (`InReview` means report acceptance, not another broad code review). Ops returns evidence and never marks Done. `mgr` hands the consolidated report to `pm` for lifecycle state; `pm` owns final plan/workflow state and any bounded repair handoff, preserving the originating iteration's state and unit-test evidence. A `drt` direct verification ends with its report and registers nothing.

## Decision Rules

- Authorization, scope and side effects are the Owner's: explicit E2E permission authorizes only its named scenarios, not a full suite; full unit-suite permission does not imply E2E permission. Production changes, installs, restarts, destructive steps or deployment/rollback actions need scope-specific authorization — this method creates none.
- Execution identity follows the Layer 0 permission matrix (`mstar-dispatch-gates`): `mgr` / `pm` may dispatch `drt` ops seats; `drt` never delegates. `mgr` never registers or closes lifecycle rows — route them through `pm`. `report-only` and `Skill presets: none` do not change the executor boundary.
- Verification-only work produces the E2E report, not a Deploy Plan.
- A missing capability or input is `blocked` or `not-run`, never a simulated pass. Report the exact missing prerequisite without improvising another environment.
- A failed product scenario can be a completed verification run when all assigned scenarios have determinate results and findings are handed off. `workflow completed` does not mean `product passed`. Unresolved execution blocks stay explicit.
- Defects go to bounded repair assignments/plans. Repairs use affected unit checks; any real scenario retest stays in this separate workflow. Findings do not automatically reopen or block the originating iteration.

## Evidence

Use actual build/environment identity, actions or commands, output/artifact links, and one outcome per scenario: `passed | failed | not-run | blocked`. State excluded scenarios and unavailable capabilities. Never substitute mocks, static checks, old-build screenshots or workflow status for real scenario results. Keep secrets out of the report. Map observations through `mstar-verification/references/shared/evidence-contract.md`; this report keeps its own fields and statuses.

## References

| When | Open |
|---|---|
| Preparing or accepting the independent verification report | `references/report-template.md` |
| Running the direct command entry `/amazing-e2e-check` | `references/command-entries/amazing-e2e-check.md` |
| Checking scope and authorization boundaries | `mstar-harness-core` → `## 定向执行与验证边界` |

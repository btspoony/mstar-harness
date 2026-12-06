# UI verification mode（phase gates）

> **Load when:** a plan needs its `ui_verification_mode` declaration, a frontend plan's final visual-evidence task, or the boundary between local capture and external-environment verification. This file is the mode's single policy; every other surface points here.

## Declaration

A plan's front matter carries `ui_verification_mode` with exactly one value. A frontend deliverable is a change to a user-visible UI surface — page, component, interaction, styling, or accessibility. The owner picks the mode during Prepare and PM records that choice; the mode is never inferred from the diff.

| Value | Plan | Obligation |
|---|---|---|
| `visual-e2e` | carries a frontend deliverable | the final task below, before the PR |
| `unit-lint` | carries a frontend deliverable | existing unit/component/integration tests and lint, unchanged |
| `N/A` | no frontend deliverable | none |

- A frontend plan also declares `ui_verification_confirmation: owner-confirmed`. A missing declaration or confirmation blocks `plan(locked)`.
- Changing the mode after lock is a plan rewrite with fresh owner confirmation.
- A failed, flaky or unavailable capture is repaired or `Blocked`; it never downgrades the mode or ships as `unit-lint`.
- `unit-lint` and `N/A` add no task and remove no check the change would otherwise owe.

## The final `visual-e2e` task

The plan's last task runs before the PR is published, on the commit it ships:

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario; capture a screenshot for a simple display and a short video for a flow.
3. Record per scenario: build/ref, command, viewport and theme, expected result, actual result, outcome (`passed | failed | blocked`), artifact path.
4. Upload the artifacts once with `gh pr create|edit|comment --attach <file>`; the PR body carries the returned URLs under `## Visual evidence`. Confirm each URL resolves, then delete the local artifacts.
5. Bind evidence to the head and build that produced it; a later push that changes a verified surface recaptures only the affected scenarios.

A scenario with no determinate result is `blocked` with the missing prerequisite named. A failing scenario is a finding — fixed or disclosed — never a pass.

## Boundary

`visual-e2e` authorizes local deterministic capture and nothing more. Devices, deployed environments, live providers, named or authenticated accounts, and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow; no plan task, AC, or reviewer pulls them into development work.

Browser helpers are optional and outside the `mstar-*` load order: prefer `ego-browser`; Recordly when the host has it for flow video; then Playwright, agent-browser, or headless Chromium. An unavailable helper changes the tool, never the mode.

## Consumers

- Declaration slots, plan template and final-task branch → `mstar-artifacts/templates/plan.main.md`
- Prepare gate, quick check and minimum evidence → `mstar-phase-gates`
- Scope authority → `mstar-harness-core/references/execution-contract.md` § Verification boundaries
- Plan quality §2 → `mstar-artifacts/references/plan-quality-bar.md`
- External-environment verification → `mstar-e2e`

# UI verification mode（phase gates）

> **Load when:** a plan needs its `ui_verification_mode` declaration, a frontend plan's final visual-evidence task or its delivery tail, or the boundary between local capture and external-environment verification. This file is the mode's single policy; every other surface points here.

## Declaration

A plan's front matter carries `ui_verification_mode` with exactly one value. A frontend deliverable is a change to a user-visible UI surface — page, component, interaction, styling, or accessibility. The owner picks the mode during Prepare and PM records that choice; the mode is never inferred from the diff.

| Value | Plan | Obligation |
|---|---|---|
| `visual-e2e` | carries a frontend deliverable | the final task below for initial publication or existing-PR recapture, and the delivery tail after it |
| `unit-lint` | carries a frontend deliverable | existing unit/component/integration tests and lint, unchanged |
| `N/A` | no frontend deliverable | none |

- A frontend plan also declares `ui_verification_confirmation: owner-confirmed`. A missing declaration or confirmation blocks `plan(locked)`.
- Changing the mode after lock is a plan rewrite with fresh owner confirmation.
- A failed, flaky or unavailable capture is repaired or `Blocked`; it never downgrades the mode or ships as `unit-lint`.
- `unit-lint` and `N/A` add no task and remove no check the change would otherwise owe.

## The final `visual-e2e` task

The plan's last task runs on the commit the PR will ship. Before initial publication it completes without a PR; when a published PR receives a push that invalidates a scenario, the same task recaptures on that PR's head — evidence never stays bound to an old head:

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario; capture a screenshot for a simple display and a short video for a flow.
3. Record per scenario: build/ref, command, viewport and theme, expected result, actual result, outcome (`passed | failed | blocked`), artifact path.
4. Upload once to a temporary carrier and keep only the URLs the read-back shows — the command's exit code is not the check: `gh issue create --attach <file>` on a new carrier issue or `gh issue edit <n> --attach <file>` on the existing one, then `gh issue view <n> --json body` reads the attachments it now holds.
5. Prepare the PR body's `## Visual evidence` section from those verified URLs. Steps 3–5 are the task's completion evidence; acceptance never waits for a PR, a pending upload, or a link check.
6. Bind evidence to the head and build that produced it; a later push that changes a verified surface recaptures the affected scenarios and refreshes the carrier and prepared section.

A scenario with no determinate result is `blocked` with the missing prerequisite named.

## Delivery tail (after the PR exists)

The delivery step that publishes the PR owns the tail — the plan's final task does not:

- Publish the prepared `## Visual evidence` section; for an iteration layer PR it rides the layer body.
- Verify every URL in the published body (or the linked comment) resolves; repair a failed link with `gh pr edit --attach` plus a body refresh, or `gh pr comment --attach` read back from `gh pr view --json comments`, or `Blocked`.
- Close the carrier issue once those links resolve; the attachment assets persist.
- Delete the local artifacts last.

## Boundary

`visual-e2e` authorizes local deterministic capture and nothing more: devices, deployed environments, live providers, named or authenticated accounts and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow, and browser helpers stay optional and outside the `mstar-*` load order (prefer `ego-browser`; Recordly for flow video when available; then Playwright, agent-browser or headless Chromium). A CLI without the attachment flags is repaired by upgrading it, else `Blocked`.

## Consumers

`mstar-artifacts/templates/plan.main.md` (declaration slots and final-task branch), `mstar-phase-gates` (Prepare gate and minimum evidence), `mstar-harness-core/references/execution-contract.md` (scope authority), `mstar-artifacts/references/plan-quality-bar.md` §2, `mstar-e2e` (external environments).

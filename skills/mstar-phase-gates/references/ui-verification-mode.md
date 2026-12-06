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

The plan's last task runs on the commit the PR will ship. Before initial publication it completes without a PR; an invalidating push or a finalized delivery head recaptures the affected scenarios:

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario; capture a screenshot for a simple display and a short video for a flow.
3. Record per scenario: build/ref, command, viewport and theme, expected result, actual result, outcome (`passed | failed | blocked`), artifact path.
4. Upload to a **fresh** carrier issue — never append to an earlier one — pinned to the PR's repository: `gh issue create -R <owner/repo> --attach <file>`. Captures exclude secrets, credentials, and personal data.
5. Read the carrier body back with `gh issue view -R <owner/repo> <n> --json body` and keep only the URLs it shows; the command's exit code is not the check.
6. Prepare the PR body's `## Visual evidence` section from those URLs. Steps 3–6 are the task's completion evidence; acceptance never waits for a PR, a pending upload, or a link check.

**Head handoff.** PM Acceptance observes the accepted source head; the first publishable head can differ after an iteration delivery merge, a post-`Done` compound commit, or a further layer advance. Before opening the PR the publisher reconciles them: unchanged verified build inputs keep the original capture and record its applicability to that head; changed inputs recapture only the affected scenarios on it through this task, in a fresh carrier. A capture is never relabeled.

**Hotfix.** An owner-confirmed `visual-e2e` hotfix takes the non-compressed path: it finishes this task before a draft is opened, so the hotfix draft-first order never applies and the gate never blocks an existing draft.

## Delivery tail (after the PR exists)

The delivery step that publishes the PR owns the tail — the plan's final task does not:

- Publish the prepared `## Visual evidence` section; for an iteration layer PR it rides the layer body.
- Verify every URL in the published body (or the linked comment) resolves; repair a failed link with `gh pr edit --attach` plus a body refresh, or `gh pr comment --attach` read back from `gh pr view --json comments`, or `Blocked`.
- Close every carrier issue that supplied the published links once they resolve; the attachment assets persist.
- Delete the local artifacts last.

## Boundary

`visual-e2e` authorizes local deterministic capture and nothing more: devices, deployed environments, live providers, named or authenticated accounts and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow, and browser helpers stay optional and outside the `mstar-*` load order (prefer `ego-browser`; Recordly for flow video when available; then Playwright, agent-browser or headless Chromium). Before uploading, check each artifact against the repository's current limits and, on a size or format refusal, trim or re-encode that clip or compress that screenshot without changing the observed result, retry only that artifact, and `Blocked` when it still cannot upload; no provider limit is fixed here. A CLI without the attachment flags is repaired by upgrading it, else `Blocked`.

## Consumers

`mstar-artifacts/templates/plan.main.md` (declaration slots and final-task branch), `mstar-phase-gates` (Prepare gate and minimum evidence), `mstar-harness-core/references/execution-contract.md` (scope authority), `mstar-artifacts/references/plan-quality-bar.md` §2, `mstar-e2e` (external environments).

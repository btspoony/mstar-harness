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

The plan's last task runs on the accepted source head — the commit review and acceptance observe — and completes before a PR exists:

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario; capture a screenshot for a simple display and a short video for a flow.
3. Record per scenario: build/ref, command, capture tool and version, viewport and theme, expected result, actual result, outcome (`passed | failed | blocked`), artifact path.
4. Upload to a **fresh** carrier issue — never append to an earlier one — pinned to the PR's repository: `gh issue create -R <owner/repo> --attach <file>`. `--attach` is verified on GitHub CLI 2.104.0 (manual: https://cli.github.com/manual/gh_issue_create): probe `--help` on `gh issue create`, `gh issue edit`, `gh pr edit` and `gh pr comment` before any use, upgrade an older CLI, else `Blocked`. Captures exclude secrets, credentials, and personal data.
5. Read the carrier body back with `gh issue view -R <owner/repo> <n> --json body` and keep only the URLs it shows; the command's exit code is not the check.
6. Prepare the PR body's `## Visual evidence` section from those URLs. Steps 3–6 are the task's completion evidence; acceptance reads the completed read-back URLs (step 5) and never waits for PR publication or a later refresh.

**Head handoff.** The handoff is publisher-owned and sits outside this task, before PR creation. PM Acceptance observes the accepted source head; the first publishable head can differ after an iteration delivery merge, a post-`Done` compound commit, or a further layer advance. The publisher reconciles the capture's ref with that head: unchanged verified build inputs keep the original capture and record its applicability; changed inputs recapture only the affected scenarios on the new head through this task's steps in a fresh carrier and refresh the prepared section. A capture is never relabeled.

**Hotfix.** Owner-confirmed `visual-e2e` work never enters the compressed hotfix lane or opens a draft ahead of the ordinary route. A standalone hotfix completes this task on the accepted source head, then follows review/acceptance, `Done`, compound, the publisher's head handoff, and its own PR delivery. An iteration-owned hotfix keeps layer delivery: it creates no separate target PR, and its evidence — fresh carrier, read-back, updated section — is ready before the layer ref is published, with the publisher handoff applied to that layer head. Immediate draft creation belongs only to the compressed route.

## Capture tooling

Each scenario declares its evidence kind before any action — a still screenshot for a simple display or an interactive form, a short video for a flow — and that kind selects the capture context before anything is driven; the chosen helper's real capability is probed on this host first (version, `--help`, one throwaway capture), so an incapable helper surfaces before the run instead of as a silent substitution.

- **A still of a display or interactive form — `ego-browser`.** It drives the authorized session and captures the still; an interactive surface stays with it rather than forcing a recorder.
- **A declared flow video — the independent Playwright Chromium context, end to end.** That context drives the flow and records it: Playwright owns its own CDP session, acknowledges the screencast frames and encodes the clip, so `ego-browser` never pre-drives a scenario declared as a flow video and none of that capability transfers to another tool. The verified `ego-browser` 2.2.1 runtime exposes no stable continuous-recording API, and its restricted CDP bridge does not route screencast acknowledgements, so it is a stills and interaction helper: never attach Playwright to it and never present it as a video recorder.
- **Recordly — optional, GUI only.** The investigated release ships no official CLI and no official agent skill, so it is an operator's manual recorder/editor for a flow that needs polish, never an automation dependency and never a load-order member.
- **Remaining fallbacks.** `agent-browser` and headless Chromium cover a declared still or flow when the chosen tool is unavailable or refuses the surface; a scenario `ego-browser` already drove keeps that capture as evidence only when the scenario was declared as a still.

An incapable or missing helper is repaired, or that scenario is `Blocked` naming the exact missing capability; it never changes the mode to `unit-lint`, and a screenshot never stands in for a declared flow video.

## Delivery tail (after the PR exists)

The delivery step that publishes the PR owns the tail — the plan's final task does not:

- Publish the prepared `## Visual evidence` section; for an iteration layer PR it rides the layer body.
- Verify every URL in the published body (or the linked comment) resolves; repair a failed link with `gh pr edit --attach` plus a body refresh, or `gh pr comment --attach` read back from `gh pr view --json comments`, or `Blocked`.
- On a surface-changing push to a published PR, invalidate the affected rows, recapture them on the new head through this policy in a fresh carrier, read the URLs back, refresh the PR's `## Visual evidence` section, and re-verify before merge-ready.
- Close every carrier that supplied published links once they resolve, and close an earlier carrier once the published links entirely replace its captures; the attachment assets persist.
- Delete the local artifacts last.

## Boundary

`visual-e2e` authorizes local deterministic capture and nothing more: devices, deployed environments, live providers, named or authenticated accounts and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow, and browser helpers stay optional and outside the `mstar-*` load order, with their selection procedure owned by § Capture tooling above. Before uploading, check each artifact against the repository's current limits and, on a size or format refusal, trim or re-encode that clip or compress that screenshot without changing the observed result, retry only that artifact, and `Blocked` when it still cannot upload; no provider limit is fixed here.

Consumers: `mstar-artifacts/templates/plan.main.md` (declaration slots and final-task branch), `mstar-phase-gates` (Prepare gate and minimum evidence), `mstar-harness-core/references/execution-contract.md` (scope authority), `mstar-artifacts/references/plan-quality-bar.md` §2, `mstar-e2e` (external environments).

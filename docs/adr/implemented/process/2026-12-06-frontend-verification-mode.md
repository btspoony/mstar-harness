# ADR: Owner-confirmed frontend verification mode

Status: implemented — plans declare an owner-confirmed UI verification mode, and `visual-e2e` adds a local final evidence task with a pre-PR gate
Date: 2026-12-06
Scope: Morning Star Prepare, plan declarations, PM delivery, and PR publication

## Problem

Morning Star's former blanket prohibition on real-browser or E2E evidence inside development plans protected execution scope but denied a frontend owner any stronger local visual gate. PMs either skipped visual proof or invented an inconsistent post-hoc requirement, and each case re-litigated where the boundary sat.

## Decision

Every plan front matter carries `ui_verification_mode` with exactly one of `visual-e2e`, `unit-lint` or `N/A`. A frontend deliverable also carries `ui_verification_confirmation: owner-confirmed`: the owner picks the mode during Prepare, PM records it instead of inferring it, and a missing declaration or confirmation blocks plan lock. Changing the mode after lock is a plan rewrite with fresh confirmation.

`visual-e2e` adds the plan's final task, run on the commit the PR will ship and completed before a PR exists: build and serve locally, run each named scenario, capture a screenshot for a simple display or a short video for a flow, record build/ref, command, viewport and theme, expected and actual result, outcome and artifact path per scenario, upload once to a temporary carrier issue while keeping only the URLs a body read-back shows, and prepare the PR body's `## Visual evidence` section from them. The delivery step that publishes the PR owns the tail: it publishes the prepared section, verifies each URL in the published body, repairs a failed link with `gh pr edit|comment --attach` or `Blocked`, closes the carrier issue, and deletes the local artifacts last. Evidence binds to its head and build, and a later push recaptures only the scenarios it invalidates; a failed or unavailable capture is repaired or `Blocked`, never silently downgraded.

`unit-lint` keeps the existing unit/component/integration tests and lint and adds no task; `N/A` declares no frontend deliverable. Neither value removes a check the change owes.

The canonical policy is `skills/mstar-phase-gates/references/ui-verification-mode.md`; the plan template, phase gates, plan-quality bar, PM routing and E2E scope point at it. The mode authorizes local deterministic capture only: devices, deployed environments, live providers, named or authenticated accounts, and installed artifacts remain exclusive to an independently requested `mstar-e2e` workflow. Browser helpers stay optional and outside the `mstar-*` load order — `ego-browser`, then Recordly for flow video when available, then Playwright, agent-browser or headless Chromium.

## Alternatives considered

- **Keep the blanket development-E2E prohibition.** Rejected: it denies the owner a stronger local frontend gate and encourages inconsistent evidence practices.
- **Make visual E2E the default for every plan.** Rejected: non-frontend work pays irrelevant cost, and owner intent would be inferred rather than confirmed.
- **Commit screenshots and videos to the repository.** Rejected: the evidence is one-time review material, binary history is permanent, and the one-time GitHub attachment is the requested carrier.
- **Require Recordly or another recorder.** Rejected: helper availability varies by host and the harness must remain standalone; a recorder is optional polish, not a runtime dependency.
- **Add a new workflow kind or store column.** Rejected: the plan declaration, SDD task, acceptance report and PR body already carry what the mode needs.

## Consequences

- Plan front matter carries exactly the three values and requires `owner-confirmed` for the two frontend modes; Prepare cannot lock a frontend plan without the owner's choice, while non-frontend plans declare `N/A`.
- Every `visual-e2e` plan carries one final local task, and its PR cannot be published until the evidence is complete and bound to the current head and build; the `## Visual evidence` section makes it visible to review.
- Confirmation is a Prepare gate rather than a PR-time guess, so it cannot become ceremonial; a mode change costs a plan rewrite.
- Binary upload size and unsupported media are contained by short clips, compressed screenshots and the GitHub CLI media limits; an unsupported artifact is `Blocked` with a concrete recovery.
- Stale evidence is bounded by the head/build binding and scoped recapture rather than a full rerun.
- Helper drift costs a fallback and never a mode change, because no helper is a load-order dependency.
- One canonical reference with pointers elsewhere keeps the rule from duplicating across the corpus, and the external-environment boundary of `mstar-e2e` is unchanged.

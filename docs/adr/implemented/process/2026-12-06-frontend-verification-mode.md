# ADR: Owner-confirmed frontend verification mode

Status: implemented — plans declare an owner-confirmed UI verification mode, and `visual-e2e` adds a local final evidence task with a pre-PR gate
Date: 2026-12-06
Scope: Morning Star Prepare, plan declarations, PM delivery, and PR publication

## Problem

Morning Star's former blanket prohibition on real-browser or E2E evidence inside development plans protected execution scope but denied a frontend owner any stronger local visual gate. PMs either skipped visual proof or invented an inconsistent post-hoc requirement, and each case re-litigated where the boundary sat.

## Decision

Every plan front matter carries `ui_verification_mode` with exactly one of `visual-e2e`, `unit-lint` or `N/A`. A frontend deliverable also carries `ui_verification_confirmation: owner-confirmed`: the owner picks the mode during Prepare, PM records it instead of inferring it, and a missing declaration or confirmation blocks plan lock. Changing the mode after lock is a plan rewrite with fresh confirmation.

`visual-e2e` adds the plan's final task, run on the accepted source head: it completes before a PR exists, and the publisher reconciles that capture with the first publishable head before PR creation. It builds and serves locally, runs each named scenario, captures a screenshot for a simple display or a short video for a flow, records build/ref, command, capture tool and version, viewport and theme, expected and actual result, outcome and artifact path per scenario, uploads to a fresh carrier issue pinned to the PR's repository with `--attach` (captures exclude secrets, credentials and personal data) — a capability verified on GitHub CLI 2.104.0 and documented at https://cli.github.com/manual/gh_issue_create, with a runtime `--help` probe on `gh issue create`, `gh issue edit`, `gh pr edit` and `gh pr comment` preceding any use and an older CLI upgraded or `Blocked` — keeps only the URLs an issue-body read-back shows, and prepares the PR body's `## Visual evidence` section from them. When the first publishable head differs, the publisher keeps the original capture for unchanged build inputs with its recorded applicability and recaptures only affected scenarios on the new head in a fresh carrier; a capture is never relabeled. An owner-confirmed `visual-e2e` hotfix stays out of the compressed hotfix lane: a standalone fix publishes through its own PR after task, review and acceptance, `Done`, compound and the publisher handoff, while an iteration-owned fix creates no separate target PR and ships through its iteration layer ref once its evidence is ready on the layer head. The delivery step that publishes the PR owns the tail: it publishes the prepared section, verifies each URL in the published body, repairs a failed link with `gh pr edit|comment --attach` and the matching read-back or `Blocked`, and on a surface-changing push invalidates the affected rows, recaptures them on the new head in a fresh carrier, refreshes the section, and re-verifies before merge-ready. It then closes the carriers that supplied the published links and any carrier their captures entirely replaced, and deletes the local artifacts last. A failed or unavailable capture, or oversized or unsupported media after trim, re-encode or compression, is `Blocked`; no provider limit is fixed.

`unit-lint` keeps the existing unit/component/integration tests and lint and adds no task; `N/A` declares no frontend deliverable. Neither value removes a check the change owes.

The canonical policy is `skills/mstar-phase-gates/references/ui-verification-mode.md`; the plan template, phase gates, plan-quality bar, PM routing and E2E scope point at it. The mode authorizes local deterministic capture only: devices, deployed environments, live providers, named or authenticated accounts, and installed artifacts remain exclusive to an independently requested `mstar-e2e` workflow. Browser helpers stay optional and outside the `mstar-*` load order, and evidence kind drives the choice: `ego-browser` captures a display or an interactive still, its tested runtime offering no stable continuous recording and its tested bridge routing no screencast acknowledgements — the reason the policy forbids attaching Playwright to it; the independent Playwright Chromium context owns its own session and drives and records a declared flow video end to end as the only agent-driven flow recorder; and a manually operated Recordly — an optional GUI recorder/editor with no official CLI or agent skill, outside the agent-driven fallback order — serves only a flow that needs polish.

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
- Binary upload size and unsupported media are contained by short clips, compressed screenshots and artifact-level trim or re-encode retries; an artifact that still cannot upload is `Blocked` with a concrete recovery, and the policy fixes no provider limit.
- Stale evidence is bounded by the head/build binding, the accepted-to-publishable head handoff and scoped recapture in a fresh carrier rather than a full rerun or an appended old attachment.
- Helper drift costs a still-only fallback or a repaired/blocked flow scenario, never a mode change or a screenshot passed off as a flow video, because no helper is a load-order dependency.
- One canonical reference with pointers elsewhere keeps the rule from duplicating across the corpus, and the external-environment boundary of `mstar-e2e` is unchanged.

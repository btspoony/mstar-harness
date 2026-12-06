# ADR: Owner-confirmed frontend verification mode

Status: proposed — approved direction; implementation has not started
Date: 2026-12-06
Scope: Morning Star Prepare, plan declarations, PM Acceptance, and PR delivery

## Problem

Morning Star currently prohibits real-browser or E2E evidence inside development plans. That boundary protects execution scope, but it also prevents a frontend owner from choosing a stronger local visual gate before implementation. PMs therefore either skip visual proof or invent an inconsistent post-hoc requirement. The process needs a durable, owner-confirmed choice that is settled in Prepare and enforced before a PR is published, without weakening the separate `mstar-e2e` boundary for devices, deployments, live providers, and authenticated accounts.

## Proposal

Add a required plan declaration `ui_verification_mode` with exactly three values:

- `visual-e2e` — recommended for frontend work. The plan's final task runs deterministic local build/serve scenarios and produces a screenshot for a simple display or a short video for a flow. Every named scenario records build/ref, command, viewport/theme, expected and actual result, outcome, and artifact path. Evidence is uploaded once to GitHub with `gh pr create|edit|comment --attach`; the PR carries the resulting attachment URLs, and local artifacts are discarded after upload verification.
- `unit-lint` — no additional visual-E2E task. Existing unit/component/integration tests and lint remain required; the mode never reduces an existing quality gate.
- `N/A` — no frontend deliverable.

A frontend plan must also declare `ui_verification_confirmation: owner-confirmed`. The owner chooses the mode during Prepare; a later change requires a plan rewrite and fresh confirmation. Failed or unavailable visual evidence is repaired or Blocked, never silently downgraded.

The canonical policy lives in `skills/mstar-phase-gates/references/ui-verification-mode.md`. Plan schema, PM Acceptance, SDD evidence, and PR delivery consume that contract. Any PR carrying a `visual-e2e` plan, including an iteration layer PR, cannot be published until its evidence is complete and bound to the current head/build. The PR body gains a `## Visual evidence` section.

Browser helpers remain optional and outside the `mstar-*` load order: prefer `ego-browser` for screenshots, Recordly for flow video when available, then Playwright/agent-browser/headless Chromium. The mode authorizes only local deterministic capture. Devices, deployed environments, live providers, named/authenticated accounts, and installed artifacts remain exclusive to an independently requested `mstar-e2e` workflow.

## Alternatives considered

- **Keep the blanket development-E2E prohibition.** Rejected because it denies the owner a stronger local frontend gate and encourages inconsistent evidence practices.
- **Make visual E2E the default for every plan.** Rejected because non-frontend work would pay irrelevant cost and owner intent would be inferred rather than confirmed.
- **Commit screenshots and videos to the repository.** Rejected because the evidence is one-time review material, binary history is permanent, and the owner explicitly requested GitHub temporary attachments.
- **Require Recordly or another recorder.** Rejected because helper availability varies by host and the harness must remain standalone. Recordly is optional polish, not a runtime dependency.
- **Add a new workflow kind or store column.** Rejected because the existing plan declaration, SDD task, acceptance report, and PR body already provide the necessary carriers.

## Acceptance criteria

- Plan lint accepts exactly `visual-e2e | unit-lint | N/A` and requires `owner-confirmed` for the two frontend modes.
- Prepare cannot lock a frontend plan without the owner's mode; non-frontend plans use `N/A`.
- `visual-e2e` adds a final local evidence task and a pre-PR gate for standalone and iteration layer PRs.
- Each named scenario has a screenshot or short video, a determinate outcome, and a verified GitHub attachment URL.
- `unit-lint` preserves existing tests and lint and adds no visual task.
- External-environment verification remains exclusively in independent `mstar-e2e`.
- Policy, schema, acceptance, PR delivery, ADR, and changelog evidence land together with targeted checks.

## Risks

- **Binary upload size or unsupported media.** Mitigate with short clips, compressed screenshots, and the GitHub CLI media limits; unsupported evidence is Blocked with a concrete recovery.
- **Stale evidence after a new head.** Bind evidence to build/ref and head; a later push invalidates affected evidence and requires a scoped recapture.
- **Owner confirmation becomes ceremonial.** Require the declaration in plan front matter and disclose the mode in the PR; confirmation is a Prepare gate, not a PR-time guess.
- **Helper drift.** Keep helper discovery optional and document fallbacks; no skill or CLI becomes a load-order dependency.
- **Rule duplication across the corpus.** Keep one canonical reference and make all other surfaces pointers.

# ADR: Owner-confirmed frontend verification mode

Status: implemented — plans declare an owner-confirmed UI verification mode, and `visual-e2e` adds a local final capture task whose evidence is published on the change's own PR after acceptance
Archived: 2026-12-17 — superseded by docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Superseded-by: docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
Date: 2026-12-06
Scope: Morning Star Prepare, plan declarations, PM delivery, and PR publication

## Problem

Morning Star's former blanket prohibition on real-browser or E2E evidence inside development plans protected execution scope but denied a frontend owner any stronger local visual gate. PMs either skipped visual proof or invented an inconsistent post-hoc requirement, and each case re-litigated where the boundary sat.

## Decision

Every plan front matter carries `ui_verification_mode` with exactly one of `visual-e2e`, `unit-lint` or `N/A`. A frontend deliverable also carries `ui_verification_confirmation: owner-confirmed`: the owner picks the mode during Prepare, PM records it instead of inferring it, and a missing declaration or confirmation blocks plan lock. Changing the mode after lock is a plan rewrite with fresh confirmation.

`visual-e2e` adds the plan's final task, run on the accepted source head: it completes before a PR exists and owes local records plus retained local artifacts only. It builds and serves locally, runs each named scenario, captures a still for a static display or interactive form and a concise video for a meaningful interactive flow, and records per scenario the capture head, command, tool and environment, viewport and theme, steps, expected and actual result, outcome and artifact path, the before state or why it is unavailable, and what the capture proves and leaves unverified (captures exclude secrets, credentials and personal data). Task completion and PM Acceptance read those records and artifacts; no issue, PR or URL is a precondition for either. The publisher owns publication, after the PR exists: it keeps each record's actual capture head and reconciles it with the first publishable head — unchanged verified build inputs keep the capture with its recorded applicability, changed inputs recapture only the affected scenarios on the new head, and a capture is never relabeled — then attaches the evidence to the PR itself, the scenario summary and key screenshots in the `## Visual evidence` section and the long material (flow video, logs, reproduction steps, environment) in linked comments, through the forge CLI's own discovered attachment capability rather than an assumed `--attach`, falling back to the owner-approved host below when no supported attachment option exists — and every surface it publishes, the body, each linked comment or an approved hosted copy, carries only artifacts that passed that capture-time exclusion. It reads the published body and comments back, confirms every link resolves and is reachable without a credential the reviewer lacks, repairs a failed or partial publication, and re-verifies after any surface-changing push before merge-ready. Oversized or refused media is trimmed, re-encoded or compressed without changing the observed result; an artifact that still cannot publish is either hosted at an owner-approved accessible location whose link, access and retention are disclosed beside its scenario, or `Blocked`, and no provider limit is fixed. A separate issue carries durable context or follow-up only and never transports evidence. An owner-confirmed `visual-e2e` hotfix stays out of the compressed hotfix lane: a standalone fix publishes through its own PR after task, review and acceptance, `Done`, compound and the publisher handoff, while an iteration-owned fix creates no separate target PR and ships through its iteration layer ref once its evidence is published there and verified before that layer reaches merge-ready. The publisher deletes the local artifacts last, once their published counterparts are verified.

`unit-lint` keeps the existing unit/component/integration tests and lint and adds no task; `N/A` declares no frontend deliverable. Neither value removes a check the change owes.

The canonical policy is `skills/mstar-phase-gates/references/ui-verification-mode.md`; the plan template, phase gates, plan-quality bar, SDD task-report blocks, PR body interface, PM routing and E2E scope point at it. The mode authorizes local deterministic capture and its publication on the change's own PR, and nothing more: devices, deployed environments, live providers, named or authenticated accounts, and installed artifacts remain exclusive to an independently requested `mstar-e2e` workflow. External helpers stay optional and outside the `mstar-*` load order. Capability probes, evidence-kind selection and fallbacks are owned by `skills/mstar-verification/references/execution/tool-selection.md` and its browser practice; this policy retains the capture obligation and gate outcomes.

## Alternatives considered

- **Keep the blanket development-E2E prohibition.** Rejected: it denies the owner a stronger local frontend gate and encourages inconsistent evidence practices.
- **Make visual E2E the default for every plan.** Rejected: non-frontend work pays irrelevant cost, and owner intent would be inferred rather than confirmed.
- **Commit screenshots and videos to the repository.** Rejected: the evidence is one-time review material, binary history is permanent, and a one-time PR attachment is the requested carrier.
- **Route evidence through a temporary carrier issue.** Rejected: the PR reviews the change, so a separate issue makes a reviewer reconstruct which artifact belongs to which diff; an issue stays available for durable context or follow-up, never as required transport.
- **Require Recordly or another recorder.** Rejected: helper availability varies by host and the harness must remain standalone; a recorder is optional polish, not a runtime dependency.
- **Add a new workflow kind or store column.** Rejected: the plan declaration, SDD task, acceptance report and PR body already carry what the mode needs.

## Consequences

- Plan front matter carries exactly the three values and requires `owner-confirmed` for the two frontend modes; Prepare cannot lock a frontend plan without the owner's choice, while non-frontend plans declare `N/A`.
- Every `visual-e2e` plan carries one final local task; its PR is not created until the accepted capture records are complete and reconciled to the publishable head, and it does not reach merge-ready until that evidence is published on the PR and read back, which also makes it visible to review without a second surface.
- Confirmation is a Prepare gate rather than a PR-time guess, so it cannot become ceremonial; a mode change costs a plan rewrite.
- Binary upload size and unsupported media are contained by short clips, compressed screenshots and artifact-level trim or re-encode retries; an artifact that still cannot be published gets one disclosed recovery — an owner-approved accessible host with its access and retention stated — or `Blocked`, and the policy fixes no provider limit.
- Stale evidence is bounded by the head/build binding, the accepted-to-publishable head reconciliation and scoped recapture rather than a full rerun or a relabeled old artifact.
- Helper drift costs a still-only fallback or a repaired/blocked flow scenario, never a mode change or a screenshot passed off as a flow video, because no helper is a load-order dependency.
- One canonical reference with pointers elsewhere keeps the rule from duplicating across the corpus, and the external-environment boundary of `mstar-e2e` is unchanged.

# UI verification mode（phase gates）

> **Load when:** a plan needs its `ui_verification_mode` declaration, a frontend plan's final local-capture task, publication of that evidence on its PR, or the boundary between local capture and external-environment verification. This file is the mode's single policy; every other surface points here.

## Declaration

A plan's front matter carries `ui_verification_mode` with exactly one value. A frontend deliverable is a change to a user-visible UI surface — page, component, interaction, styling, or accessibility. The owner picks the mode during Prepare and PM records that choice; the mode is never inferred from the diff.

| Value | Plan | Obligation |
|---|---|---|
| `visual-e2e` | carries a frontend deliverable | the local capture task below, then publication of its evidence on the PR |
| `unit-lint` | carries a frontend deliverable | existing unit/component/integration tests and lint, unchanged |
| `N/A` | no frontend deliverable | none |

- A frontend plan also declares `ui_verification_confirmation: owner-confirmed`; a missing declaration or confirmation blocks `plan(locked)`, and changing the mode after lock is a plan rewrite with fresh owner confirmation.
- A failed, flaky or unavailable capture is repaired or `Blocked`; it never downgrades the mode or ships as `unit-lint`.
- `unit-lint` and `N/A` add no task and remove no check the change would otherwise owe.

## Phase 1 — local capture (final task, accepted source head)

The plan's last task runs on the accepted source head — the commit review and acceptance observe — and completes before a PR exists. It owes local records and local artifacts only: no issue, PR or URL belongs to this phase's evidence.

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario and capture its artifact — a still for a static display or an interactive form, a concise video for a meaningful interactive flow — excluding secrets, credentials and personal data from what is captured and stored.
3. Record per scenario the actual head it ran on, the build/serve command, capture tool and version, environment, viewport and theme, the steps driven, expected and actual result, outcome (`passed | failed | blocked`), and the artifact path.
4. Carry the before state — a before/after pair for a changed surface, or the reason a before state is unavailable (a new surface, no reachable baseline) — and state the scenario's coverage: what the capture proves and what it leaves unverified, so acceptance judges the gap instead of inferring it.
5. Retain every artifact at its recorded path — the resolved absolute control-root path, since the SDD tree is one shared control root rather than a per-worktree one (`mstar-sdd/references/file-handoffs.md`) — until phase 2 verifies its publication; deletion is phase 2's, and the publisher confirms the retained artifact is still readable before it publishes it.

Task completion and PM Acceptance read these records and artifacts on the accepted head; a published URL is never a precondition for either.

**Head handoff.** Publication is publisher-owned and sits outside this task. PM Acceptance observes the accepted source head; the first publishable head can differ after an iteration delivery merge, a post-`Done` compound commit, or a further layer advance. The publisher keeps each record's actual capture head, reconciles the capture with that head, and either records why it still applies (verified build inputs unchanged) or recaptures only the affected scenarios on the new head through this phase. A capture is never relabeled.

**Hotfix.** Owner-confirmed `visual-e2e` work never enters the compressed hotfix lane or opens a draft ahead of the ordinary route. A standalone hotfix completes this phase on the accepted source head, then follows review/acceptance, `Done`, compound, the publisher's head handoff, and its own PR delivery. An iteration-owned hotfix keeps layer delivery: it creates no separate target PR, and its evidence is published on the layer PR before that layer reaches merge-ready, with the publisher handoff applied to that layer head. Immediate draft creation belongs only to the compressed route.

## Capture tooling

Each scenario declares its evidence kind before any action — a still screenshot for a simple display or an interactive form, a short video for a flow — and that kind selects the capture context before anything is driven; probe the chosen helper's real capability on this host first: a CLI-driven helper (`ego-browser`, Playwright, `agent-browser`, headless Chromium) by version, `--help` and one throwaway capture, a GUI-only helper (Recordly) by its app version plus a short manual launch-and-record check, never `--help`.

- **A still of a display or interactive form — `ego-browser`.** It drives the authorized session and captures the still; an interactive surface stays with it rather than forcing a recorder.
- **A declared flow video — the independent Playwright Chromium context, end to end.** That context drives the flow and records it: Playwright owns its own CDP session, acknowledges the screencast frames and encodes the clip, so `ego-browser` never pre-drives a scenario declared as a flow video and none of that capability transfers to another tool. The verified `ego-browser` 2.2.1 runtime exposes no stable continuous-recording API, and its restricted CDP bridge does not route screencast acknowledgements, so it is a stills and interaction helper: never attach Playwright to it and never present it as a video recorder.
- **Recordly — optional, GUI only, manual operator use.** The investigated release ships no official CLI and no official agent skill, so an operator may manually record and edit a flow that needs polish; it is never an agent-invoked fallback, never an automation dependency and never a load-order member, and the GUI probe above is for that manual operator use.
- **Remaining fallbacks — declared stills only, and one order per scenario.** `agent-browser` and headless Chromium may cover a still when `ego-browser` is unavailable or refuses the surface, and a scenario `ego-browser` already drove keeps that capture as evidence only when the scenario was declared as a still. Helpers apply primary by evidence kind → sanctioned same-kind fallback → repair → `Blocked` naming the exact missing capability; a declared flow video has no alternate automated recorder, a screenshot never stands in for it, and the mode never changes to `unit-lint`.

## Phase 2 — publication on the PR (publisher, after acceptance)

The delivery step that publishes the PR owns this phase; the plan's final task does not. Every surface it publishes — the body, each linked comment and an approved hosted copy alike — carries only artifacts that passed phase 1's content exclusion.

- **Two kinds of public reference, one privacy rule.** A reference presented as visual evidence — a scenario anchor and a general before/after screenshot alike — resolves to image/video media uploaded to this PR or to an owner-approved accessible hosted copy, in any capture mode and without adding a capture task to a plan that owes none; a same-PR comment permalink used for navigation instead opens a companion comment, which passes when its text is readable and sanitized (logs, reproduction steps, environment details) and is never required to hold media. No published evidence text, link destination or image source may be a local artifact path, which stays in phase 1's records.
- Publish the evidence on the PR itself: the body's `## Visual evidence` section carries the scenario summary and the key screenshots, while the long material — flow video, console or log output, reproduction steps, environment details — lives in linked PR comments (body shape → **`mstar-roles/references/project-manager/pr-description.md`** § Visual evidence).
- Attach through the forge CLI's own capability, discovered from `--help` on the entry that publishes (`gh pr create`, `gh pr edit`, `gh pr comment`): use the attachment option that entry actually documents, never an assumed `--attach`, and count an upgrade as a remedy only where a documented version or flag actually provides it — an entry without one is missing a capability, not awaiting a version. When no supported attachment option exists, or the entry refuses the media, the publisher takes the owner-approved route below; `Blocked` follows only when that route cannot run either, naming the exact missing capability or approval. This policy adds no artifact host, service or SDK and fixes no upload limit.
- Oversized or refused media: trim, re-encode or compress it without changing the observed result and retry that artifact — that is the remedy for a size refusal, and a missing attachment capability is not one. When the media still cannot be published, or no supported attachment exists, the owner explicitly approves an accessible hosting location: the publisher — or the owner, when no authorized upload tool is available — transfers only the retained media that passed phase 1's content exclusion through that destination's own supported tool or UI, builds no uploader for it, records the URL it actually returned with its access and retention beside the scenario, and embeds or links it on the PR for the same read-back below. An invented or private URL is never presented as published evidence.
- Read the published body and each comment back, judging every reference by its role: open each visual-evidence reference — a scenario anchor and a general before/after screenshot alike, in any capture mode — follow a same-PR comment permalink into the comment it names, and confirm it delivers actual uploaded or approved-hosted image/video media reachable without a credential the reviewer lacks; open each companion-text navigation link to confirm its comment is readable, sanitized and holds no local artifact path. Record that read-back before merge-ready, and a partial upload, a text-only comment offered as a scenario's evidence anchor, a visual-evidence reference that delivers no eligible or accessible media, or a local artifact path on any surface is incomplete publication and blocks merge-ready.
- A surface-changing push invalidates the affected scenarios: recapture them on the new head through phase 1, publish, and re-verify before merge-ready, while an unaffected push records why the prior capture still applies.
- Delete the local artifacts last, once their published counterparts are verified.
- No issue is required to transport evidence; a separate issue carries durable context or follow-up work only.

## Boundary

`visual-e2e` authorizes local deterministic capture and its publication on the change's own PR, and nothing more: devices, deployed environments, live providers, named or authenticated accounts and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow, and browser helpers stay optional and outside the `mstar-*` load order, with their selection procedure owned by § Capture tooling. Consumers: `mstar-artifacts/templates/plan.main.md` (declaration slots and final-task branch), `mstar-phase-gates` (Prepare gate and minimum evidence), `mstar-harness-core/references/execution-contract.md` (scope authority), `mstar-artifacts/references/plan-quality-bar.md` §2, `mstar-sdd/references/file-handoffs.md` (task report blocks), `mstar-roles/references/project-manager/pr-description.md` (published body shape), `mstar-e2e` (external environments).

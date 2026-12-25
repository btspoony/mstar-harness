# Development verification model

> **Load when:** a plan declares verification, a frontend plan's final local-capture task or PR publication is run, or local capture vs external-environment verification must be separated. This file is the single policy for the orthogonal declaration; every other surface points here.

## One orthogonal declaration

Every plan front matter declares two independent axes plus the owner confirmation they require:

| Key | Values | Meaning |
|---|---|---|
| `verification_surface` | `visual` \| `behavioral` \| `none` | What evidence surface the deliverable owes: real local visual capture; deterministic behavioral probe/tests; or no dedicated surface obligation |
| `verification_cadence` | `final` \| `sync-checkpoint` \| `async-sidecar` \| `external-e2e` | When or where that surface is verified |
| `verification_confirmation` | `owner-confirmed` | Required whenever `verification_surface` is `visual` or `behavioral`; omitted only for `none` |

| Surface | Allowed cadence |
|---|---|
| `visual` | `final`, `sync-checkpoint`, `async-sidecar` (development plan); `external-e2e` only in a separately authorized `mstar-e2e` workflow, never in a development plan |
| `behavioral` | `final`, `sync-checkpoint`, `async-sidecar` (same development-plan rule) |
| `none` | `final` only — no checkpoints, sidecar, or e2e obligation |

- A plan declaring `visual` or `behavioral` carries `verification_confirmation: owner-confirmed`. A `visual` deliverable (user-visible UI, interaction, styling or accessibility) also declares `prototype_revision` with `prototype_confirmation: owner-confirmed`. A `behavioral` plan verifies deterministic probes/tests and needs no prototype baseline (any declared `prototype_revision` still owes `prototype_confirmation: owner-confirmed`). Declare `none` when neither applies; never infer from the diff.
- A `screenshot/video` criterion is legal only under `verification_surface: visual`; it names the confirmed `prototype_revision`. Its evidence follows the declared cadence: `visual` + `final` owes the final local-capture task below and Phase 2 PR publication; `visual` + `sync-checkpoint` records the observation in the Verification Checkpoint packet; `visual` + `async-sidecar` records it in the paired Base vs CP-k sidecar evidence. `behavioral` and `none` keep `N/A` in the Prototype revision column for every criterion and owe no capture.
- Changing the surface or cadence after lock is a plan rewrite with fresh owner confirmation. A failed, flaky or unavailable capture is repaired or `Blocked`; it never downgrades `visual` to `behavioral`.
- `behavioral` and `none` add no task and remove no check the change would otherwise owe.

## Cadences

### `final`

Pure docs, small fixes, or pure-core `invariant-unit` utilities: `visual` adds local capture (Phase 1) + PR publication (Phase 2); `behavioral` uses `contract-integration` or local isolated `hermetic-e2e` (ephemeral port, temp state dir, seed fixtures; zero prod/device/live-provider/auth-account). No CP or sidecar section owed. Optional `rollout_safety` tiers → `mstar-prepare` / ADR.

### `sync-checkpoint`

Reasoning default (adjust on risk) for 1-2 task UI, key contract, or cross-module pivots — and single-session fallback when `async-sidecar` lacks a cross-session channel (`orche/references/channel.md`), never downgrading to `final`. Declare `## Verification Checkpoints` with `- CP<N>: goals=G<N>; probe=<...>` (slice boundary, first-tested `G<N>`/Assumptions, discriminating probe + disproving observation, gated dependents, In-slice/Deferred claims; HTML comments/placeholders fail). `plan prepare` warns `verification.cadence-active` -> `mstar verify init`/`status`.

Store observations, captures and reports only in `{HARNESS_DIR}/evidence/<workflow-id>/{base,cp-<k>}/<attempt>/` (never `{SDD_DIR}/`). Record `base_status` (`captured|feature-absent|not-applicable`) and `base_reason`; `visual` refuses `verify.base-missing` without Base or `feature-absent`+reason. `plan done` stays Passive: soft-lands incomplete CPs (`verification.incomplete`), refusing only `coordination.steering-unresolved` (`mstar verify resolve-memo`). For `visual`, the CP packet carries the observation instead of Phase 1/2 publication. -> `mstar-verification/references/shared/evidence-contract.md`.

### `async-sidecar`

Reasoning default (adjust on risk) for `pm-iteration`, multi-track parallel, or `>=3` tasks with UI or complex behavior (fallback to `sync-checkpoint` without a channel). Declare `## Async Verification` with `base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction` (`none` invalid). `visual` needs ephemeral port, isolated temp state, and real local visuals; `behavioral` needs a deterministic probe. `plan prepare` warns `verification.cadence-active`. `mgr` captures Base vs CP-k into `{HARNESS_DIR}/evidence/<workflow-id>/{base,cp-<k>}/<attempt>/` (never `{SDD_DIR}/`), records `base_status`/`base_reason` (`visual` refuses `verify.base-missing`; lone `--observation` refused unless `feature-absent`+reason), dispatches blind `verifier`, and refreshes digest/memos via `mstar verify init|packet|record|status`. PM starts Task 1 immediately; `plan done` stays Passive (`verification.incomplete`), refusing only `coordination.steering-unresolved` (`mstar verify resolve-memo`). -> `mstar-verification/references/shared/async-sidecar.md`.

### `external-e2e`

Only a separately Owner-authorized `mstar-e2e` workflow declares this cadence, with its own workflow and named scenario rows; a development plan never sets `external-e2e` (distinct from local isolated `hermetic-e2e`) and never turns a device, deployed environment, live provider, authenticated account or installed artifact into a development task or gate. Method → `mstar-e2e`; authorization boundary → `mstar-harness-core` § 定向执行与验证边界.

## Phase 1 — local capture (`visual` + `final`, last task, accepted source head)

The plan's last task runs on the accepted source head — the commit review and acceptance observe — and completes before a PR exists. It owes local records and local artifacts only: no issue, PR or URL belongs to this phase.

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario and capture its artifact — a still for a static display or interactive form, a concise video for a meaningful interactive flow — excluding secrets, credentials and personal data from what is captured and stored.
3. Record per scenario the actual head, build/serve command, capture tool and version, environment, viewport and theme, steps driven, expected and actual result, outcome (`passed | failed | blocked`), artifact path, and the two baselines it is judged against — `Criterion`, `Contract revision`, `Prototype revision`, with a `Contract result` and `Prototype result` from exactly `match | mismatch | missing`. A later prototype change is repaired only by updating the record to the plan's declared revisions with both results `missing`, or by recapturing.
4. Carry the before state (before/after pair, or why unavailable) and state the scenario's coverage: what the capture proves and what it leaves unverified.
5. Retain every artifact at its recorded absolute control-root path until Phase 2 verifies its publication; deletion is Phase 2's.

Task completion and PM Acceptance read these records and artifacts on the accepted head; a published URL is never a precondition.

**Head handoff.** Publication is publisher-owned and sits outside this task. The publisher keeps each record's actual capture head, reconciles the capture with the publishable head (a post-`Done` compound commit, iteration delivery merge or further layer advance), and either records why it still applies (verified build inputs unchanged) or recaptures only the affected scenarios on the new head through this phase. A capture is never relabeled.

**Hotfix.** Owner-confirmed `visual` + `final` work never enters the compressed hotfix lane or opens a draft ahead of the ordinary route. A standalone hotfix completes this phase on the accepted source head, then follows review/acceptance, `Done`, compound, the publisher's head handoff and its own target PR (publish + read-back). An iteration-owned hotfix keeps layer delivery (`mstar-iteration/references/pr-stack.md`, no separate target PR): local capture is ready before layer publish, and PR publication + read-back finish before merge-ready. Only the compressed route opens a draft immediately.

## Capture tooling

The producer loads `mstar-verification` § Execution and the applicable surface practice. That skill owns capability probes, tool selection, evidence mapping and same-kind fallbacks; this policy owns the declared evidence kind and gate outcomes. A failed or unavailable capture is repaired or `Blocked` here, never downgraded or replaced by a weaker artifact.

## Phase 2 — publication on the PR (publisher, after acceptance)

The delivery step that publishes the PR owns this phase; the plan's final task does not. Every published surface carries only artifacts that passed Phase 1's content exclusion.

- **Two public reference kinds, one privacy rule.** A reference presented as visual evidence — scenario anchor or before/after screenshot — resolves to image/video media uploaded to this PR or to an owner-approved accessible hosted copy; a same-PR comment permalink used for navigation opens a companion comment whose text is readable and sanitized. No published evidence text, link destination or image source may be a local artifact path.
- Publish on the PR itself: the body's `## Visual evidence` section carries the scenario summary and key screenshots; long material (flow video, console/log output, reproduction steps, environment details) lives in linked PR comments (body shape → `mstar-delivery/references/pr-description.md` § Visual evidence).
- Attach through the forge CLI's own capability discovered from `--help`; never assume `--attach` or count a version upgrade as a remedy unless a documented option provides it. When no supported attachment option exists or the entry refuses the media, the publisher takes the owner-approved accessible-hosting route; `Blocked` follows only when neither can run, naming the exact missing capability or approval. This policy adds no artifact host, service or SDK and fixes no upload limit.
- Oversized or refused media: trim, re-encode or compress without changing the observed result and retry. When media still cannot be published, the owner explicitly approves an accessible hosting location; the publisher (or Owner when no authorized upload tool exists) transfers only retained media that passed content exclusion through that destination's supported tool or UI, records the returned URL with access and retention, and embeds or links it on the PR for the same read-back. An invented or private URL never passes.
- Read the published body and each comment back, judging every reference by its role: open each visual-evidence reference and confirm it delivers accessible uploaded or approved-hosted media; follow each companion navigation link and confirm readable, sanitized text with no local artifact path. Record the read-back before merge-ready; a local artifact path, a text-only comment offered as visual evidence or an inaccessible reference is incomplete.
- A surface-changing push invalidates the affected scenarios: recapture them on the new head through Phase 1, publish and re-verify before merge-ready; an unaffected push records why the prior capture still applies.
- Delete the local artifacts last, once their published counterparts are verified. No issue is required to transport evidence.

## Boundary

`visual` + `final` authorizes local deterministic capture and publication on the change's own PR, and nothing more: devices, deployed environments, live providers, named or authenticated accounts and installed artifacts stay exclusive to an independently requested `mstar-e2e` workflow (`external-e2e`), with external helpers optional and outside the `mstar-*` load order. Consumers: `mstar-artifacts/templates/plan.main.md`, `mstar-phase-gates`, `mstar-harness-core/references/execution-contract.md`, `mstar-artifacts/references/plan-quality-bar.md`, `mstar-sdd/references/file-handoffs.md`, `mstar-delivery/references/` (pr-delivery, pr-description), `skills/pm/references/acceptance.md` and `mstar-verification`.

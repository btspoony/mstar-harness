# Development verification model

> **Load when:** a plan declares verification, a frontend plan's final local-capture task or PR publication runs, or local vs external verification must be separated. This file is the single policy; other surfaces point here.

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

- A plan declaring `visual` or `behavioral` carries `verification_confirmation: owner-confirmed`; `visual` (user-visible UI, interaction, styling or accessibility) also declares `prototype_revision` + `prototype_confirmation: owner-confirmed`. `behavioral` needs no prototype baseline (any declared `prototype_revision` still owes confirmation). Declare `none` when neither applies; never infer from the diff.
- A `screenshot/video` criterion is legal only under `verification_surface: visual` and names the confirmed `prototype_revision`; its evidence follows the cadence: `visual` + `final` owes the final local-capture task and Phase 2 PR publication; `visual` + `sync-checkpoint` records it in the Checkpoint packet; `visual` + `async-sidecar` records it in paired Base vs CP-k evidence. `behavioral`/`none` keep `N/A` in Prototype revision and owe no capture.
- Changing surface/cadence after lock is a plan rewrite with fresh owner confirmation. A failed/flaky/unavailable capture is repaired or `Blocked`; never downgrade `visual` to `behavioral`. `behavioral`/`none` add no task and remove no check.

## Cadences

### `final`

Pure docs, small fixes, or pure-core `invariant-unit` utilities: `visual` adds local capture (Phase 1) + PR publication (Phase 2); `behavioral` uses `contract-integration` or local isolated `hermetic-e2e` (ephemeral port, temp state dir, seed fixtures; zero prod/device/live-provider/auth-account). No CP/sidecar section owed. Optional `rollout_safety` tiers → `mstar-prepare`/ADR.

### `sync-checkpoint`

Default for 1-2 task UI, key contract, or cross-module pivots — and single-session fallback when `async-sidecar` lacks a channel (`orche/references/channel.md`), never downgrading to `final`. Declare `## Verification Checkpoints` as bullets (`- CP<N>: goals=G<N>; probe=<...>`), headings (`### CP<N>`), or tables; every referenced `G<N>` must exist in `## Goal Contract` (`lint.plan.verification.checkpoint-goal`). Each CP names its slice boundary, first-tested `G<N>`/Assumptions, discriminating probe + disproving observation, gated dependents, and In-slice/Deferred claims (HTML comments/placeholders fail). Run `mstar verify init --run <id>` and `mstar verify status --run <id>`.

Store observations/captures/reports only in `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{base,cp-<k>}/<attempt>/` (never `{SDD_DIR}/`; `<plan-id>` when `--plan` differs from `--run`). Record `base_status` (`captured|feature-absent|not-applicable`) and `base_reason`; `visual` refuses `verify.base-missing` without Base or `feature-absent`+reason. `mstar verify packet` is canonical provenance; `mstar verify record --run <id> --verdict` (`on-track | impl-drift | prototype-drift | goal-or-assumption-break | evidence-missing`) requires `--packet <abs>` for `on-track` on `visual`/`behavioral` (`journey` exempt), refusing forged/replayed/stale and contaminated `--base-observation`/`--cp-observation` (`code-review.md`, source extensions, `@@ -`, prior-verdict markers) as `verify.packet-contaminated`; packet build scans `--in-slice`/`--deferred`, refusing `verify.prototype-waiver-unattested` without an active Owner receipt.
Open memos (`coordination.steering-unresolved`) hard-block `mstar run land`, `mstar run archive`, and `mstar pr merge-gate [--run <id>]`; resolve via coordinator `mstar verify resolve-memo --run <id> [--plan <id>]` (leaf `verify.leaf-seat-forbidden`): `fixed-and-reverified` requires the latest post-failure `on-track` attempt for the same CP (`verify.recovery-invalid` otherwise), `owner-waived` a non-empty `--reason` + active Owner receipt at current revisions (`--owner-waiver-receipt`/`--owner-decision-file`), `plan-reopened` does not waive the CP. Ledger-free Direct Contract `--run <slug>` needs no run ledger. For `visual`, the CP packet replaces Phase 1/2 publication. -> `mstar-verification/references/shared/evidence-contract.md`.
Revision propagation: `mstar verify init` accepts forward `r1->r2`/`p1->p2` and refuses backward (`verify.manifest-conflict`); attempts stamp both revisions; prior-revision passes/waivers invalidate. `mstar view` discovers multi-plan `evidence:<run>/<plan>` bundles; `mstar view decide` syncs `steering:<memo-id>` atomically via `resolveSteeringMemo` (`fix-reverify`/`owner-waive` with `--note`/`reopen-plan`) and refuses leaves (`view.leaf-seat-forbidden`).

### `async-sidecar`

Default for `pm-iteration`, multi-track, or `>=3` tasks with UI/complex behavior (fallback `sync-checkpoint` without a channel). Declare `## Async Verification` with `base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction` (`none` invalid). `visual` needs ephemeral port, isolated temp state, real visuals; `behavioral` a deterministic probe. `mgr` captures Base vs CP-k into `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{base,cp-<k>}/<attempt>/` (never `{SDD_DIR}/`), records `base_status`/`base_reason` (`visual` refuses `verify.base-missing`; lone `--observation` refused unless `feature-absent`+reason), dispatches blind `verifier`, and refreshes digest/memos via `mstar verify init|packet|record|status` with `--run <id>`. Packet/memo/steering rules above apply. PM starts Task 1 immediately; plan close passive; open memos block. -> `mstar-verification/references/shared/async-sidecar.md`.

### `external-e2e`

Only separately Owner-authorized `mstar-e2e` workflows declare this cadence with named scenarios; a development plan never sets `external-e2e` (distinct from local `hermetic-e2e`) nor turns a device, deployed environment, live provider, authenticated account or installed artifact into a development task/gate. Method → `mstar-e2e`; boundary → `mstar-harness-core` § 定向执行与验证边界.

## Phase 1 — local capture (`visual` + `final`, last task, accepted source head)

The plan's last task runs on the accepted source head — the commit review and acceptance observe — and completes before a PR exists. It owes local records and local artifacts only: no issue, PR or URL belongs to this phase.

1. Build and serve the changed surface locally and deterministically.
2. Run each named scenario and capture its artifact (still for static display/form; concise video for meaningful interactive flow), excluding secrets/credentials/personal data.
3. Record per scenario actual head, build/serve command, capture tool/version, environment, viewport/theme, steps driven, expected/actual result, outcome (`passed | failed | blocked`), artifact path, and `Criterion`/`Contract revision`/`Prototype revision` with `Contract result` and `Prototype result` from `match | mismatch | missing`. A later prototype change needs updated revisions with both results `missing` or recapture.
4. Carry the before state (pair, or why unavailable) and the scenario's coverage: what the capture proves and leaves unverified.
5. Retain artifacts at their absolute control-root paths until Phase 2 verifies publication; deletion is Phase 2's.

Task completion and PM Acceptance read these records and artifacts on the accepted head; a published URL is never a precondition.

**Head handoff.** Publication is publisher-owned: keeps each record's actual capture head, reconciles with publishable head (post-`Done` compound commit, iteration delivery merge or later layer advance), and records why it still applies (verified build inputs unchanged) or recaptures only affected scenarios through this phase. A capture is never relabeled.

**Hotfix.** Owner-confirmed `visual` + `final` work never enters the compressed hotfix lane or opens an early draft. A standalone hotfix completes this phase on the accepted source head, then review/acceptance, `Done`, compound, head handoff and its own target PR. An iteration hotfix keeps layer delivery (`mstar-iteration/references/pr-stack.md`): capture before layer publish, publication + read-back before merge-ready. Only the compressed route opens a draft immediately.

## Capture tooling

The producer loads `mstar-verification` § Execution and the applicable surface practice. That skill owns capability probes, tool selection, evidence mapping and same-kind fallbacks; this policy owns the declared evidence kind and gate outcomes. A failed or unavailable capture is repaired or `Blocked`, never downgraded or replaced by a weaker artifact.

## Phase 2 — publication on the PR (publisher, after acceptance)

The delivery step that publishes the PR owns this phase; the plan's final task does not. Every published surface carries only artifacts that passed Phase 1's content exclusion.

- **Two public reference kinds, one privacy rule.** A visual-evidence reference (scenario anchor/before-after screenshot) resolves to image/video uploaded to this PR or owner-approved accessible hosting; a same-PR navigation permalink opens a companion comment with readable, sanitized text. No published text, link destination or image source may be a local artifact path.
- Publish on the PR: body `## Visual evidence` carries scenario summary and key screenshots; long material (flow video, logs, repro steps, environment) lives in linked PR comments (body shape → `mstar-delivery/references/pr-description.md` § Visual evidence).
- Attach through the forge CLI's `--help`-discovered capability; never assume `--attach` or count a version upgrade unless documented. When no option exists or the entry refuses, use owner-approved accessible hosting; `Blocked` only when neither can run, naming the missing capability/approval. This policy adds no artifact host, service or SDK and fixes no upload limit.
- Oversized/refused media: trim, re-encode or compress without changing the observed result and retry. When still unpublished, the owner approves accessible hosting; transfer only retained media passing content exclusion, record URL/access/retention, and embed/link on the PR for read-back. An invented or private URL never passes.
- Read body and each comment back by role: open each visual-evidence reference and confirm accessible uploaded/hosted media; follow each companion link and confirm readable, sanitized text with no local artifact path. Record read-back before merge-ready; a local path, text-only visual-evidence comment or inaccessible reference is incomplete.
- A surface-changing push invalidates affected scenarios: recapture through Phase 1, publish and re-verify before merge-ready; an unaffected push records why prior capture still applies. Delete local artifacts last, after published counterparts verify. No issue is required.

## Boundary

`visual` + `final` authorizes local deterministic capture and publication on the change's own PR only: devices, deployed environments, live providers, named/authenticated accounts and installed artifacts stay exclusive to a separately requested `mstar-e2e` workflow (`external-e2e`); external helpers optional, outside the `mstar-*` load order. Consumers: `mstar-artifacts/templates/plan.main.md`, `mstar-phase-gates`, `mstar-harness-core/references/execution-contract.md`, `mstar-artifacts/references/plan-quality-bar.md`, `mstar-sdd`, `mstar-delivery/references/` (pr-delivery, pr-description), `skills/pm/references/acceptance.md` and `mstar-verification`.

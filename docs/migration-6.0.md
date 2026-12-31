# Migrating to Morning Star 6.0

This page is the operator path from the 5.0 line to 6.0: the breaking and behavioral changes in the approved GA scope, the exact commands and refusals this build emits, and links to the contracts that own each behavior. The durable command contract is [commands.md](commands.md) and the [object-first command surface spec](specs/architecture/object-first-command-surface.md); the decision record is the [object-first command surface ADR](adr/implemented/architecture/2026-12-10-object-first-command-surface.md). The 4.9-line cutover and backup mechanics remain [Migrating to Morning Star 5.0](migration-5.0.md).

## At a glance

| Breaking or behavioral item | Consequence | Section |
| --- | --- | --- |
| Object-first command surface | Retired 5.0 command ids are gone; an old invocation is an unknown command (exit `2`, `command.invalid-input`) with no alias. | [Object-first CLI and command surface](#object-first-cli-and-command-surface) |
| MCP tool profile | A default `mstar mcp` connection publishes the five core control-plane families as five folded tools (23 command ids); all other MCP-published families and maintenance actions wait for `--profile full` (23 folded tools total). | [Runtime and full MCP tool profiles](#runtime-and-full-mcp-tool-profiles) |
| Entry and task-pack layout | `pm` and `pm-iteration` are the two lead skill entries; `/iteration-*` commands are retired; direct entries use registered packs and `Closure:` declarations. | [Lead, direct entries, and task packs](#lead-direct-entries-and-task-packs) |
| Completion-scoped review | Plan QC defaults to one seat without a PR bot or zero with `--pr-bot` on `risks: []`; risks add lens seats (max 2, `qc-specialist-3` retired); task review is opt-in; dual wave needs explicit `--dual`. | [Completion-scoped review and review_risks](#completion-scoped-review-and-review_risks) |
| Visible run limits | `RUN_LIMITS` states owner, measurement, outcome and enforcement; `MSTAR_RUN_CAPACITY` feeds measured remaining context to `sdd exec`. | [Visible run limits and MSTAR_RUN_CAPACITY](#visible-run-limits-and-mstar_run_capacity) |
| dsh audit validation moved | The native `mstar_audit_validate` tool is removed; use the shared `mstar audit validate <report>` command or folded `mstar_audit` action `validate`. | [dsh audit validation uses the shared command](#dsh-audit-validation-uses-the-shared-command) |
| omp extension surface | omp ships three extensions; Phase-2 orchestration and model-handoff state are gone; only the `prepareSlow` plugin setting remains. | [omp extension slimming and goal-verification](#omp-extension-slimming-and-goal-verification) |
| Goal Contract, prototype baseline, blind review | Standalone `mstar verify` unifies blind verification (`prototype-drift` included); Goal Contracts and prototype baselines anchor upstream; offline anchor calibration and fixed-cohort adoption mandates are retired. | [Goal Contract, prototype baseline, and blind product review](#goal-contract-prototype-baseline-and-blind-product-review) |
| Light-ceremony passive workflow | Non-parse `lint.plan.*` / `lint.plan-quality.*`, `plan.scope-advisory`, omitted `delivery.compound`, and deleted merged worktrees soft-land as Yellow advisories; `workflow close` accepts inline `--compound-outcome` / `--compound-reason`; `milestone.*` auto-generates `--operation` UUIDs and optional `--expect-store`; compass dates are optional. | [Light-ceremony passive workflow and RC7 updates](#light-ceremony-passive-workflow-and-rc7-updates) |
| Collaboration UI, retired dashboard, and DSH shell | Six execution views (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`) and execution API routes are retired. Standalone `mstar dashboard` and `@mstar-harness/ui` are removed; `mstar view serve` is the single UI with read-only `Issues` and `Milestones` panels, and the DSH sidebar is a thin iframe shell mounting it. | [Collaboration-only dashboard and DSH panel](#collaboration-only-dashboard-and-dsh-panel) |
| Repository collaboration scope | The collaboration lane upgrades to schema v12: project rows and selectors are removed, milestones become repository-scoped, and at most one Linear binding remains. | [Repository scope and the v12 collaboration upgrade](#repository-scope-and-the-v12-collaboration-upgrade) |
| OpenCode plugin package | The legacy `@mstar-harness/opencode` v1 package is removed; current OpenCode uses `@mstar-harness/opencode-v2`. | [OpenCode v2 only](#opencode-v2-only) |
| Skill entries | `mstar-project-governance`, `mstar-issue-mirror` and `mstar-remote-collaboration` merge into `mstar-collaboration`; `orche` declares the `orchestration` Mode. | [Skill consolidation and orchestration](#skill-consolidation-and-orchestration) |

## Repository scope and the v12 collaboration upgrade

The repository is the only collaboration scope. The v12 `collaboration-repository-scope` migration removes the project tier: `projects`, `project_bindings`, `project_milestones` and `issue_project_moves` leave the live schema; `milestones` and the singleton `repository_binding` replace them; issues lose `project_id`; and remote cache tables hold one selected provider scope per generation. The `mstar project` family, dashboard project selectors and project detail route are removed. Milestone and issue commands address the repository directly. An unbound repository remains fully usable in `local`/`mirror` mode.

Take a verified collaboration backup and stop every checkout before upgrading. Run:

```bash
mstar store upgrade --operator <name> --harness <absolute-control-root>
```

The upgrade is one transaction. Its `collaboration_operations` receipt records `repositoryScope`, including the identity map, milestone map, name collisions, renamed milestones, archived project rows and bindings, and the remote-cache decision. The deterministic rules are:

- Milestones retain their ids, effort, status, timestamps and issue assignments. New ordinals follow `(project_id, old ordinal, milestone_id)` order. When NFC-trimmed case-folded names collide (including `ß`/`SS`), the first `(project_id, milestone_id)` keeps its name; later milestones become `<name> [<milestone-id>]`, with `-2`, `-3`, … only when that candidate also collides.
- Repository identity is recomputed from each issue's earliest occurrence. If the canonical triple repeats, the first issue by `(issue_ref, id)` keeps it; every other issue receives the collision key derived from its `IssueRef` and the normalized occurrence triple. No issue is merged or deleted.
- At most one effective Linear project binding may exist. Zero bindings become zero repository bindings; one becomes the singleton row. More than one refuses before any DDL and names the pre-upgrade unbind route (use the 5.0 release line or a compatible release-candidate build that still supports the project tier). A different remote project cannot be bound afterward; use a repository configured for that provider project.
- Non-terminal cross-authority moves, duplicate sync ledgers, missing occurrences and malformed references refuse before any DDL. Terminal `local-local` move history is retained only in the upgrade receipt. The resulting foreign keys, semantic row counts and uniqueness constraints are checked before commit.
- A remote cache recorded below the current version is derived observation state. The reviewed `remote bind` replaces it with a staged and verified successor (preserving the replaced generation's store id and epoch; previous bytes are retained only inside the replacement window), and a cache written by a newer build refuses `store.schema-unsupported`. There is no outbox, adopt or migration-export ceremony: business writes in `remote` mode refuse `collaboration.mode-unavailable`; edit natively in GitHub/Linear and import with `mstar issue-sync ingest` from a `local`/`mirror` checkout, or switch mode.

The schema v1 selector is retired. Version 2 carries one `binding` object with `provider: "linear"` and immutable `workspaceId`, `teamId` and `projectId` (or `provider: "github"` with normalized `owner`/`repo` and immutable numeric `repositoryId`); it has no `projects` array and no journal/writer fields. Publish the successor through the reviewed `remote bind` route.

### File-era residual registers: use the supported pre-upgrade bridge

The current 6.0 build has no live reader or auto-discovery for legacy file-era `projects/<id>/residuals.json`. If a repository still holds those registers, first use the supported bridge on the 5.0 release line while the old layout is still supported:

```bash
# On the 5.0 release line, from the repository's control root:
mstar store migrate --harness <absolute-control-root> --out <absolute-manifest>
# Review the manifest, then apply it on the same bridge build:
mstar store migrate --harness <absolute-control-root> --apply --manifest <absolute-manifest>
# Complete the bridge's activation/retirement ladder before installing the current 6.0 build.
```

Only then upgrade to 6.0 and run its `mstar store upgrade --operator <name>`. The 6.0 build removes every file-era migration verb (`store migrate`, `store activate`, `store retire` and `store init --discard-legacy`): each is an unknown command on 6.0, and a checkout that still holds file-era residual registers or execution inputs must use the published prior release line as the supported recovery before upgrading. This is a clean cut, not a permanent block: the older published build is the supported recovery for file-era inputs.

## OpenCode v2 only

Morning Star ships one OpenCode plugin package, `@mstar-harness/opencode-v2` (package name unchanged). The former v1 package `@mstar-harness/opencode` is removed with no compatibility shim: `mstar init --target opencode` instantiates the v2 plugin entry, and an older v1 install stays on the previous major npm package line for older OpenCode hosts. Host id remains `opencode`; the v2 plugin enforces real `Tool.Error` refusals on `write` / `edit` / `subagent` (excluding `patch`, `shell` and Code Mode).

## Skill consolidation and orchestration

The repository-scoped collaboration skills ship as one `mstar-collaboration` skill: shared issue/milestone/binding guidance lives in `SKILL.md`, the Linear mirror loop in `references/linear-mirror.md`, and the remote provider lane in `references/remote-provider.md`; the retired skill names and the `migration-source-shapes` reference are removed with no alias. `orche` declares the top-level `orchestration` Mode instead of the retired `direct · coordination` pack sub-kind, and its closure adds `references/dispatch.md` for multi-PM parallel worktree dispatch and `references/anchor-prepare.md` for upstream Anchor Bundles. `mgr` is the non-delivery orchestration lead for persistent multi-`drt` non-delivery orchestration (with authorized `mgr` issue-write and child leaf dispatch enabled in `@mstar-harness/dsh`, while `drt`/grandchild and `mgr -> mgr` recursion remain blocked).

## Light-ceremony passive workflow and RC7 updates

The workflow is a passive ledger with three Red ceremony boundaries (safety/merge/store-integrity locks, `verify.packet-contaminated`, and `coordination.steering-unresolved`) plus existing completion/residual guards:

- **Yellow advisories on `plan run`, `plan done`, and `workflow close`:** `assertPlanAdmission` downgrades non-parse/ceremony `lint.plan.*` and `lint.plan-quality.*` findings to `recovery.warnings[]`, keeping hard refusals for unreadable/unparseable documents, missing or invalid `plan_id`, path containment, and Red-line boundaries. `plan run` / `plan done` derive matching non-protected checkout scopes (`plan.scope-derived`, `plan.scope-advisory`), and `plan prepare` auto-resolves an unambiguous `--workflow` from `--plan`. `workflow close` accepts inline `--compound-outcome <created|updated|skipped>` and `--compound-reason <text>` (no temporary JSON file needed), downgrades omitted `delivery.compound` to `delivery.compound-advisory`, and soft-lands deleted merged worktrees as `delivery.merge-unverified-locally` after checking target-branch Git proof from the control checkout. Standalone plan close checks emit `PLAN_DELIVERY_*` codes (iteration checks emit `PHASE6_*`).
- **Ergonomics and standalone verification:** `milestone.*` auto-generates `--operation` UUIDs and derives `--expect-store` when omitted (explicit CAS stays enforced). Iteration compass `start_date`/`end_date` are optional (still format-checked when supplied). `mstar verify` runs standalone with no `store.db` or plan file and adds the `prototype-drift` verdict for pre-implementation prototype baseline issues (sharing `assertPrototypeRevisionMatches`). `prototyper` gains a non-branch notes-write path via `effectiveDirectTriggers` and `isPrototyperNotesWrite`.
- **Hooks and Layer 3 closure:** reviewer agent shells allow live v6 commands (`review validate-qc-report`, `roles dispatch`, `audit validate`) instead of deleted v5 commands. `hooks/git-guard.mjs` checks each `commit`/`push` invocation's own `-C` directory independently against default-branch protection and blocks `git checkout .` / `git checkout HEAD .` working-tree discards; `hooks/src/session-context.ts` treats storeless `{HARNESS_DIR}` directories as standalone workspaces. `@mstar-harness/omp` recognizes confirmed Layer 3 `mstar-prepare` Anchor Bundles under `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md`.

## Collaboration-only dashboard and DSH panel

All six execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), their view-models, API routes (`/api/runtime`, `/api/workflows`, `/api/iterations`), and the execution-projection freshness warning banner on `Overview` are retired. Standalone `mstar dashboard`, the `@mstar-harness/ui` package, and the old DSH collaboration dashboard panel that shipped earlier in the 6.0 line are retired and removed. `mstar view serve` (the Review Packet Workbench) is now the single UI: its topbar modes are `Review & Artifacts`, `Issues`, and `Milestones`, where `Issues` and `Milestones` are read-only panels served by `GET /api/issues`, `GET /api/issues/<id>`, and `GET /api/milestones`. The engine `DashboardView` union still names five collaboration-only views (`overview`, `issues`, `issue-detail`, `issue-flow`, and `milestones`) with zero execution-store or projection dependency; `overview` and `issue-flow` are engine API reads rather than `mstar view` screens. The DSH right sidebar is a thin iframe shell that asks the host `mstar/viewMount` endpoint to start or reuse `mstar view serve --embed=sidebar`. Use `mstar plan status` and `mstar workflow status` for read-only execution state.

## Before you start

- Finish in-flight plans, iterations and sessions on the 5.0 CLI. Continuing a row across the update is not verified by this release.
- Stop every host writer before updating or copying the store: other CLI invocations, host sessions, hooks, workbench servers and editor plugins that open the store. A running host keeps the code it loaded until it is restarted or reloaded.
- Take your own recovery copy of the control checkout's `{HARNESS_DIR}/store.db`. Stopped handles alone are not a verified snapshot after an unclean writer exit: take a SQLite-consistent copy with `sqlite3 <abs>/store.db ".backup '<abs>/recovery.db'"`, or a file copy only after a completed `PRAGMA wal_checkpoint(TRUNCATE)` that reports every frame checkpointed. The consistent-copy rules and the narrower scope of `store backup --out` (the verified image of one `ACTIVE` collaboration lane) with its `store collaboration restore` are in [Backup and restore](migration-5.0.md#backup-and-restore).
- Keep the CLI and each host plugin on the same exact published version. For a prerelease, pin one exact version instead of `latest`; the per-host refresh commands are in the [re-install table](../INSTALL.md#upgrading-from-3x), and the retired-to-current command table and prerelease example are in [Upgrading from 5.0](../INSTALL.md#upgrading-from-5x). `mstar doctor --target <host>` reports the installed tree and plugin version mismatches.
- Update the CLI and each host's plugin copy, then restart or reload the host (on omp, updated extensions require a new host process; `/reload-plugins` refreshes skills and commands). Verify read-only before writing anything:

```bash
mstar harness paths --check
mstar plan status --plan <id>
mstar workflow status --workflow <id>
mstar iteration next --iteration <id>
mstar doctor --target <host>
mstar schema --family <name>
```

If one of those reads refuses, stop there, capture the refusal with `mstar harness report`, and restore your own copy with every writer stopped rather than editing the store by hand.

## Object-first CLI and command surface

The command catalogue is object-first: a command id is `<object>.<action>`, such as `plan run`, `plan done`, `workflow resume` and `iteration run`. Cross-object reads keep their own top-level families (`status`, `lint`, `doctor`, `schema`, `harness`), and collaboration verbs (`issue`, `milestone`, `issue-sync`, and the collaboration subset of `store`) expose repository-scoped contracts. The `project` and `dashboard` families are removed; repository provider binding (GitHub or Linear) is managed by `mstar store collaboration bind` and inspected with `mstar store collaboration show`. Execution entries are one-shot and expose ids, state, evidence handles and executable `next[]` navigation; none of the eight daily Plan/Workflow entries (`plan run`, `plan status`, `plan progress`, `plan done`, `workflow status`, `workflow resume`, `workflow close`, `workflow cleanup`) merges or writes `Done` outside `plan done`.

In the object-first fold, `lint`, `doctor` and `schema` are single-action top-level families and `status` folds `validate` and `snapshot` into `mstar_status`; `dashboard` is retired and has no MCP family tool. The 5.0-to-6.0 cutover folded these ids: `workflow-note.append` is `workflow.note`, delivery anchors and compass repair are `workflow.config`, `status.findings-cleanup` is `plan.findings-cleanup`, `status.tech-debt` is `issue.tech-debt`, `run.origin` is `session.origin`, `planboard.check` is `iteration.planboard`, `dispatch.validate` is `roles.dispatch`, `qc.validate-report` is `review.validate-qc-report`, `plugin.validate` is `host.plugin`, `report` is `harness.report`, and `compound.validate` / `design-md.validate` / `skill.lint` are `lint --type compound|design-md|skill`. `--branch-source`, `status.validate --path`, `plan.prepare --acceptance-gate`, and `session.run --role` are gone; `status.validate` publishes no CAS tokens, `review.cleanup` takes PR-review cleanup while `worktree.cleanup` requires `--workflow`, and no alias preserves a folded id.

The command ids superseded by the cutover are removed. An old invocation is refused as an unknown command with exit `2` and `command.invalid-input`; no alias keeps it working, and the retired `status` backlog and archive routes have no replacement verb (issues and milestones use the repository-scoped `issue` and `milestone` families; the `project` family is removed). The `pr-review` family, `path resolve|check`, `worktree check`, `harness scaffold`, `audit scaffold|secret-scan|supply-chain`, `migrate`, and the succeeded workflow/iteration/plan/session/status ids are gone from CLI help, MCP discovery, `schema`, skills and recovery text. Read the retired-to-current table in [Upgrading from 5.0](../INSTALL.md#upgrading-from-5x) and the current entry point map in [commands.md](commands.md) before updating scripts or host overrides.

Per-action admission is strict: each action publishes and accepts only the fields it consumes, and a foreign or unselected-mode field is refused rather than stripped. `mstar schema --family <name>` prints a family's actions and `mstar schema --command <id>` prints one action's shape. The catalogue, seat split and transport rules are owned by the [object-first command surface spec](specs/architecture/object-first-command-surface.md) and its [ADR](adr/implemented/architecture/2026-12-10-object-first-command-surface.md).

## Runtime and full MCP tool profiles

`mstar mcp --profile <runtime|full>` chooses what an MCP connection publishes:

```bash
mstar mcp --profile runtime
mstar mcp --profile full
```

The default is `runtime`, which publishes the five core control-plane families `status`, `plan`, `verify`, `view` and `schema` (23 command ids) as exactly five folded tools: `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view` and `mstar_schema`. `full` publishes every other MCP-published family and maintenance action as well, for 23 folded tools in total (`workflow`, `session`, `iteration`, `worktree`, `issue`, `milestone`, `issue-sync`, `sdd`, `audit`, `roles`, `review`, `pr`, `harness`, `host`, `persist` and `artifact` families, plus single-action `mstar_lint` and `mstar_doctor`). A host launcher that omits `--profile` inherits `runtime`; an operator's trailing `--profile full` or `--profile=full` arguments are preserved. CLI commands are unchanged on both profiles.

A call naming an action withheld inside a family tool that `runtime` still publishes (`plan.findings-cleanup` on `mstar_plan`) refuses with `<id>.profile-hidden` and recovery to reconnect with `mstar mcp --profile full`. A family whose members are all withheld (`mstar_workflow`, `mstar_issue`, `mstar_lint` and the rest) publishes no runtime tool, so `tools/call` reaches the transport's unknown-tool error, whose correction names `mstar mcp --profile full`. Discover hidden members with `mstar schema --family <family>` or `mstar_schema`; single-action family tools such as `mstar_lint` accept their fields without an `action` field.

`store.*`, `skill-draft.*` and `view.decide` are CLI-only. MCP publishes no `mstar_store` or `mstar_skill_draft` tool and omits `decide` from `mstar_view`; run them from a shell and discover them with `mstar schema --family store` or `mstar schema --family skill-draft`. Repository-scoped collaboration and milestone commands use the same repository identity as the CLI; they take no project selector. The profile lists are declared in `packages/commands/src/tool-profiles.ts`; the flag and refusal contract are in `packages/cli/src/mcp/command.ts` and `packages/cli/src/mcp/register.ts`.

## Lead, direct entries, and task packs

The lead entries are exactly two skills: `pm` for one plan or hotfix, and `pm-iteration` for an iteration. `pm` stops at iteration scope and names `pm-iteration`; `pm-iteration` resumes an active locked iteration, runs autonomous Phase 1 only on explicit opt-in or a declared scale, and otherwise runs interactive Phase 1. The former `/iteration-start`, `/iteration-drive` and `/iteration-loop` slash commands are retired with no alias.

Direct work enters through the `drt` skill (skill-form only, with no slash command of its own; a skill-invoking host loads it as `/skill:drt`) or through the direct slash commands (`/amazing-*` and `/codebase-*`, including `/amazing-audit`, `/amazing-wish`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/amazing-test-audit`, `/amazing-pr-review`, `/amazing-e2e-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance` and `/codebase-skills-improve`). Each direct slash command is a registered bounded task pack that declares one `Closure:` line in its command router; `orche` is a skill-only orchestration entry (`orchestration`) and ships no `/orche` command. `drt` is the one tracked exception whose closure is selected at run time from the role capability declarations, and the `/amazing-wish` pack is registered separately as a standalone read-only pack.

A registered pack boots only its own bounded closure and excludes `mstar-harness-core`, `mstar-roles` and `mstar-host` from unconditional startup; lifecycle, authorization, role or host needs stop the pack and hand off to `pm` or `pm-iteration`. The registry, closure grammar, byte bounds and per-pack reference triggers are owned by the [standalone task-pack loading spec](specs/architecture/task-pack-loading.md) and the [entry inventory](../skills/mstar-harness-core/references/entry-inventory.md). Direct commands never become a coordinator, dispatch no second role seat beyond an authorized read-only `scout`/`explore` fan-out, and hand multi-plan, iteration, delivery-chain, merge-authorization or independent multi-seat review work to the lead entry. The full command index is [commands.md](commands.md).

## Completion-scoped review and review_risks

Plan QC is selected by declared risk and PR-bot presence, not fixed seat arithmetic. `qc-specialist-3` (`qc3.md`) is retired with no alias, leaving two QC seats in `QC_SEAT_IDS`: Seat 1 `qc-specialist` (`Architecture, contracts, and maintainability risk`, owning `public-api-compatibility` and `cross-domain`) and Seat 2 `qc-specialist-2` (`Security, correctness, concurrency, and reliability risk`, absorbing `concurrency` alongside `security`, `permission`, `destructive-action`, `compliance`, `authorization`, `data-migration`, and `pm-acceptance`). For an `sdd` round, the default is the single `qc-specialist` seat (or `seats: []`, zero local QC seats, when `--pr-bot` is passed and `risks: []`); each declared risk name from `REVIEW_RISKS` adds the seat its `RISK_LENS` mapping selects (`1–2` max). `mstar review seats` projects the selection:

```bash
mstar review seats <assignment-file> [--mode sdd|inline|targeted] [--reviewers <list>] [--risks <list>] [--handoffs <list>] [--dual "<owner>: <reason>"] [--pr-bot]
```

The two-seat full dual wave is selected only by an explicit `--dual "<owner>: <reason>"` policy override (regardless of `--pr-bot`); a supplied `--reviewers` list must equal the selected seats (an override wave must be the exact `qc-specialist,qc-specialist-2` pair), otherwise the call refuses `dispatch.seat-selection.mismatch`, and a bad dual identity refuses `dispatch.dual-identity.invalid` — replacing the retired `--tri`, `assertTriIdentity`, `dispatch.tri-identity.invalid`, and DSH `mstar-qc-tri` (now `mstar-qc-dual`). An `inline` round keeps its fixed single seat and refuses review-selection fields with `review-selection.mode.not-sdd`; a `targeted` re-review lists one to two seats (`N = 1–2`). `mstar sdd resume --task-review <selected|none>` defaults to per-round: omitted, each progress-ledger row verifies its unit by its own clause (a selected review row is `review clean, review: task-N-review.md`; an unreviewed row is `review mode: none`), while explicit `selected` accepts only reviewed rows and explicit `none` only unreviewed rows.

Targeted task review (L2 by `code-reviewer`) is selected only for a declared handoff (`interface-handoff` or `expensive-downstream-decision`), a protected risk (`security`, `permission`, `destructive-action`, `compliance`, `pm-acceptance`), or an explicit handoff claim — not by default. Risk selection and delegation decisions are validated by `mstar roles dispatch <assignment-file>`:

- An Assignment on `execution_mode: sdd` must declare `review_risks` (`none` is a valid recorded decision) or validation refuses `review-selection.risks.missing`. An unknown risk refuses `review-selection.risk.unknown` and an unknown handoff refuses `review-selection.handoff.unknown`; declaring a non-empty `review_risks`/`review_handoffs` or a policy override on an `inline` round refuses `review-selection.mode.not-sdd`, while the declared-empty token `none` normalizes to an empty list and passes.
- `mstar review seats` reads the Assignment's `review_risks` and `review_handoffs` front matter when `--risks` and `--handoffs` are omitted, so the CLI and dispatch validation answer the same for one file.
- `mstar roles dispatch` also checks the declared lead/child delegation decision keys (`delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`) and returns the checked decision and projected `runLimits`.

The pure selection tables (`REVIEW_RISKS`, `REVIEW_HANDOFFS`, `RISK_LENS`, `PROTECTED_CONTROL_OWNERS`, `selectReview`) live in `packages/engine/src/domains/workflow/review-selection.ts`; the CLI projection and Assignment front-matter fallback are in `packages/commands/src/families/validation.impl.ts` and `packages/engine/src/domains/workflow/dispatch.ts`. Review orchestration and seat budgets belong to the `mstar-review-qc` skill.

## Visible run limits and MSTAR_RUN_CAPACITY

Every enforced limit states its owner and purpose, measurement source, observable outcome and enforcement (`engine` or `external`) in `RUN_LIMITS` (`packages/engine/src/domains/workflow/run-outcome.ts`). The catalog includes `review-seat-expansion`, `implement-round-capacity`, `host-process-timeout`, `host-context-window`, `pr-review-tier-caps` and `skill-eval-unit-timeout`; owning symbols carry the numeric ceilings rather than this guide. A stop records a known `RUN_LIMITS` id, never a free-form name, and `limitRecord` refuses an externally enforced id. `mstar roles dispatch` projects the declared limits in `runLimits`.

`mstar sdd exec` reads the host's remaining capacity from one-line JSON in the child environment variable `MSTAR_RUN_CAPACITY`:

```json
{"limitId":"host-context-window","remaining":<finite number>,"unit":"tokens","measurementSource":"<non-blank source>"}
```

The only accepted limit id for capacity is the engine-enforced `host-context-window` (an externally enforced id, a non-capacity id, a mismatched `unit`, a non-finite `remaining` or a blank `measurementSource` is invalid). A valid value is reported in the run context (`run.context.capacity.supported: true`); a remaining value at or below zero classifies the run as `capped` under `host-context-window`. An unset variable keeps the explicit `unsupported` disclosure. An invalid value is refused as `sdd.exec.run-capacity-invalid` before any child process starts; the recovery is to replace `MSTAR_RUN_CAPACITY` with the JSON the host published or unset it, then rerun the `mstar sdd exec` invocation.

On omp, the coordinator extension publishes `MSTAR_RUN_CAPACITY` from the host's context usage on shell calls (`ExtensionContext.getContextUsage()`, `contextWindow - tokens`); when no valid reading exists it adds no prefix. `MSTAR_RUN_ORIGIN` remains unsupported on omp (as on every hosted-subagent adapter): the lead's origin is minted only by a CLI lead (`session run` or `mstar session origin --shell`) and inherited by `mstar sdd exec`, which refuses missing/invalid inheritance with `sdd.exec.run-origin-missing` or `sdd.exec.run-origin-invalid`. The per-host disclosure table and the `capped`/`timed_out` recovery contract are in [run-origin-disclosure](../skills/mstar-host/references/run-origin-disclosure.md) and [run-outcome](../skills/mstar-harness-core/references/run-outcome.md).

## dsh audit validation uses the shared command

The native dsh `mstar_audit_validate` tool is removed. Use the shared review-report credential validator:

```bash
mstar audit validate <report> [--list violations|secrets] [--offset <n>]
```

It is available on the CLI, on the folded `mstar_audit` MCP family as action `validate`, and in the command schema. Omitting `--list` returns the first page of both lists; `--list` narrows one; `--offset` is a zero-based row offset passed from `page.nextOffset` to retrieve the next page. A clean report returns zero counts with `audit.validate.ok` (exit `0`). Findings refuse `audit.validate.secrets-found` (exit `1`) with full counts, a bounded page and the `page.nextOffset` handle; secret rows carry only `{line, type}` and never reproduce the value. A missing report refuses `audit.validate.report-missing`, and a directory or permission-denied path refuses `audit.validate.report-unreadable`. The recovery is to redact the value, reference the file:line and credential type only, then rerun the command.

On dsh, the surface exposes only the two boundary tools `mstar_plan_bind` and `mstar_execution_clear`. The dsh audit write-intent gate consumes the shared engine validator through the kernel entry, and its credential scan is unchanged. dsh review-report validation is `mstar audit validate <report>` (or `mstar_audit` action `validate`); coordinator ledger attribution uses native `mstar_plan_bind`, and slot clearing uses `mstar_execution_clear`. The retirement is recorded in `packages/engine/src/kernel/audit-validate.ts`, `packages/commands/src/families/audit.ts`, and the dsh reference [hosts/dsh.md](../skills/mstar-host/references/hosts/dsh.md).

## omp extension slimming and goal-verification

`@mstar-harness/omp` ships three extensions: `extensions/coordinator.js` (the host-derived `mstar_coordinator` tool and shell identity injection for `MSTAR_HOST_SESSION_ID`/`MSTAR_LEAF_SEAT`), `extensions/goal-verification.js` (the Goal + Verification hints below), and `extensions/mcp-identity.js` (per-call host session-id injection for eligible MCP actions). The former Phase-2 orchestration extension (including background advisory/extra-turn messages) and the former iteration model-handoff state machine (its tool, plugin settings, notices and readiness state) are removed; `mstar_model_handoff` and `mstar_phase2` no longer exist and no extension emits background notices, advisories or automatic continuation turns.

The goal-verification extension works only from the native plugin setting `prepareSlow` (default `false`), which is the only plugin setting on this surface:

- On a non-empty `verifier` subagent spawn, `before_subagent_spawn` returns `{ model: event.patterns, note }`. The `note` reports whether the configured verifier candidate model family differs from the parent session's current family (or states `cross-family unavailable` when the candidate stays in the same family or a family is unresolved). `model` is an unchanged echo of the already-configured `event.patterns` so omp retains the `note`; the extension never selects a different model, returns `block`/`reason`, or overrides native verifier configuration. Empty patterns and non-verifier agents return no result.
- With `prepareSlow: true`, a top-level session that reads `mstar-prepare` (`skill://mstar-prepare`) switches once to `@slow` and stays there while prepare runs. When a plan's Goal Contract becomes owner-confirmed (`goal_contract_confirmation: owner-confirmed` with equal non-empty `goal_contract_revision` and `goal_contract_confirmed_revision`), it restores the prior model. A manual model change while pending cancels the pending restore; failures stay silent and no notices, advisories or automatic continuation turns are emitted.

The three-extension surface and setting are documented in the [omp package README](../packages/omp/README.md) and the omp reference [hosts/omp.md](../skills/mstar-host/references/hosts/omp.md). Keep the plugin and CLI on the same release; `mstar doctor --target omp` reports a mismatch.

## Goal Contract, prototype baseline, and blind product review

Prepare can freeze the owner's intent before specifications rewrite it, and plans keep criteria, tasks and evidence traceable to it. The former [goal-driven delivery ADR](adr/rejected/process/2026-12-11-goal-driven-delivery.md) is rejected as superseded by the historical [RC7 light-ceremony convergence record (now archived)](adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md), which unified blind verification onto standalone `mstar verify` (with `prototype-drift` and `{NOTES_DIR}` Anchor Bundles) and retired offline human-rated anchor calibration and fixed-cohort adoption mandates as promotion gates. The Goal Contract, prototype baseline, and blind review conventions operate as follows.

### Goal Contract and trace

A plan carries one `## Goal Contract` section with six required parts: Goal, Target users, Expected behavior change, Non-goals, Success signals and Assumptions. The first five are owner-confirmed; changing any of them advances `goal_contract_revision` and requires renewed owner confirmation of `goal_contract_confirmed_revision`. Assumptions are the author's inferences and do not by themselves advance the revision or require re-confirmation. A plan front matter records `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation: owner-confirmed` and `goal_contract_confirmed_at`; under `assertPlanAdmission`, only structural/identity violations hard-refuse (absent or unparseable frontmatter, missing or invalid `plan_id`), while incomplete or stale contract findings soft-land as Yellow advisory `recovery.warnings[]`.

The `## Acceptance Criteria` table has six columns — `ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`. Every row repeats the plan's `goal_contract_revision`, names at least one goal item enumerated as `- G<N>: …` under Expected behavior change or Success signals, and declares exactly one evidence type (`test`, `trace`, `screenshot/video`, `manual checklist`). Every task carries `Satisfies: <criterion ids>`. An untraced criterion, an uncovered goal item, an invalid evidence type, or a task without `Satisfies` emits a Yellow advisory warning at admission (structural hard-refusal covers only absent/unparseable frontmatter or missing/invalid `plan_id`). The template and rules live in the [plan template](../skills/mstar-artifacts/templates/plan.main.md) and [phase gates](../skills/mstar-phase-gates/SKILL.md).

### Confirmed prototype baseline and dual-baseline evidence

A plan that judges a capture — `verification_surface: visual`, or any criterion whose evidence type is `screenshot/video` — declares `prototype_revision` and `prototype_confirmation: owner-confirmed`; a criterion whose evidence type is `screenshot/video` emits `lint.plan.prototype.mode` unless `verification_surface` is `visual` (under RC7, `assertPlanAdmission` downgrades non-parse `lint.plan.*` findings to Yellow `recovery.warnings[]` rather than hard-refusing admission). A `behavioral` plan needs no prototype baseline, and a declared `prototype_revision` under any surface owes its owner confirmation. Prototype confirmation approves a design baseline only and authorizes no implementation or merge.

In standalone `mstar verify`, `init`, `packet`, and `record` accept `--prototype-revision <rev>` and `--prototype-file <abs-path>` (validated symmetrically with `--goal-file`), defaulting ad-hoc `prototype_revision` to `"ad-hoc"` when `--prototype-file` is supplied or `"N/A"` otherwise. Passing an explicit revision that conflicts with non-`"N/A"` plan frontmatter refuses `verify.manifest-conflict`. Packets render a `## Prototype Baseline` pointer without inlining raw prototype source, and `status` and `digest.md` surface `prototype_file`.

The confirmed prototype revision is the acceptance baseline beside the Goal Contract: a later prototype change invalidates that comparison, not the criterion, and a result that matches one baseline but reports `missing` or `mismatch` against the other is an acceptance finding. A stale record is repaired only by updating it to the plan's declared revisions with **both** results `missing`, or by recapturing or re-judging the scenario against its declared baseline. A task report's `Scenario:` block carries the five baseline fields `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result`, plus `Artifact` as a separate required field:

```text
Criterion: <criterion>
Contract revision: <plan goal_contract_revision>
Prototype revision: <plan prototype_revision or N/A>
Contract result: match | mismatch | missing
Prototype result: match | mismatch | missing
```

`Artifact: missing` states both results as `missing`. Report lint checks the block against the plan only when given it: `mstar lint <report> --type report --plan <plan-file> --profile mstar` refuses a block naming a revision other than the plan's `goal_contract_revision` or `prototype_revision`, and for a `visual` + `final` plan refuses a block when the plan declares no confirmed `prototype_revision`. Without `--plan`, report lint proves structure only, never freshness.

### Blind product review and `mstar verify` sidecar

Before PM Acceptance — or asynchronously during implementation via `async-sidecar` — one fresh, independent blind product reviewer may judge the product through standalone `mstar verify init|packet|record|resolve-memo|status` (no `store.db` or plan file required). It starts in a fresh session with no contribution to the design, implementation or advisory review and runs on a model family different from the implementer's; where the host cannot supply one, the record states `cross-family: unavailable` with its reason.

`mstar verify` accepts two clean packet shapes:

- **Standard 3-input packet:** the confirmed Goal Contract with its revision; the applicable confirmed prototype revision or `N/A` (`## Prototype Baseline` pointer, no raw source); and one evidence entry per locked criterion (goal item, definition, evidence type, revision, and actual evidence or explicit `missing`), with redacted user-visible inputs and outputs.
- **RC7 4-input async sidecar packet:** the frozen Goal Contract with its revision; the confirmed prototype revision or `N/A` (`## Prototype Baseline` pointer via `--prototype-file` / `--prototype-revision`, never raw source); the `Base Observation Bundle`; and the `CP-k Observation Bundle` plus In-slice/Deferred claims.

Both packet shapes exclude source, diffs, identities, plan/task narrative, self-assessments, producer/QC verdicts, previous scores, operator ratings, and feedback exports. For `mstar verify record`, the reviewer returns claim rows, coverage counts, limitations, and one verdict state: `on-track` | `impl-drift` | `prototype-drift` | `goal-or-assumption-break` | `evidence-missing` (`prototype-drift` marks pre-implementation prototype baseline issues without forcing `impl-drift`). `impl-drift`, `prototype-drift`, or a baseline regression opens a Steering Memo resolved via `mstar verify resolve-memo`.

Reviewer eligibility is recorded out of band, never inside the packet: the model family's identity or the reason it is unavailable, any `cross-family` limitation and its reason, session independence and any truncation. If a cross-family reviewer is unavailable, prior involvement exists, the packet is contaminated (`verify.packet-contaminated`) or truncated, or family or session independence is unobservable, the record discloses the reason and uncovered claims and is never treated as a blind pass. This review adds no QC seat, changes no completion-scoped selection and never supplies missing execution evidence; PM Acceptance remains the sole completion authority.

The five-dimension scoring rubric — Requirement understanding, Prototype fidelity, Behavior coverage, Goal attainment and Over-design (higher means less excess) — is an **optional, uncalibrated advisory reference** with no total, average, threshold or automatic pass/fail. Offline human-rated anchor calibration and fixed-cohort adoption mandates are retired as promotion gates; ratings stay subordinate to observed claim rows, a missing artifact stays `missing`, a human rating may cover an `abstained` dimension on the same evidence but never a missing criterion or the blind conclusion, and no score decides acceptance, priority or merge. The procedure, packet rules, sidecar contract, rubric and rating-record template are in [PM Acceptance](../skills/pm/references/acceptance.md), [blind review](../skills/mstar-verification/references/evaluation/blind-review.md), [async sidecar](../skills/mstar-verification/references/shared/async-sidecar.md), [scoring rubric](../skills/mstar-verification/references/evaluation/scoring-rubric.md), [product-review-rubric.md](product-review-rubric.md) and [product-review-rating-record.md](product-review-rating-record.md). The earlier implemented decisions remain [zero-ceremony intent kernel](adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md) and [model-calibrated harness maintenance](adr/implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md).

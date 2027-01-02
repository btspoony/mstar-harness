# Changelog

All notable changes to the `@mstar-harness/dsh` package are documented in this file.

The monorepo root [CHANGELOG.md](../../CHANGELOG.md) summarizes cross-surface releases.

## [Unreleased]

## [7.3.0] - 2027-01-02

- Version alignment with harness **7.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.3.0**.

## [7.2.0] - 2027-01-02

- Version alignment with harness **7.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.2.0**.

## [7.1.2] - 2027-01-01

### Fixed

- **DSH 0.4 minor compatibility:** `engines.dsh` now accepts the whole 0.4 line, `>=0.4.0-rc.1 <0.5.0`; the skill-local subplugin is mounted through `ctx.plugin` again, because cordis 4.3.0 (DSH 0.4.0-rc.1) has no `ctx.use`.

- Version alignment with harness **7.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.1.2**.

## [7.1.1] - 2027-01-01

### Fixed

- **Native subagent start dispatch gate:** `startActivation` now validates every effective spawn target (mapped tool-default/role preset and prompt-derived `execute_as`, including plain prompts) against `DISPATCH_MATRIX` / caller-scoped anti-recursion before calling the provider, while preserving pass-through for unmapped custom `agent_preset` values.
- **Plain-prompt dead branch removed:** dropped the unreachable `enforceCallerOnPlainPrompt = false` parameter/branch in `gateAssignmentText`; plain-prompt behavior is unchanged.
- **Deny reason deduplication:** `DshHostAdapter.dispatchGate` now merges `extraViolations` by violation `code`, so each `dispatch.*` code appears once in a denial reason.

- Version alignment with harness **7.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.1.1**.

## [7.1.0] - 2026-12-31

### Added

- `mstar view serve --bind` now defaults to `auto`, selecting the first non-internal Tailscale `100.64.0.0/10` IPv4 interface and falling back to `127.0.0.1`; explicit `--bind tailscale` stays fail-closed and explicit `127.0.0.1` stays loopback.
- `mstar harness init` refreshes an existing root `AGENTS.md` `mstar:repo-skills` index block, `--refresh-skills` also refreshes an existing `project-decision/SKILL.md` without requiring `--decisions`, and rerunning it pins an unpinned `design-system/SKILL.md` `sync_commit` once the repository has a commit.
- `mstar skill-draft promote --to knowledge` writes the current `HEAD` as `sync_commit` (plus `affected_paths`) when `--covered-paths` or `--affected-paths` is supplied.
- `mstar setup --check` now checks tracked corpora, `.agents/skills/`, the root `AGENTS.md` repo-skills index, a `verify-<app>` cockpit, and `collaboration.db`, reporting an executable recovery command for each; a missing `.mstar/` recommends `mstar harness init`.
- Fixed `DESIGN.md` `consumerRoots` to point at `packages/dsh/src/client/panel` and replaced undeclared `--ms-*` variables in `panel.module.css` with tokens declared in `design-system/tokens.css`.

### Changed

- Aligned the dsh host with DSH 0.4.1-alpha.1: declared the supported range through `engines.dsh`, trimmed DSH peers to imported modules, moved the remaining corridor pins and the root plugin-manager override to the alpha train, and migrated `ctx.plugin` calls to `ctx.use`.
- Removed the retired `workflow`/`ralph` gate, scripts, tests and model-facing guidance; read-only fan-out now points at multiple `subagent` calls (in Agent Mode, `tools.subagent` from one `run_code` program).
- Injected the Agent Teams prompt contract only while `agentTeams.isEnabled(agent)` is true for the carrying agent, documented Agent Mode (`ptc`/`run_code`) gate coverage, and aligned `dsh.client.inject` with its informational meaning.

### Fixed

- **Restored the Steering Memo hard gate.** `mstar run land`, `mstar run archive`, and `mstar pr merge-gate` refuse with `coordination.steering-unresolved` while an open Steering Memo exists, include an executable recovery path, and `mstar run status` now surfaces disk-scanned open memos and pending steering decisions.
- **Closed resolve-memo and attempt-validity bypasses.** `fixed-and-reverified` requires a post-failure recovery attempt on the same checkpoint, `owner-waived` requires a non-empty reason and matching Owner receipt, `plan-reopened` no longer permanently waives checkpoints, latest-attempt freshness applies, and verification evidence/ledger writes plus leaf-seat actions are protected.
- **Hardened blind packets and `verify record`.** Packet provenance and contamination checks apply on record, visual/behavioral `on-track` records require canonical packets, prior-verdict text is rejected in observations, expanded source and diff markers are hard contamination, packet copies redact secrets, and verifier shells are strictly read-only.
- **Propagated Anchor Bundle revisions and lightweight runs.** `VerificationAttempt` records goal-contract/prototype revisions, forward revision advances invalidate stale attempts, blind-packet headers match the live plan, checkpoint parsing is unified, `--run <slug>` works without a ledger, and `run init --plan` runs the plan-quality bar.
- **Unified multi-plan views and Steering decisions.** `mstar view list`, `mstar view decisions`, and `mstar view serve` discover nested evidence bundles and steering memos, while `mstar view decide` resolves steering memos and preserves append-only receipts.
- **Propagated tamper-lock to every host write gate.** OMP, OpenCode, and DSH now enforce `.mstar/locked-paths.json` through the shared host write gate with the same `write.tamper-lock` refusal and `mstar verify unlock-tests` recovery.
- **Hardened `verify doctor` and `verify bootstrap`.** Doctor reports missing declared covered paths, and bootstrap emits a verify-kind `SKILL.md` with starter `covered_paths` and refreshes the root `AGENTS.md` repo-skills index when its markers exist.

- Version alignment with harness **7.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.1.0**.

## [7.0.0] - 2026-12-30

- Version alignment with harness **7.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0**.

## [7.0.0-rc.11] - 2026-12-30

- Version alignment with harness **7.0.0-rc.11**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.11**.

## [7.0.0-rc.10] - 2026-12-30

- Version alignment with harness **7.0.0-rc.10**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.10**.

## [7.0.0-rc.9] - 2026-12-30

- Version alignment with harness **7.0.0-rc.9**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.9**.

## [7.0.0-rc.8] - 2026-12-30

- Version alignment with harness **7.0.0-rc.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.8**.

## [7.0.0-rc.7] - 2026-12-29

- Version alignment with harness **7.0.0-rc.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.7**.

## [7.0.0-rc.6] - 2026-12-29

### Added

- **Active pre-edit knowledge recall & Direct-Contract Capture/Defer**: upgraded seeded `corpus-discovery` (`scaffold.ts`) to bounded pre-edit pitfall/spec recall (max 2 read-only lookups, zero CLI), added 1-line hooks in `mstar-prepare` and `mstar-coding-behavior` without raising `skill-budgets.manifest.json` ceilings, and removed retired `plan Done` / `store.db` references under `skills/mstar-knowledge/**`.
- **Knowledge staleness advisory & unified `repo-skills` lint**: added non-blocking `compound.knowledge.stale` warnings for optional `sync_commit` + `affected_paths[]` in `mstar lint --type knowledge` / `compound`, extracted the shared `sync_commit` resolution/diff helper from `verification-cockpit.ts` (`mstar verify doctor` unchanged), and added `mstar lint --type repo-skills` checking structure, `sync_commit` drift, broken relative links, budget, non-blocking `retire-advisory`, and non-blocking `agents-index-drift`.
- **Root `AGENTS.md` idempotent sync**: added `mstar harness sync-agents [--project-dir <abs>] [--apply]` (dry-run default) managing only the `<!-- mstar:repo-skills:start/end -->` block in repository-root `AGENTS.md` (distinct from `.agents/AGENTS.md`, symlink-safe, zero plugin skills, never touching `CLAUDE.md`).
- **Managed host project `.agents/skills/` loaders**: verified `omp` native `agents` discovery, added the isolated `mstar-workspace` provider in `dsh` (keeping `mstar` at `includeDefaultRoots: false`), added symlink-safe collision-free workspace skill loading in `opencode-v2`, and updated `docs/specs/architecture/document-corpus.md` with isolated test evidence.

- Version alignment with harness **7.0.0-rc.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.6**.

## [7.0.0-rc.5] - 2026-12-29

- Version alignment with harness **7.0.0-rc.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.5**.

## [7.0.0-rc.4] - 2026-12-29

- Version alignment with harness **7.0.0-rc.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.4**.

## [7.0.0-rc.3] - 2026-12-29

### Breaking

- **Pure method-core `core` skill tier (clean cut, no aliases):** `CORE_ENTRY_SKILLS` is now `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, and `drt` while the nine `COMPANION_SKILLS` stay as-is; `orche`, `pm`, `pm-iteration`, `mgr`, and `mstar-harness-core` move to `--level full` (and remain package-readable by path). Default `core` exposes 13 skills; host bundles, adapters, tests and smoke updated to assert `core` vs `full` from the `exposedSkillNames` SSOT.
- **CLI-First default: 0 MCP tools with explicit `--with-mcp` opt-in:** default `init`/`setup` and default host plugin packages ship no `mcp.json`/`mcpServers` wiring and expose 0 MCP tools; `mstar init --with-mcp` / `mstar setup --with-mcp` (optional `--mcp-profile runtime|full`, default `runtime`; refused without `--with-mcp`) write the host launch config. `mstar mcp` with its `runtime` / `full` tool profiles remains fully available, `packages/omp/src/extensions/mcp-identity.ts` stays for opted-in connections, and host `doctor` reports default 0-MCP installs with the `--with-mcp` recovery.
- **Model inheritance and bounded review budget:** `packages/omp/src/extensions/goal-verification.ts` never switches a subagent model under default configuration (`prepareSlow` only on explicit `true`), and `mstar-verification` / `code-reviewer` state a single bounded round, stop rules, and default model inheritance without raising any skill-budget ceiling.
- **Docs, ADRs and follow-ups:** refreshed `README.md` / `README_CN.md` / `INSTALL.md` / `docs/commands.md` / `docs/runtime-reference.md` for the pure method core, CLI-First opt-in MCP, Direct Contract + Review-Once, `mstar setup`, `mstar view`, and `mstar artifact`; fixed the root changelog package-history links to `packages/opencode-v2/CHANGELOG.md`; added `setup` to Guard 20's installer allowlist; recorded `docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md`, superseding the 2026-12-27 MCP core-tool-profile default-on policy (archived).
- **Retired the `qc-specialist` legacy stack (clean cut, no aliases):** removed `qcreview.ts` and its QC seat exports (`QC_SEAT_IDS`, `QC_REVIEWER_PARAMS`, `selectReview`, `assertDualIdentity`, `executionModeToN`, `assertQcAlignment`) while keeping `decideDelegation` and the explicit `MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` re-export from `@mstar-harness/engine/review-qc`; `prreview.ts`, `prreview-scoring.ts`, `pr-checks.ts`, `audit.ts` and every `mstar review` command are unchanged for `mstar-inspector`.
- **Removed retired commands and role shells:** dropped `mstar review seats`, `mstar review validate-qc-report`, and `mstar worktree qc-alignment`; deleted `agents/qc-specialist*.md`, `agy/agents/qc-specialist*.md`, `codex/agents/qc-specialist*.toml`, and `packages/dsh/workflows/mstar-qc-dual.js`; `retired-agents.ts` cleans old Codex/Agy `qc-specialist` shells during host checks, `cursor`/`zcode` smoke lists now use `code-reviewer`, and `FAMILY_PURPOSE.review` reflects the retained review family.
- **Adopted Direct Contract, Coordination Ledger, and Strict Review-Once (2A) in the skill corpus:** single-track delivery defaults to Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` → `Review-Once` with zero mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md` ceremony; `N >= 2` writers, stacked iterations, or cross-session recovery activate the Coordination Ledger on demand; PR-bot repositories write with zero local static seats after writing and prohibit local static re-review of bot-fix deltas after PR open, while no-bot/offline repositories may optionally run one unified `code-reviewer` round.
- **Retired the `mstar-review-qc` skill and `qc-specialist*` role references, moved the review lenses:** deleted `skills/mstar-review-qc/`, `skills/mstar-roles/references/qc-specialist-shared.md`, and `skills/mstar-roles/references/qc-specialist/`; relocated `deep-review-lenses.md`, `deep-module-vocabulary.md`, and `overdesign-judge.md` into `skills/mstar-audit/references/` and wired them into `code-reviewer.md` and `pr-review.md`; compressed `pr-review.md` to release character headroom without raising any existing skill-budget ceiling, removed `mstar-review-qc` from `TOPIC_SKILLS`, regenerated `capability-declarations.json`, and updated routing evals.
- **Recorded the decision and synced docs:** added `docs/adr/implemented/process/2026-12-28-contract-verify-review-once.md` and synchronized `docs/runtime-reference.md`, `INSTALL.md`, and the dsh README pair.

- Version alignment with harness **7.0.0-rc.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.3**.

## [7.0.0-rc.2] - 2026-12-28

### Breaking

- **7.0 clean cut for `mstar view serve --trust-proxy`:** the boolean flag is replaced by an explicit startup allowlist, `--trust-proxy <host-or-origin[,...]>` (comma-separated bare `host[:port]` or `http(s)://host[:port]`; omitted or empty disables proxy trust, with no boolean shim). The `Host` allowlist comes only from the bound `host:port` (plus loopback aliases) and startup-configured proxy entries — never from request `X-Forwarded-Host` headers; wildcard, path, query, fragment, credentials, non-http(s) schemes, and a bare flag are refused at startup with actionable recovery. Forwarded headers are honored only from loopback peers when `X-Forwarded-Host` matches a startup entry, and `--frame-ancestors` accepts same-site origins matching the bound host or a configured trusted proxy origin.
- Fixed Windows browser opening from `mstar view serve --open` and MCP `mstar_view`: URLs are validated to `http:`/`https:` and passed to the system browser without `cmd.exe` splitting query strings at `&`, so `token` parameters reach the workbench intact.
- Bounded the DSH `mstar/viewMount` listener cache with a per-gateway capacity and FIFO eviction that safely closes the oldest listener without disrupting in-flight starts or concurrent reuse of the same key.
- Hardened the View Server: oversized decision POST bodies now receive `413` and a closed connection as soon as the 16 KB cap is exceeded instead of draining the request, concurrent SSE streams are capped with a structured refusal that includes recovery guidance, and the HTTP server sets explicit header, keep-alive, and request timeouts while healthy SSE connections stay open.

- Version alignment with harness **7.0.0-rc.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.2**.

## [7.0.0-rc.1] - 2026-12-27

### Changed

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.3` to `0.4.0-rc.1`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.4.0-rc.1`. Cordis moves to the rc.1 cohort's `~4.3.0` peer range and schemastery to `^3.21.0`, matching the `dsh-*@0.4.0-rc.1` declarations.
- Moved both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — to `0.10.0`; its peers accept `^0.4.0-rc.1` (and keep `^0.3.0-rc.3` for the previous train), and the consumed structural service surface is unchanged.
- Adaptations for 0.4: retargeted the `MessageSourceMap` declaration to `@deepseek-ai/dsh-llm/types`, renamed the fake `agents` registry seam from `register` to `enter`, and fixed the pre-existing `Bun.spawnSync` probe typings in the install e2e specs. The removed workflow/ralph tools and packages, `AgentFactory.start()`, `session.search`, subagent `outputSchema`, system-prompt `Config` volatility, compaction/ptc-runtime and preset-delegation changes do not touch a consumed seam.
- Moved the design system source to repository-level `design-system/` (`tokens.css`, `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts`); `mstar view` builds its CSS from `design-system/tokens.css`, and `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` replace the package scripts.
- Removed `@mstar-harness/ui` (`packages/ui/`) and the `mstar dashboard` command, server, legacy web client, build scripts, registration, `./dashboard` export, release surface, and CI jobs (`test-ui`, `test-cli-web`) with no compatibility alias; `mstar view serve` remains the single UI, and its read-only `/api/issues`, `/api/issues/<id>`, and `/api/milestones` routes read through `packages/engine/src/application/collaboration-view.ts`.
- Replaced the DSH right-sidebar panel with a thin iframe shell: host `mstar/viewMount` resolves the session workspace and starts or reuses `mstar view serve --embed=sidebar` with the validated frame origin and host language, and the client renders the iframe with `theme`/`lang` query propagation, a `?full=1` pop-out link, and explicit recovery guidance with retry when the workbench is unavailable.
- Removed `@mstar-harness/ui` from the CLI and DSH packages (the CLI also drops its React/React DOM dependencies; DSH retains React for the thin iframe shell) and deleted the old dashboard panel channels (`panelSnapshot`, `dashboardView`, milestone writes); `packages/dsh/src/gates/**` is unchanged.
- Updated README, README_CN, runtime reference, architecture specs, DSH README pair and the CLI task-family index to drop dashboard references and point to `mstar view`, and recorded the single-UI decision in an architecture decision record.

- Version alignment with harness **7.0.0-rc.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.1**.

## [6.6.0] - 2026-12-26

### Changed

- Rebalanced 24 `packages/dsh/tests/` specs covering gates (`dispatch-gate`, `role-gate`, `workflow-gate`, `worktree-l2`, `lease-gate`, `team-dispatch-gate`, `fork-gate`, `fallbacks-advisory`), commands/catalog/flows (`native-commands`, `catalog`, `role-persona`, `misc-seams`, `host-adapter`, `team-agent-flow`, `agent-flow-workflow`, `system-prompt`, `agent-flow`), and skill-lint/fallbacks/seats (`skill-lint`, `fallbacks-seeds`, `skills-mount`, `workspace-resolution`, `persona-seam-probe`, `leaf-seat`, `harness-state`): extracted in-file fixtures and helpers, table-drove repeated scenarios, fixed temp-dir and logger leaks, removed dead fixture fields, and added explicit 30s–60s timeouts on consolidated multi-spawn tests with zero production changes.
- Rebalanced 15 `packages/dsh/` panel, engine-status, runtime, bridge, and e2e test files (`panel-milestone-write`, `panel-snapshot-endpoint`, `engine-status-endpoint`, `panel-navigation`, `engine-status-emission`, `engine-status-store`, `store-cutover`, `execution-read`, `goal-bridge`, `e2e-session`, `plan-mode-bridge`, `install-doctor-e2e`, `install-e2e`, `bundle-layer`, `scripts/check-composition-report.test.ts`): extracted in-file fixtures and helpers, table-drove repeated scenarios, added explicit narrowing assertions before conditionals, fixed temp-dir/fiber cleanup leaks, removed unused fixture fields, and added explicit 30s timeouts on consolidated multi-step tests with zero production changes.

- Version alignment with harness **6.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.6.0**.

## [6.5.0] - 2026-12-25

- Version alignment with harness **6.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.5.0**.

## [6.4.0] - 2026-12-24

### Breaking

- **Breaking export rename (clean cut, no alias):** `@mstar-harness/engine/kernel` renames `LEAD_IDENTITIES` to `DELEGATING_IDENTITIES` with no compatibility alias. Upgrade: replace imports of `LEAD_IDENTITIES` with `DELEGATING_IDENTITIES` and consult `DISPATCH_MATRIX` for allowed dispatch targets.
- **Executable `DISPATCH_MATRIX` and `pm+orche` dispatch caller identity:** dispatch authorization is now driven by the shared `DISPATCH_MATRIX` (`orche` and `pm+orche` may dispatch the 12 canonical leaf roles + `mgr`; `pm`/`pm-iteration` and `mgr` may dispatch the 12 canonical leaf roles only; `drt` has zero delegation). `pm+orche` is a dispatch caller identity only (declared via `MSTAR_SESSION_IDENTITY=pm+orche` or `dsh` `Config.dispatchBinding`), NOT a wire actor — wire actors remain `pm|mgr|orche`.
- **Terminal anti-recursion before shape validation:** leaf callers (`drt` and the 12 canonical leaf roles) and empty-binding child callers refuse terminally in every enforcement mode (including `soft`) before Assignment shape checks (`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`). Unknown callers remain graded by enforcement (`dispatch.caller.unknown`), and unauthorized `pm` -> `mgr` dispatches refuse (`dispatch.target.mgr-unauthorized`) with both recovery exits.
- **Cross-host parity and recovery wording:** `dsh`, `opencode-v2`, and `omp` now enforce the shared engine matrix and caller-scoped anti-recursion consistently; recovery text for `dispatch.anti-recursion.empty-binding` and `dispatch.caller.unknown` names multi-host identity declaration (`MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>`, invoking via a role-bound agent, or setting `dsh` `Config.dispatchBinding`), and role `Blocked` guidance returns to the owning `dispatcher` instead of hardcoding `pm`.
- **Internal derivations and drift guard:** derived `REVIEW_SEAT_ROLES` from the canonical role registry, cleaned up `isReadOnlyAssignmentRole`, and added Guard 21 documentation cross-checks against `DISPATCH_MATRIX`.

### Changed

- **`roles dispatch` dispatch matrix wiring:** `mstar roles dispatch` now reuses the engine `DISPATCH_MATRIX` and `antiRecursionPrecheck`, refusing retired or unknown `execute_as` targets (`dispatch.target.invalid`), leaf/`drt` callers (`dispatch.anti-recursion.zero-delegation`), `mgr -> mgr` (`dispatch.anti-recursion.self-type`), and unauthorized `pm -> mgr` (`dispatch.target.mgr-unauthorized`); an unset `MSTAR_SESSION_IDENTITY` keeps the ordinary `pm` pre-check semantics.
- **`dsh` `agent_preset` target validation:** `dsh` `subagent` / `subagent_fork` calls now validate the `agent_preset` / `agentPreset` spawn target against the caller, so a plain prompt from `pm` targeting `mgr` is refused, and an Assignment whose `execute_as` disagrees with `agent_preset` fails with `dispatch.target-role-mismatch`.
- **`dsh` `workflow` / `ralph` caller guard:** `workflow` and `ralph` runs now refuse leaf roles, `drt`, and unbound/unresolvable callers in every `workflowGate` mode (including `off`) before malformed-args fail-open, while legal delegating callers keep their existing behavior.
- **Verification open-memo recovery hint:** `inspectVerification()` now appends an executable `--reason "<reason>"` placeholder to the `resolve-memo` command when an open Steering Memo has no post-failure `on-track` recovery attempt, so copying the command no longer hits `verify.recovery-invalid`; commands for already-recovered memos stay unchanged.
- **Doctor Kimi/DSH home detection:** `detectDoctorTargets()` now resolves `kimi` via `KIMI_CODE_HOME` (default `~/.kimi-code`) and `dsh` via `DSH_HOME` (default `~/.dsh`), falling back to the default directory on unset or blank env values.
- **Unused config and dead test removal:** removed the unused `packages/opencode-v2/tsconfig.json` and the CI-skipped `packages/cli/test/render-gate.test.ts`.
- **Stale test prune and test env isolation:** pruned the retired `EXPLORE_NO_BRANCH` fixture, replaced silent early returns in `fallbacks-advisory.spec.ts` with `it.skipIf`, and isolated `MSTAR_SESSION_IDENTITY`, `MSTAR_PROCESS_LANG`, and `HOME` at the top level of affected test files so suites pass under inherited env values.

- Version alignment with harness **6.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.4.0**.

## [6.3.0] - 2026-12-24

### Breaking

- **Layer 0 identities are the only session seats:** `@mstar-harness/engine` now exports `LAYER0_IDENTITIES = ["orche", "mgr", "pm", "drt"]`, `LEAD_IDENTITIES = ["orche", "mgr", "pm"]` and `COORDINATOR_SEAT = "pm"`; `ROLE_MAPPING` is the 12 leaf roles only (`agents/*.md`, host agent projections and `CANONICAL_ROLE_IDS` match 1:1), `LEAD_ROLE_ID` and the `project-manager` role are removed, and `capability-declarations.json` is regenerated with no `project-manager` row. Upgrade: replace `LEAD_ROLE_ID` with `LAYER0_IDENTITIES` / `LEAD_IDENTITIES` / `COORDINATOR_SEAT`, and replace role `project-manager` with `pm` (delivery) or the OpenCode primary overlay `orchestrator`.
- **Layer 0 thin entries and PM reference relocation:** `orche`, `mgr`, `pm`, `pm-iteration` and `drt` share the Layer 0 thin-entry closure; `orche` exits the standalone task-pack exception and `orche` / `mgr` cold starts load no `mstar-harness-core`. The five `skills/mstar-roles/references/project-manager*` files are deleted with no aliases: `project-manager.md` -> `skills/pm/SKILL.md`, `acceptance.md` / `operating-contract.md` / `routing-and-dev-allocation.md` -> `skills/pm/references/`, and `plan-management.md` -> `skills/mstar-artifacts/references/plan-management.md`.
- **Wire actor and runtime clean cut `pm | mgr | orche`:** issue and milestone writes accept `--actor pm|mgr|orche` (write seats `{pm, mgr, orche}`; Done and lifecycle coordination owned by `COORDINATOR_SEAT = "pm"`); `--actor project-manager` is refused with `issue.scope-refused` and a recovery to rerun with `--actor pm`. Workflow dispatch and `validation.impl.ts` delegation derive from Layer 0 identities, dsh root sessions default to the coordinator seat `pm` (or `MSTAR_SESSION_IDENTITY` when it names a Layer 0 identity), and OpenCode's model key moves from `agents.project-manager.model` to `agents.orchestrator.model`. Historical SQLite rows whose `actor` column says `project-manager` remain readable without migration.
- **Docs, host quirks and routing evals aligned:** `AGENTS.md`, `docs/`, `packages/dsh/README*` (with updated pairing hashes), `skills/mstar-host/references/hosts/opencode.md` (restored OpenCode v2 and Headless entries under an updated budget), `routing-evals.json` (Layer 0 route migration plus `orche` / `mgr` / `pm` / `drt` boundary and root/child dispatch cases), and `scripts/skill-eval` live wording now name the Layer 0 entries and `pm`; live PM entry links in `docs/migration-6.0.md` and `docs/runtime-reference.md` resolve to `skills/pm/references/acceptance.md`.

### Changed

- **Zero-delegation anti-recursion for all leaf roles:** `antiRecursionPrecheck` now normalizes both caller and `executeAs` via `normalizeAssignmentRole` and refuses any non-empty `executeAs` from `drt` or any canonical leaf role (`CANONICAL_ROLE_IDS`) with `dispatch.anti-recursion.zero-delegation` and direct-completion recovery guidance; `orche`/`mgr`/`pm` dispatch remains allowed.
- **Host runtime gate parity (`omp` / `opencode-v2`):** `omp` `mstar-gates` now validates `dispatch.target-role-mismatch`, enforces anti-recursion via `ctx.agent`, and forwards `ctx.cwd` to `resolveHarnessDir`; `coordinator.ts` prefers `ctx.agent?.kind === "sub"`; `opencode-v2` `dispatch.ts` honors `MSTAR_SESSION_IDENTITY` on `Build`/empty callers with `LAYER0_IDENTITIES` precedence; `omp` and `dsh` docs/comments align with Layer 0 identities and 12 leaf shells.
- **Engine SSOT exports and capability hygiene:** exported `HOST_IDS`/`TOOL_SIGNALS` (adding `"claude"`), `PR_MERGE_POLICIES` (validated in `validateCompassFrontmatter`), disambiguated `PLAN_VERIFICATION_CADENCES` from `VERIFICATION_CADENCES`, exported `PLAN_STATUSES`/`MILESTONE_STATUSES`/`QC_SEAT_IDS`, derived `ISSUE_WRITE_SEATS` from `LEAD_IDENTITIES`, removed 7 dead PM triggers and 2 `TRIGGER_IMPLICATIONS` (regenerating `capability-declarations.json`), removed dead `mstar-coding-behavior` standalone exemption, and synced `hooks/mstar-write-gate.mjs`.

- Version alignment with harness **6.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.3.0**.

## [6.2.0] - 2026-12-23

### Changed

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.8.10 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.8.10. bun.lock re-resolves the @oh-my-pi/* stack to 19.8.10. No adapter change was required.
- Moved both dsh-llm-fallbacks literals (the packages/dsh devDependency and the CLI's mstar.dshLlmFallbacks) from 0.9.2 to 0.9.3.

- Version alignment with harness **6.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.2.0**.

## [6.1.2] - 2026-12-22

- Version alignment with harness **6.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.1.2**.

## [6.1.1] - 2026-12-22

- Version alignment with harness **6.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.1.1**.

## [6.1.0] - 2026-12-22

- Version alignment with harness **6.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.1.0**.

## [6.0.1] - 2026-12-21

- Version alignment with harness **6.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.1**.

## [6.0.0] - 2026-12-21

- Version alignment with harness **6.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0**.

## [6.0.0-rc.7] - 2026-12-21

### Breaking

- **Two-seat QC (`qc-specialist-3` retired, clean cut):** removed `qc-specialist-3` (`qc3.md`) and its host agent shells across all surfaces with no alias or shim. Redistributed QC reviewer focuses across two seats: Seat 1 `qc-specialist` (`Architecture, contracts, and maintainability risk`, `qc1`) and Seat 2 `qc-specialist-2` (`Security, correctness, concurrency, and reliability risk`, `qc2`, absorbing `concurrency`).
- **Dual-review API and CLI flags:** renamed `--tri` to `--dual`, `assertTriIdentity` to `assertDualIdentity`, `dispatch.tri-identity.invalid` to `dispatch.dual-identity.invalid`, and the DSH read-only fan-out workflow `mstar-qc-tri` to `mstar-qc-dual`. Targeted re-review now caps at `N = 1–2` seats.
- **PR-bot-aware review seat selection (`--pr-bot` / `prBotPresent`):** aligned L3 plan QC with the orthogonal three-defense stack (`mstar verify` behavioral blind review, opt-in L2 `code-reviewer`, and PR-bot-aware L3 `mstar review seats`). When `--pr-bot` is set and `risks: []`, `mstar review seats` returns `seats: []` (0 local QC seats); declared risks add only their mapped lens seat(s) (1–2 max); `--dual "<owner>: <reason>"` overrides to both seats regardless of `--pr-bot`.

### Changed

- **Hook target resolution hardening:** hardened `hooks/git-guard.mjs` target resolution (with matching test coverage in `hooks/git-guard.test.mjs`) and rebuilt the bundled `hooks/mstar-write-gate.mjs` and `hooks/session-context.mjs` runtime hooks.
- **Host adapters, CLI `doctor`, and package alignment:** retired `qc-specialist-3` from `agy` and `codex` agent-file generation, added `qa-engineer.md` retirement detection and backup handling for `agy` (matching `codex`), wired retired-agent checks (`qa-engineer`, `product-manager`, `qc-specialist-3`) into both explicit and bare auto-detected `doctor` runs, aligned multi-target bare `doctor` success code to `doctor.ok`, added auto-detection for bare `mstar doctor`, fixed the `omp` pre-hook hint, removed unused workflow-picker client code from `packages/dsh`, and refreshed the paired `packages/dsh` README triplet.
- **Anti-drift machine guards and stale-label cleanup:** added Guards 17–19 in `scripts/drift-lint.ts` (with unit tests in `scripts/drift-lint.test.ts`) to enforce `VERIFICATION_VERDICTS` parity across the four verification skills, `orche` carrier parity between `skills/orche/references/carriers.md` and `README.md`/`README_CN.md`, and valid `docs/adr/proposed/` citations in non-test source files under `packages/*/src/` and `scripts/`; replaced the stale `tri-review N=3` wording in `scripts/skill-eval/ablations.json`.

### Fixed

- Updated **reviewer agent shells** (`agents/code-reviewer.md`, `agents/qc-specialist*.md`) to replace deleted v5 `qc validate-report` and `dispatch validate` bash allow entries with live v6 `review validate-qc-report`, `roles dispatch`, and `audit validate` (both `mstar` and `mstar-harness` prefixes).
- Hardened **`hooks/git-guard.mjs`** to evaluate each `commit`/`push` invocation's own `-C` directory hint independently against default-branch protection and to block `git checkout .` / `git checkout HEAD .` (and `<treeish> .` / `./`) working-tree discards while preserving legitimate branch switches and the existing 3-key stdout denial contract.
- Updated **`hooks/src/session-context.ts`** to report storeless `.mstar/` directories cleanly as standalone workspaces (no `store.not-initialized` stderr noise) and acknowledge Layer 3 standalone skills; extracted shared zero-engine-dependency pure Node-stdlib helpers into **`hooks/src/_shared.ts`** and rebuilt committed `hooks/*.mjs` bundles.
- Removed nonexistent retired v1 `packages/opencode` and `tools/**/*.ts` entries from root **`tsconfig.json`**.
- Updated **`@mstar-harness/omp`** (`goal-verification.ts`) to recognize confirmed Layer 3 `mstar-prepare` Anchor Bundles under `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md` and replaced stale SDK version wording in `coordinator-identity.ts`.
- Aligned **`@mstar-harness/opencode-v2`** (`AGENTS.md`) and **`@mstar-harness/dsh`** (`system-prompt.ts`) with on-demand Layer 3 standalone skills; cleaned up obsolete duplicate-packaging comments in `coordinator-seat.ts`.
- Enabled authorized **`mgr` child sessions** in **`@mstar-harness/dsh`** (`dispatch-core.ts`, `_shared.ts`) to dispatch leaf seats while keeping `drt`, grandchild, non-subagent, and unresolvable sessions fail-closed (`dispatch.anti-recursion.empty-binding`) and blocking `mgr -> mgr` recursion (`dispatch.anti-recursion.self-type`).
- Added visible seat launch and mount failure diagnostics in **`@mstar-harness/dsh`** (`role-persona.ts`, `agent-flow.ts`) so preset validation errors, degraded role-gate catches, and activation throws/rejections are warned and recorded instead of silently swallowed.

### Removed

- Retired all 6 execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), their view-models, exports, and locale keys from `@mstar-harness/ui`.
- Removed the false execution-projection freshness warning banner from `Overview`.
- Simplified standalone `mstar dashboard` and the DSH panel to 3 collaboration tabs (`Overview`, `Issues`, `Milestones`), normalizing retired URL hashes cleanly to `#overview` and retiring `/api/runtime`, `/api/workflows`, `/api/iterations`, and their detail routes.
- Pared engine `DashboardView` to `overview`, `issues`, `issue-detail`, `issue-flow`, and `milestones` with zero execution-store dependency (removing dead `gateStepOf`, `Leases.worktreePath` projection, and compass calendar projections).
- Synchronized `packages/ui/design-system/prototype.html`, `packages/ui/design-system/snapshot.json`, `DESIGN.md`, and `packages/ui/scripts/responsive-sweep.sh` to the 3-tab collaboration-only baseline.

- Version alignment with harness **6.0.0-rc.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.7**.

## [6.0.0-rc.6] - 2026-12-21

### Changed

- Added the repository social preview PNG and documented it in `assets/README.md`.
- Updated the dsh detail pages to show the matching English and Chinese architecture hero SVGs.

- Version alignment with harness **6.0.0-rc.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.6**.

## [6.0.0-rc.5] - 2026-12-19

### Changed

- Slimmed the **Assignment frontmatter schema** to a 30-key minimal-intent kernel (`2` always-required, `6` conditionally-required, `1` derived-default `delegation`, `21` active optional), retiring 34 zero-consumer ceremony keys (now refused as `document.frontmatter.unknown`) and surfacing derived leaf defaults (`delegation`, `acceptance_gate`, `findings_cleanup`, `who_runs_this_turn`) from `mstar roles dispatch`.
- Added the deterministic read-only **`mstar pr checks`** settlement probe (`pr.checks`, MCP `mstar_pr` `action: "checks"`, engine `evaluatePrChecks`) to bind required CI, review-bot check-runs, marked overall comments, anchored line-comment counts, and optional empty-increment inheritance to the live head SHA.
- Synced `mstar-roles` (`dispatch-and-assignment.md`, `pr-delivery.md`), `mstar-sdd`, `mstar-dispatch-gates`, and `mstar-use-cli` to the minimal Assignment kernel and `mstar pr checks`, and lowered their skill-budget ceilings accordingly.

- Version alignment with harness **6.0.0-rc.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.5**.

## [6.0.0-rc.4] - 2026-12-18

### Changed

- **Cleaned stale DSH and shared-UI comments and the retired roadmap fixtures.** Removed tautological helper comments in `packages/dsh/src`, corrected stale file-era wording and the retired `store migrate` recovery hint in the engine-status catalog, removed the unused detail `id` prop, replaced roadmap fixtures with milestone-board fixtures in `packages/ui/design-system/prototype.html` (dropping stale roadmap copy keys), corrected stale IssueDetail/progress/chart comments, and regenerated the prototype snapshot while keeping `DESIGN.md` in step.

### Removed

- **Retired pre-5.0 file-era store migration machinery:** removed legacy register migration modules, file-era `store migrate` / `store activate` / `store retire` / `store init --discard-legacy` verbs, and their recovery/refusal paths; live store init, upgrade, backup and collaboration flows remain, with file-era inputs directed to the published 5.x bridge in `docs/migration-6.0.md`.
- **Removed retired compatibility seams:** dropped `@mstar-harness/opencode` v1 plugin detection, `assignment.presence.*` violation aliases, the dead `plan-path.conflicting-declaration` refusal code, and deduplicated write-intent validation through the shared `declaresWriteIntent` engine export.
- **Cleaned stale comments and recovery text:** corrected archived ADR pointers, removed orphan and tautological comments in the engine and hooks, fixed the version-pin scanner dead flag and docstring example, and rebuilt bundled hooks.

- Version alignment with harness **6.0.0-rc.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.4**.

## [6.0.0-rc.3] - 2026-12-18

### Breaking

- **Converged the 6.0.0 command catalogue to object-first ids and removed retired flags.** `workflow-note.append` folded into `workflow.note`, delivery anchors and compass repair folded into `workflow.config`, `status.findings-cleanup` into `plan.findings-cleanup`, `status.tech-debt` into `issue.tech-debt`, `run.origin` into `session.origin`, `planboard.check` into `iteration.planboard`, `dispatch.validate` into `roles.dispatch`, `qc.validate-report` into `review.validate-qc-report`, `plugin.validate` into `host.plugin`, `report` into `harness.report`, and `compound.validate` / `design-md.validate` / `skill.lint` into `lint --type compound|design-md|skill`; `--branch-source`, `status.validate --path`, `plan.prepare --acceptance-gate` and `session.run --role` are gone, and `status.validate` publishes no CAS tokens.
- **Cleaned the CLI/MCP transport surface.** MCP no longer publishes `mstar_store`, single-action folded tools accept their fields without an `action` field, generic refusals no longer name `mstar_plan_bind`, dead `defaultHarness` / stale `FAMILY_PURPOSE` / `ROOT_FREE_COMMANDS` entries and the retired `mstar project` shim are removed, `doctor` accepts only OpenCode V2 config, `init --yes` is refused as unknown, `milestone list` returns one data level with bounded resolved issues, and `issue.list` recoveries name the read route.
- **Finished the engine deferral cleanup.** The pre-5.0 collaboration cutover commands and machinery, `withCatalogRelocationLaneHeld`, the `"projects"` store root, retired move-handoff fields and historical read tolerances are removed (retaining only the ADR 2026-11-11 acknowledgements), with recovery text updated to supported routes and `projection_*` untouched.
- **Unified the live host write gates.** OpenCode V2, ZCode hooks, omp and dsh now call the shared `evaluateHostWriteGate` from `@mstar-harness/engine/workflow`, preserving each host's refusal channel and messages.
- **Emptied the refusal/help lint allowlists.** Refusal-quality and help-reachability lint diagnostics are fixed at their source and both allowlists are empty; the changed-lines comment ratchet and the ascii/hash/dsh/gate-registry/engine-deps/drift gates pass.
- **Removed OpenCode V1 (`packages/opencode`) and `--opencode-generation`.** `mstar init --target opencode` / `doctor` no longer accept the generation flag; the opencode adapter writes only the V2 config surface (`plugins`, `agents.<role>.model`, `mcp.servers`). The `@mstar-harness/opencode-v2` package name is unchanged and its SDK references align to `2.5.1`; its `project-manager` shell is now a one-line `Use the pm skill.` entry that boots through `entry-contract.md`, and the dead `Work mode: lead` asset-loader branch is gone.
- **Engine peer range for dsh tracks the release version.** `packages/dsh/package.json` `peerDependencies["@mstar-harness/engine"]` is validated and bumped with every release alongside the root dependency.
- **Qoder plugin packaging is self-contained.** `mstar workflow resume --workflow <id>` replaces the retired `mstar plan bind` projection, `.qoder-plugin/mcp.json` launches `npx -y @mstar-harness/cli@<version> mcp` and is tracked by the release surface gate, and the orphan `skills/orche/references/channel.md` is no longer shipped (packaged skill projections carry Qoder's channel boundary inline).
- **dsh and omp seam cleanup.** dsh PR seats name `mstar review budget`, dispatch residency enforces `Main worktree branch` without a `branch.base` fallback, the engine-status catalog drops the stale `MstarHarnessProject` wrapper, tool admission records the current `workflow.resume` primary interface, and stale comments/manifest wording are corrected. omp drops the 108-line §2.0.2 lazy dispatch-gate shim, duplicate `harness-*` mirrors and `dist/` copies, and retired tool citations.
- **Agent and rule permissions align with the 6.0 entry contract.** `agents/code-reviewer.md` gains `.mstar/reviews/**` write access, `agents/qc-specialist*.md` and `agents/code-reviewer.md` drop retired `.agents/` and `.worktrees/` paths, the agy read-only seats expose only `read_file`, Cursor rules follow the entry contract without `/pm`, `store upgrade` import or blanket core-first loading, and `hooks/hooks.json` describes the current authority refusals.

### Changed

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.8.0 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.8.0. bun.lock re-resolves the @oh-my-pi/* stack to 19.8.0 with one copy of each package. No adapter change was required.
- Moved both dsh-llm-fallbacks literals (the packages/dsh devDependency and the CLI's mstar.dshLlmFallbacks) from 0.9.0 to 0.9.2. 0.9.1 and 0.9.2 only move the plugin's @deepseek-ai/dsh-* peer surface to 0.3.0-rc.2 and 0.3.0-rc.3, matching the repo's rc.3 line, with no source change.

- Version alignment with harness **6.0.0-rc.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.3**.

## [6.0.0-rc.2] - 2026-12-17

### Breaking

- **The repository is now the only collaboration scope.** The `mstar project` command family, project rows, dashboard `--project <projectId>` option, project query parameters and project detail route are removed with no alias. Use repository-scoped `mstar issue` and `mstar milestone` commands.
- **Collaboration schema v12 is a deterministic, receipted upgrade.** Run `mstar store upgrade --operator <name> --harness <absolute-control-root>` after taking a verified collaboration backup. The upgrade flattens project milestones into repository `milestones`, keeps at most one optional Linear binding, removes `issues.project_id` and `issue_moves.destination_project`, and records collision maps, renames and archived project rows in its receipt. Multiple effective bindings, non-terminal moves, duplicate sync ledgers, missing occurrences/references, and unsafe remote-cache rewrites refuse before DDL with named recovery.
- **Linear mirroring is optional and limited to one project per repository.** Bind or inspect it with `mstar store collaboration bind` and `mstar store collaboration show`; an absent binding leaves local/mirror issues and milestones fully usable. Rebinding an existing repository to a different remote project is refused. Remote selectors must use version 2's single `binding` object; version 1 and `projects` arrays are retired.
- **Local research moves to dated notes.** Use `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` (default `{HARNESS_DIR}/notes/`, override with `.mstarc` `notes_dir`) instead of `{PROJECT_DIR}/<id>/references/`. Notes remain Git-ignored, create-only and outside all database/schema/gate authority.
- **File-era residual registers have a supported pre-upgrade bridge.** Version 6.0.0-rc.2 has no live `projects/<id>/residuals.json` reader or auto-discovery. Repositories still holding those files must first run the 5.x / 6.0.0-rc.1 `mstar store migrate` flow before upgrading. On rc.2, an already reviewed manifest can still be applied with `mstar store migrate --apply --manifest <path>`.

### Changed

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.2` to `0.3.0-rc.3`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.3.0-rc.3`. Cordis moves to the rc.3 cohort's `~4.2.1` peer range and schemastery to `^3.20.1`, matching the `dsh-*@0.3.0-rc.3` declarations.
- Kept both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — at `0.9.0`; its published peer range `^0.3.0-rc.1` accepts `0.3.0-rc.3`. The newer `0.9.1` release exists and is also compatible; the pins are unchanged.
- The rc.3 user-question timeout, optional working-directory/tool-registry config, Chat preset tool narrowing, and CUA default changes do not reach this package; no source or test-composition adaptation was required. The corridor knowledge pages record the rc.3 hop.

- Version alignment with harness **6.0.0-rc.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.2**.

## [6.0.0-rc.1] - 2026-12-16

### Breaking

- Removed the dsh native `mstar_audit_validate` tool (use the shared `mstar audit validate <report>` command, also folded as `mstar_audit` action `validate`). Added `mstar audit validate <report> [--list violations|secrets] [--offset <n>]` — the shared review-report credential validator, available on the CLI, the folded `mstar_audit` MCP family (action `validate`) and the command schema; a clean report returns zero counts, findings return `audit.validate.secrets-found` with a bounded page and `page.nextOffset` retrieval handle (secret rows carry only `line` and `type`), and missing/unreadable reports refuse as `audit.validate.report-missing` / `audit.validate.report-unreadable`.
- The dsh audit write-intent gate now consumes the shared engine validator through the kernel entry (the credential scan is unchanged) and the dsh surface exposes the two boundary tools only (`mstar_plan_bind`, `mstar_execution_clear`).
- The tool-admission manifest, spec and checker tests are updated for the retired record — no `pending-retirement` entry remains.
- Updated the `mstar-host` host-quirks dsh bullet to name the shared `mstar audit validate <report>` command.

- Version alignment with harness **6.0.0-rc.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.1**.

## [6.0.0-alpha.5] - 2026-12-16

### Changed

- **Bounded dsh native tool contracts (#1092):** `mstar_audit_validate` now returns bounded pages (`AUDIT_VALIDATE_PAGE_SIZE = 25` rows per list per call) with full `counts`, `list` / `offset` parameters, and `page.nextOffset` as the retrieval handle; `secrets` rows stay `{line, type}` only and secret values are never reproduced; missing and unreadable report paths return structured `refused.code` envelopes (`audit.validate.report-missing` / `audit.validate.report-unreadable`) instead of throwing. The three native tool descriptions now state seat, host-derived identity, result, refusal, write, and bounded-result contracts; `mstar_plan_bind` registers under the literal name, and the module header names the `mstar_audit` family's actual `report` / `scan` actions.

- Version alignment with harness **6.0.0-alpha.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.5**.

## [6.0.0-alpha.4] - 2026-12-15

### Changed

- Replaced the three lead iteration slash commands `/iteration-start`, `/iteration-drive` and `/iteration-loop` with one `pm-iteration` skill entry, retiring those commands with no alias; managed legacy links are removed on install. The lead entries are now exactly two skills: `pm` for one plan or hotfix, and `pm-iteration` for an iteration. `pm-iteration` routes by state and intent — resumes an active locked iteration, runs autonomous Phase 1 only on explicit opt-in or a declared scale (`S`/`M`/`L`/`XL`, default `M`), and otherwise runs interactive Phase 1 with a post-lock continue or stop choice. `pm` stops at iteration scope and names `pm-iteration`. The eight direct `amazing-*` / `codebase-*` commands are unchanged.
- The escalation token in lint packs and evaluation fixtures is now `pm-iteration`, omp model-handoff arming matches `/skill:pm-iteration`, and routing/skill-eval fixtures, root docs, architecture specs and package READMEs describe the two-entry model.

- Version alignment with harness **6.0.0-alpha.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.4**.

## [6.0.0-alpha.3] - 2026-12-14

### Changed

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.1` to `0.3.0-rc.2`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.3.0-rc.2`. Cordis (`~4.2.0`) and schemastery (`^3.20.0`) are unchanged by this release.
- Kept both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — at `0.9.0`; its published peer range `^0.3.0-rc.1` accepts `0.3.0-rc.2`.
- The rc.2 CUA bundle retirement, the new `cua-mcp` profile, and the `agent-loop.agents` relaxation do not reach this package; no source or test-composition adaptation was required.

- Version alignment with harness **6.0.0-alpha.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.3**.

## [6.0.0-alpha.2] - 2026-12-14

- Version alignment with harness **6.0.0-alpha.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.2**.

## [6.0.0-alpha.1] - 2026-12-13

### Removed

- Removed 42 unused bindings from the dsh tests and build script, found with `tsc --noEmit -p packages/dsh/tests/tsconfig.json --noUnusedLocals --noUnusedParameters` (and the package tsconfig for `scripts/`): dead imports such as `DatabaseSync`, `writeFile`, `createUserMessage`, `createElement` and `renderToStaticMarkup`; never-read destructured values and local constants such as `PKG_DIR` and `shipped`; the zero-call helpers `seedExecutionAuthority`, `sealStoreForReaders`, `corruptStore`, `lastMessage`, `captureStatusAdvisories`, `settledSeat` and `FakeSessionController`; and one unused `dirname` import in `scripts/build-client-bundle.ts`. Pure deletion: no test expectation, assertion or runtime behaviour changes; underscore-prefixed type probes and callback parameters that must keep their slots stay.

- Version alignment with harness **6.0.0-alpha.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.1**.

## [6.0.0-alpha.0] - 2026-12-13

### Breaking

- **Confirmed prototype revision at plan admission:** a `visual-e2e` or `unit-lint` plan, and any plan whose criteria judge `screenshot/video`, declares `prototype_revision` and `prototype_confirmation: owner-confirmed`, and each visual criterion names that revision while a nonvisual criterion keeps `N/A`; a plan that declares `prototype_revision` under any other mode, `N/A` included, owes the same confirmation. A missing declaration or confirmation, a criterion naming another revision, or a nonvisual criterion naming one refuses lock; prototype confirmation approves a design baseline only and authorizes no implementation or merge.
- **Dual-baseline evidence record:** a task report's `Scenario:` block now carries `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result` from exactly `match | mismatch | missing`, and `Artifact: missing` states both results as `missing`. Report lint refuses a block that names a revision other than the plan's declared `goal_contract_revision` or `prototype_revision` only when given the plan (`mstar lint <report> --type report --plan <plan-file> --profile mstar`), naming both values, and, for a `visual-e2e` plan only, refuses the block when the plan declares no `prototype_revision` or a `prototype_revision` the owner has not confirmed instead of skipping that comparison; a `unit-lint` or `N/A` plan's `--plan` check owes no `Scenario:` record at all, since such a plan may carry a prototype design baseline without ever capturing; without `--plan` it proves structure only. A block's labels are read case-insensitively (`scenario:`, `contract revision:`, …) and stored under the canonical spelling, so a differently cased duplicate is still one field, and an explicitly empty `--plan` is a usage refusal naming a non-empty plan path and `--type report` rather than a silent structural-only run. An HTML comment supplies no record and cannot complete, duplicate or open one, and its markers inside a fenced block are example text; a fenced block supplies no record and cannot hide a visible one; an indented sample is code only at the start of a paragraph block, while a paragraph continuation or list item is prose whose field-shaped lines are read.
- **Prototype revision as the acceptance baseline:** both ADR criterion 15 iteration references and the PM acceptance procedure now judge final visual and behavioral evidence against the confirmed prototype revision beside the Goal Contract. A result that matches one baseline but not the other is a finding for acceptance, a later prototype change resets only that comparison's results to `missing`, and a human rating never substitutes for a named result.
- The plan template and every shared plan renderer (engine, CLI, dsh, omp test support) carry the two prototype declarations: a visual or behavioral fixture emits them, another fixture emits them only on request, and the template's capture checklist records the five dual-baseline fields per scenario.

### Added

- **New Prototyper seat for experience exploration.** It tries alternative user journeys, builds throwaway prototypes and derives design-system and test inputs, and hands the result to implementation instead of writing production code. `mstar roles direct --request-kind prototype` selects it.
- **New read-only Verifier seat for goal judgment.** It independently challenges whether a prototype, an implementation and its evidence meet the user's original goal — goal fit, prototype fidelity and evidence adequacy — without taking over PM acceptance, QC, code review or test execution. Dispatch registers it with `edit`, `bash` and nested `task` denied, so a writable disguise is refused rather than admitted; `mstar roles direct --request-kind goal-verification` selects it, and OpenCode V2 projects the same denials through the documented resource-to-effect permission map.
- **Routing, capability declarations and host shells carry both seats.** PM routes experience exploration and design handoff separately from implementation and keeps acceptance authority; role capability packs, host agent shells (`agents/`, `agy/`, `codex/`), CLI adapters and the routing-eval corpus list both roles.
- **Object-first iteration and worktree entries.** `mstar iteration run` registers a new iteration from its reviewed compass (workflow id, branch anchors and Todo rows derived from the compass and its plan documents); on an existing iteration its bound coordinator records only the phase transition the registered gate proves and accepts, while an unbound caller is refused with the bind route (an exact registration retry still replays its committed receipt, and an omitted operation id while still in Prepare only reads it; a phase write needs the binding and its own operation id, and compass facts are authored atomically after scope, terminal, mode and plan-row proof but before the registration commit, and restored when that commit refuses); `iteration status`, `iteration next` and `iteration push-check` are read-only, leaf-reachable projections with no CAS token; `session run` keeps its verified-binding launch; and `worktree register` composes the delivery-worktree and operation-checkout registration seams in one mode-selected, coordinator-only action that never creates or deletes a worktree (`--reason` is required in both modes and recorded with the operation). Superseded ids stay published until the cutover, with no aliases or shims.
- CLI, MCP, `schema` and dsh publish the same six definitions; the coordinator seat rule and its dsh mirror refuse a leaf before any write for `iteration run`, `session run` and `worktree register`, while the three reads stay reachable.
- Updated `mstar-use-cli` task index and the MCP family purpose text.
- A deleted-compass retry replays only a genuinely absent compass entry: a target that exists but is not a readable file — a directory, an unexpected symlink or a dangling symlink — returns the usage error `iteration.run.compass-not-found` (exit 2).

### Changed

- **dsh 0.3.0-rc.1 upgrade**: moved the host plugin's whole peer train from `0.2.3-alpha.4` to `0.3.0-rc.1`, cordis from `~4.2.0-alpha.3` to `~4.2.0`, schemastery from `^3.20.0-alpha.3` to `^3.20.0`, and refreshed `bun.lock`; the root `dsh-client-ui-plugin-manager` override follows the train. Every `@deepseek-ai/dsh-*` peer the package declares exists at `0.3.0-rc.1` on npm. `@deepseek-ai/dsh-session-projection` now injects `sessionData`, so both hand-built test compositions mount the real `@deepseek-ai/dsh-session-data-persisted` provider ahead of it (a test-only devDependency); without that provider the projection row never activates and `ctx.tools` stays undefined. The exec-host rename, the projection checkpoint removals and the agent-preset semantic changes do not cross the surface this package consumes.
- **dsh-llm-fallbacks 0.9.0**: bumped the `packages/dsh` devDependency and the CLI's `dshLlmFallbacks` pin from `0.9.0-alpha.1`; its peers match the rc.1 train (cordis `^4.2.0`, `dsh-*` `^0.3.0-rc.1`, schemastery `^3.20.0`, react `^19.3.1`), and the consumed `FallbacksService`, `presetRoles` and seed-type surface is unchanged.
- **Keep host plugins and MCP on the same release.** Managed launchers request the matching CLI version instead of the registry default. `init` installs the published omp plugin instead of linking a checkout, and updates managed OpenCode entries without replacing custom launchers. `doctor --target omp` reports plugin version mismatches. For a newer plugin, `doctor` recommends its exact CLI release or the matching local build for an unpublished checkout.
- **Shared development preparation.** PMs now use `mstar-prepare` for both standalone plans and iterations. Before implementation, show the user a trial and check what would expose a wrong result. One plan can use a behavior example; iteration plans inherit the agreed prototype and revisit only affected decisions.

### Fixed

- **Native resume recovery is runnable.** The post-commit adoption refusals no longer advertise the removed `--expect` flag; the emitted `mstar workflow resume --recover` route is admitted by the successor contract.
- **Native retry after a replayed transition succeeds.** A resume whose committed lifecycle transition replays no longer reports `binding.receipt-unrecognizable`; the durable execution binding it already wrote is retained and no second transition or bind is requested.

### Removed

- Removed **eight zero-reader fixture helpers** from the dsh test surface: three reply/fixture builders in `packages/dsh/tests/gateway-stub.ts`, two snapshot fixtures in `packages/dsh/tests/harness.ts`, two local status helpers in `packages/dsh/tests/host-adapter.spec.ts`, and one message helper in `packages/dsh/tests/worktree-l2.spec.ts`, together with the two type imports that only they used. None of them is re-exported, they live outside every published or auto-loaded surface, and type-only imports are erased at compile time, so behaviour is unchanged.

- Version alignment with harness **6.0.0-alpha.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.0**.

## [5.6.0] - 2026-12-10

### Changed

- **dsh 0.2.3-alpha.4 upgrade**: moved the host plugin's peer train from `0.2.2-rc.5` to `0.2.3-alpha.4` (cordis `~4.2.0-alpha.3`, schemastery `^3.20.0-alpha.3`); renamed the mounted executor row to `@deepseek-ai/dsh-tool-registry-native` (`setRoot`), mounted `@deepseek-ai/dsh-session-projection` ahead of `system-prompt` (now `inject = ['sessionProjections']`), and adapted the real-composition harness to the type-only session split (`readonlyView` fakes) and the alpha.4 client `/client` bundle chunks.
- **dsh-llm-fallbacks 0.9.0-alpha.1**: bumped the devDependency and the CLI's `dshLlmFallbacks` pin from `0.8.11`; its peers match the alpha.4 train (cordis `^4.2.0-alpha.3`, `@deepseek-ai/dsh-*` `^0.2.3-alpha.4`, schemastery `^3.20.0-alpha.3`, react `^19.3.1`), and `resolveRootContext` no longer reads a bare `ctx.root`, so the fallbacks composition no longer fails `cannot get property "root" without inject`.
- **Adopted the host's native Linear connector**: dropped the mstar-owned `linear-mcp` row and the `MSTAR_LINEAR_TOKEN` operator path from the profile bundle and the issue-mirror guidance. The mirror now runs through `@deepseek-ai/dsh-linear` (install/enable it, then Connect Linear on the Plugins page), loads tools through `mcp__linear__load_tools` when the connector is on-demand, and refuses by name with that recovery when the connector is absent or disabled.

- Version alignment with harness **5.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.6.0**.

## [5.5.0] - 2026-12-08

### Changed

- **The sidebar panel now renders the four dashboard destinations.** Overview, Issues, Projects and Runtime read the engine's dashboard views directly through the plugin's own transport, with Workflows and Iterations as the two browsers nested under Runtime instead of primary entries — the same shape the CLI host shows (`packages/cli/web/route.ts`).
- **A collaboration observation answers each destination once.** An incomplete observation downgrades Overview's collaboration members and Focus's project panels together, refuses the lists whose rows require collaboration (Issues, its issue detail, the iteration detail, the assign picker) with the authority's own named cause, and discloses the Workflows catalog gap above the rows and the record it opens, so an optional join column never reads as "nothing to link".
- **The Runtime sub-nav stays on screen while a record is open**, so switching to the other browser or back to the graph no longer requires pressing Back.
- **The session digest gates Focus alone.** A missing, failed or unbound digest no longer takes Overview, Issues, Projects or Runtime down with it: they read the store themselves.
- **Partitioned `@mstar-harness/engine` into five domain layers and an application layer** (`packages/engine/src/domains/{workflow,issue,collaboration,review-qc,lint}/` and `packages/engine/src/application/`), keeping top-level `packages/engine/src/` barrel compatibility shims.
- **Published 8 subpath exports and split `dist` build** (`./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application`, `./application/issue`) in `packages/engine/package.json` via `Bun.build({ splitting: true })` with an `import.meta.url`-free initialization probe across all built entrypoints (`packages/engine/scripts/build.ts`) and runtime domain-isolation verification (`packages/engine/test/domain-isolation.test.ts`).
- **Migrated non-reserved workspace consumers to engine domain subpaths** across `packages/{dsh,judgment,omp,opencode,opencode-v2,ui}`, `hooks/`, and `scripts/`, and rebuilt bundled hook artifacts (`hooks/mstar-write-gate.mjs`, `hooks/session-context.mjs`).
- **Raised the `@mstar-harness/dsh` engine peer range to `^5.4.2`** (`packages/dsh/package.json`), the first release line that can carry the domain subpath exports the plugin now imports.
- **Tightened `lint:engine-deps`** (`scripts/lint-engine-deps.ts` and `scripts/lint-engine-deps.test.ts`) to forbid cross-domain imports, domain-to-application/legacy imports, application-to-legacy imports, root-barrel imports from non-reserved consumers, and unresolved internal engine imports.

- Version alignment with harness **5.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.5.0**.

## [5.4.1] - 2026-12-06

### Changed

- Replaced the 23 static per-host files under `skills/mstar-host/` with a 3-file capability-first adapter (`SKILL.md`, `references/host-quirks.md`, `references/plan-mode-bridge.md`, ~90% smaller) that relies on live tool-schema introspection plus a compact non-inferable quirks catalog.
- Migrated all external `mstar-host/references/*` pointers across `skills/`, `rules/mstar-cursor-plan-mode.mdc`, `codex/agents/*.toml`, and `docs/`, and added `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md`.
- Removed instructions to invoke host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer todos) across Morning Star skills and rules; progress is tracked in Morning Star's own `store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md` (`update_steps` and `TodoWrite` remain passive `detectHost` signals only).

- Version alignment with harness **5.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.4.1**.

## [5.4.0] - 2026-12-06

- Version alignment with harness **5.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.4.0**.

## [5.3.1] - 2026-12-05

### Removed

- Removed the **unused bindings left after the v5.3.0 refactors**: seven import specifiers in the UI overview view-model (`IterationDTO`, `IterationGateStep`, `gateStepPosition`, `gateSteps`, `GateStepId`, `GateStepPosition`, `iterationGateStep`) and the unused `n` parameter of the zh `plansLabel`, the dead `resolvedGeneration` local in the commands `local` family with the unused `call` / `field` parameters of `rowNext` and `redact`, `selectionErrorState`'s unused `harnessDir` parameter in the dsh catalog, and the dead `corpusGroups` / `started` locals in the judgment evaluator. Call sites updated; no behaviour changes.

- Version alignment with harness **5.3.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.3.1**.

## [5.3.0] - 2026-12-05

### Removed

- Removed the **dead code left by the panel split**: `MstarEngineStatusGateway.resolveSessionCwd` (a private copy of the resolver `panel-snapshot-endpoint.ts` still owns, plus its `SessionControllerView` view and two import specifiers), the never-read `assignableAnswer` local in `panel-shell.tsx`, and the unused `exec` parameter of `leaseGateViolations` (its one caller in `gates/adapter.ts` stopped passing it). No behaviour changes.
- Removed the **unused imports** in the `dsh` client panel and gates (`destinations.tsx`, `PanelView.tsx`, `gates/catalog.ts`, `gates/status.ts`, `index.ts`), in `omp`'s model-handoff readiness, and in `judgment`'s evaluator scripts/runtime; the compiler reports no unused import in these files any more.

- Version alignment with harness **5.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.3.0**.

## [5.2.1] - 2026-12-04

### Breaking

- **Execution state is active-only.** A fresh execution store creates only the active working set — workflows, plans, sessions, leases, current inputs, in-flight operation receipts, projections, host state and the discard ledger. Its single migration row is `execution-base-active-only`; a store recorded as the retired `execution-base` generation refuses `store.schema-unsupported` and is not read or upgraded. Because `store init` is create-only, recovery preserves any collaboration rows through a compatible cutover, confirms the file owns none, then moves or removes the retired file and runs a fresh `mstar store init` (or continues from a fresh clone).
- **Execution recovery is gone.** `store execution export|restore-preview|restore`, the execution half of `store upgrade`, `store backup --pre-cutover` and file-era execution import no longer exist. `store upgrade --operator <name>` advances an admitted older collaboration lane or establishes it when absent, `store backup --out` publishes only the verified collaboration image, and `store init --discard-legacy` retires execution-era inputs through the `legacy_input_retirement` ledger.
- **Four authority lanes, stated explicitly.** Git owns tracked documents; the collaboration lane owns issues, milestones and project identity under `local`/`mirror`; the bound provider owns them under `remote`, where the lane is a verified observation cache and outbox; the execution store holds only the disposable active working set.

- Version alignment with harness **5.2.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.2.1**.

## [5.2.0] - 2026-12-04

### Breaking

- **The document catalog is gone**: `mstar catalog` is an unknown command, and `catalog_entities`, `catalog_links`, `catalog_operations`, `catalog_execution_bindings`, `store_meta.catalog_revision`, catalog pins and catalog relations no longer exist in a fresh execution or collaboration store. No compatibility alias, fallback or legacy reader remains.
- **Documents are discovered from Git**: `listDocuments` / `getDocument` read the resolved knowledge, specs, ADR, plan and iteration roots and derive path, title, document kind and content hash from the working tree, so adding, editing, moving or deleting a document changes discovery with no registration step. README tables are navigation, never a registry.
- **Plan inputs freeze Git facts**: a prepared plan or registration stores a `GitInputPin` (commit, repository-relative path and blob SHA-256) in `execution_inputs.input_pin_json`; catalog revision, binding and relation hashes are removed, and verification reports `changed` or `commit-unavailable` rather than silently accepting drift.
- **Execution state is disposable**: a fresh execution store starts at the single version-1 base schema. Older execution stores are refused as unsupported and are not upgraded; the catalog relocation, shared catalog archive, deferred catalog delta and catalog journal recovery paths are deleted. Issues, milestones and projects remain in the collaboration authority.
- **Consumers read authority directly**: dashboard, dsh, UI, hooks, remote snapshots and command recovery text no longer carry catalog DTOs, badges, revision counters or registration rules; `catalogRevision` leaves read envelopes and remote observations.

- Version alignment with harness **5.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.2.0**.

## [5.1.0] - 2026-12-02

### Removed

- Removed the finished dsh entry-split inventory. It was a completed move plan outside the published package file list, and its sections still described a module graph the package no longer has. The coordinator-seat derivation comment no longer schedules a later merge into the commands package; the duplicate derivation stays, and `packages/dsh/tests/leaf-seat.spec.ts` keeps the two consumers on one rule.
- **dsh plugin**: removed the unused `steeringCompass` helper from `gates/steering.ts`. `isRootLikeAgent` and `rootAgentOf` stay.

- Version alignment with harness **5.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.1.0**.

## [5.0.1] - 2026-11-30

### Removed

- **Uncalled dispatch helpers.** Removed `assignmentHeaderValue` (every dispatch gate reads parsed entries through `assignmentEntriesValue`) and the unused `AgentsView` interface in the engine status endpoint.

- Version alignment with harness **5.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.0.1**.

## [5.0.0] - 2026-11-28

### Breaking

- **The dashboard screens the effort field before any write.** The effort input keeps the raw text (a plain numeric-mode input, not a sanitising `type="number"` field); an empty field sends `effortSessions: null` where the count changes at all, a whole number inside the safely representable range is sent as that number (the engine still owns the range, so `0` is refused by the engine, not the UI), and anything else — non-integer text, or a number too large to represent exactly — is refused at the screen instead of being coerced into a cleared estimate. An estimated milestone renders `<n> sessions`; an unestimated one renders a word, matching the prototype.
- **Project milestones carry a count of standard sessions instead of a calendar date.** `project_milestones.target` is replaced by `effort_sessions` (null = unestimated, or an integer of at least 1); `milestone add|update` take `--effort-sessions <n>` and `--clear-effort-sessions` in place of the date flags, the roadmap export and the dashboard show `<n> sessions` or "unestimated", and the milestone timeline orders by `ordinal`. An existing target becomes **unestimated** on `store upgrade` — it is not converted, and a `local`/`mirror` lane advances through `store upgrade` while `remote bind` replaces a pre-current remote cache (refused as `remote.effect-pending` while it holds an unsettled outbox intent). An observe document that still carries `target` — the milestone rows ride the observe submission; bind's document is the check batch — is refused with `remote.input-invalid`.

### Changed

- Raised the `@deepseek-ai/dsh-*` peer cohort and the architectural dev pins (`dsh-client-ui-*`, `dsh-scope`, `dsh-session-format-v3-to-v4`, `dsh-tool-executor-native`, `dsh-util-code-language`) to `0.2.2-rc.5`; the rc.3 → rc.5 audit finds no removed export, no package-set change and no session-format change, so the plugin consumes the same surfaces.
- Bridged the role declaration to `dsh-llm-fallbacks`: its reader resolves a role only from the body-label `**Execute as**: <id>` header and stops at the first `---`, so a front-matter `execute_as` Assignment left its fallback chain, persona and notice row unbound. With the fallbacks capability mounted, the role channel now prepends that one header line ahead of the opening fence at dispatch time; the document, the role channel and the dispatch gate keep reading front matter.
- Moved the `dsh-llm-fallbacks` pin to `0.8.11` in both places at once (`packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks`), whose peers are the same `^0.2.2-rc.5` cohort.

### Fixed

- **A journal lane this checkout does not hold no longer refuses workflow selection, and a pending registration now vetoes the workflow/ralph dispatch instead of degrading to an unreadable read.** A bound remote checkout whose private cache is absent, or a scope with no collaboration store yet, carries no `catalog_operations` row, so it gets the same pre-activation pass-through `store.not-active` already had instead of `collaboration.not-initialized`. A registered workflow with a genuinely pending registration still refuses `catalog.registration-pending`, the verdict now runs on the source read the host actually uses (`readExecutionWorkflowSource`), and that read carries the verdict as its own field: the fan-out gate denies the call under `warn`, `ask` and `hard` alike rather than reporting "cannot read the store" and allowing it, so `ralph` cannot start work beside a lifecycle whose catalog registration never committed. Genuinely unreadable sources keep their documented fail-open.
- **Terminal source refusals**: a refused `Assignment file:` pointer now vetoes the dispatch and the native subagent start in every enforcement mode (listener, host hook and start seam) instead of degrading to an advisory or a role exemption.
- **One resolution per start**: an admitted pointer's resolved document is handed from `tools/pre-execute` to `startActivation`, so the child runs the version the gate decided on.
- **Shape scope**: a prompt is Assignment-shaped only from its front matter or the engine's single retired-format recognition — a `## Assignment` heading or `execute_as:` line quoted in prose no longer shapes it (and no longer writes a ledger row). A resolved file carrier is validated as an Assignment.
- **Parallel tracks** read the schema-owned `working_branch` / `worktree_path` lists and their parsed fields; the unsupported `dispatch_mode` marker is gone.
- **Milestone create draft no longer leaks across projects.** The panel's create form keyed its draft under the bare string `create`, so text typed in one project's create form re-seeded every other project's form when the operator switched projects. Drafts are now keyed by the identity the form was opened over — the project, plus the create slot or milestone id — so each project's form keeps exactly its own typed text across a read refresh or a revision conflict.
- **The milestone write channel recovers from a stale store revision.** A write refused with the engine's revision-conflict class now refreshes the roadmap read (an input-validation refusal still never does), so the retry carries the freshly observed revision instead of being refused forever. In-progress drafts moved out of the read's subtree into a host-owned store keyed per target ('create' / the milestone id): a refresh re-mounts the form over the typed values, and an accepted write clears exactly its target's entry.

- Version alignment with harness **5.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.0.0**.

## [4.9.0] - 2026-11-25

### Breaking

- **An iteration's terminal close proves its delivery chain.** `verifyDeliveryEvidence` now dispatches by route: a development plan keeps its merge proof, a report-only plan keeps its registered completion policy, and an iteration proves that its `branch.integration` tip is an ancestor of the resolved `branch.target`, refusing with `PHASE6_DELIVERY_MERGE_UNPROVEN` otherwise. The proof reads the workflow's recorded integration checkout first and falls back to plan-row worktrees, so routine post-Done cleanup of the plan checkouts no longer refuses a close whose chain did land; the standalone plan route still reads only plan-row worktrees.
- **The phase gate returns two transitions.** `evaluatePhaseGate` no longer reports a PR stage after close: it returns `phase-2-execute` while a registered plan is not Done and `phase-3-close` once every plan is Done, and `ok` reports whether the gate has anything left to check (`ok: false` under `phase-3-close` is close work pending; `ok` is also `true` under `phase-2-execute`, when the close gate does not run, so a caller still needs the transition name to know which window it is in). The third, PR-stage member is removed from `PhaseTransition` and from dsh's `IterationGateView.transition`; every consumer switching on that value reads `transition` for the window and `ok` for the gate's pass inside it, and the retired name it carried now fails the drift guard in a code span as it does in prose.
- **Worktree cleanup knows layer refs and refuses an open PR base.** The engine-defined `iteration-stack/<workflow-id>/sNN` namespace attributes to its owning workflow, carries no `planId`, and evaluates merged evidence against `branch.target`; every other ref is still attributed only from recorded rows. While a layer ref is a cleanup candidate, one `gh pr list --repo <origin host/owner/name> --state open` probe lists every open PR against the repository `git remote get-url origin` resolves to — the origin's host included, so a GitHub Enterprise origin never probes github.com — and any branch candidate that is another open PR's base refuses with `cleanup.refuse.open-pr-base`; a probe that cannot run, parse, resolve or complete under its own cap fails closed on the same refusal scoped to the probed layer refs, while a run with no layer-ref candidate spawns no probe.
- **Two recovery paths replace two impossible ones.** A genuinely unprovable iteration close is now recorded honestly with `mstar workflow lifecycle --status stopped --reason <why>` instead of being stranded behind a state it cannot reach, and the refusal text names it; a landed layer ref becomes cleanable evidence against `branch.target` instead of a foreign ref, with the open-PR-base refusal naming the one condition — the PR using that ref as base — that the operator must resolve before the ref is removed.

- Version alignment with harness **4.9.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.9.0**.

## [4.8.5] - 2026-11-23

### Removed

- **Uncalled cache test hook.** Removed the `_terminalStatusCacheHas` test hook, which no test or production code calls.
- **Uncalled panel guards.** Removed the uncalled `bool` and `count` panel payload guards; only `str` and `record` have callers.

- Version alignment with harness **4.8.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.5**.

## [4.8.4] - 2026-11-22

- Version alignment with harness **4.8.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.4**.

## [4.8.3] - 2026-11-22

- Version alignment with harness **4.8.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.3**.

## [4.8.2] - 2026-11-21

- Version alignment with harness **4.8.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.2**.

## [4.8.1] - 2026-11-20

- Version alignment with harness **4.8.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.1**.

## [4.8.0] - 2026-11-20

### Changed

- The bundled `linear-mcp` component row now authenticates with a static bearer resolved by dsh's own credential store: `expandTemplates: true` plus `Authorization: Bearer ${credential:MSTAR_LINEAR_TOKEN}`, staying `disabled: true` by default (enable after storing the token).
- Removed the mstar Linear settings card and the `mstarLinearAuth` OAuth service: no mstar-side Linear authorization surface remains in the dsh plugin.
- **Fixed harness root:** `{HARNESS_DIR}` is now `<git main worktree root>/.mstar`, derived from Git only. `harness_dir` in `.mstarc`, `MSTAR_HARNESS_DIR`, and the legacy `.agents/` / `.plans/` / `plans/` candidates are retired as selectors, not as errors: the declared key and the environment variable are parsed or read and then ignored, a checkout without `.mstar` simply resolves no harness (`mstar harness scaffold`, then `mstar store upgrade` for an existing store, is how one comes into existence), and a CLI launch outside Git names the root with `--harness`.
- **MCP carries no connection root:** `mstar mcp --harness` and the environment no longer pin a repository. Every call that touches process state passes `harness` naming the fixed `<main worktree>/.mstar`; the server refuses a missing selector, a relative path, or a linked worktree's `.mstar`.
- **Scaffold** no longer writes `harness_dir`; a `.mstarc` it creates carries only the corpus and sub-directory keys that differ from the defaults.
- **PM root resolution:** the project-manager prompt resolves `controlHarnessDir` before reading or writing process state, so a session started in a linked worktree no longer looks for `store.db` under its own checkout.
- Decision record: `docs/adr/proposed/architecture/2026-11-20-fixed-harness-root.md`.

- Version alignment with harness **4.8.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.0**.

## [4.7.3] - 2026-11-18

### Changed

- Version alignment with harness **4.7.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.3**.

## [4.7.2] - 2026-11-17

### Changed

- Version alignment with harness **4.7.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.2**.

## [4.7.1] - 2026-11-16

### Changed

- **The dispatch gate is split into cohesive modules (no behaviour change).** `packages/dsh/src/gates/dispatch.ts` drops from 1228 lines to 107 by moving each concern into its own module — `dispatch-assignment.ts` (197), `dispatch-core.ts` (137), `dispatch-lease.ts` (114), `dispatch-listener.ts` (218), `dispatch-workflow-branch.ts` (258), `dispatch-workflow.ts` (78), `dispatch-worktree.ts` (217) — the largest being `dispatch-workflow-branch.ts` at 258 lines. What stays in `dispatch.ts` is the shared terminology (`DISPATCH_LOGGER`, `DEFAULT_DISPATCH_TOOLS`, `DEFAULT_WORKFLOW_TOOLS`, `TEAM_DISPATCH_TOOLS`, `isTeamDispatchTool`, `DispatchGateAdvisory`), which imports no dispatch sibling so `scripts/dsh-contract-lint.ts` can keep resolving the carrier map by that path.
- Imports follow the new direction: `adapter` → `status`, `dispatch`, `dispatch-assignment`, `dispatch-core`, `dispatch-lease`, `_shared`; `dispatch-core` → `dispatch-worktree` → `dispatch-assignment`; `dispatch-lease` → `dispatch-assignment`; `dispatch-workflow-branch` → `dispatch-workflow`, `dispatch`; `dispatch-listener` → `dispatch-assignment`, `dispatch-workflow-branch`, `dispatch`. `dispatch-*` imports of `adapter` / `agent-flow` stay type-only, so the runtime graph remains acyclic, and the `tools/pre-execute` entry now resolves `preExecuteListener` from `dispatch-listener`. `packages/dsh/docs/entry-split-inventory.md` §11 and its dependency graph record the split.
- **The quiesced-WAL store probe has one home (no user-visible behaviour).** `packages/engine` test support gains `store-file-probe.ts` (`store-test-runtime.ts` keeps the lazy driver constructor); the store and recovery suites share it instead of each carrying a private copy of the quiesced-shape gate and the raw read-with-retry.
- **A scenario version probe that cannot spawn names the interpreter instead of throwing.** The store suite's failure banner reports `version probe failed (<spawn error code>)` with the binary path, so a missing interpreter surfaces as the scenario failure rather than a `TypeError` on a null stdout.
- **The zero-match push residue cause names both exits.** When no remote issue carries the correlation marker, the engine cause now offers `--release <localId>` and `--adopt <localId>=<issueUrl|externalId>`; which exit applies stays the operator's call, and `issue-sync` covers the message.
- **The boot diagnostic stays silent under an explicit soft.** `packages/dsh` dispatch-gate tests pin the precedence Config > `.mstarc` > compass: the same active-iteration `enforcement: hard` arm that fires the unset-`dispatchTools` diagnostic without an override leaves it silent under `enforcement: 'soft'`.
- **Replay assertions compare the replayed receipt, not just its exit code.** Operation-id replay cases in `packages/cli` and `packages/commands` deep-compare the served receipt against the commit it replays through the shared `receiptStable` helper, which excludes only the `replayed` marker — `recovery` is compared, so a sidecar change that keeps exit 0 now fails.
- **The `--session-ref` claim is scoped to execution-bound verbs.** The host-neutral MCP authority note says the "supplied ⇒ checked, omitted ⇒ derived" constraint holds for the execution-bound verbs `workflow` / `plan` / `session` / `iteration`, rather than "the mutation verbs" as a class.
- **The audit fan-out security seat carries must-check / not-evidence lists.** The `mstar-audit-fanout` seat template gains a per-category gate whose security entry lists the entry points and boundary facts the seat must sweep and the observations that are leads rather than findings; `skills/mstar-audit/references/codebase-audit.md` points at that same gate table so the prose dispatch path cannot drift, and the behaviour suite requires both markers in the security seat prompt and in no other.

- Version alignment with harness **4.7.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.1**.

## [4.7.0] - 2026-11-15

### Changed

- **ACTIVE-only engine status**: the dsh pre-step listener appends the `<mstar_engine_status>` catalog row **only when the rendered selection is an ACTIVE workflow**: no workflow or an unresolvable selection (`no-active`, `unbound-multi-active`, `status.missing`, `store.not-initialized`, terminal history) injects no model row, while the persisted `dsh_status_emissions` panel snapshot still carries the verdict.
- **System prompt follows the same predicate**: without an ACTIVE workflow context the `mstar:engine-status` context is empty (**version line included**) and the `mstar:harness-rules` section carries only the Agent Teams delegation contract (nothing when that layer is unmounted) — so a workspace with no mstar business context gets no mstar state or harness-rules injection (the delegation contract stays: it governs dispatch, not a workflow).
- **`dsh-llm-fallbacks` pin raised to `0.8.8`, the first release on the `^0.2.2-rc.3` peer corridor.** Both hand-written literals move together as the recorded dependency-boundary rule requires: `@mstar-harness/dsh` devDependency `0.8.6` → `0.8.8` and the CLI install-spec constant `mstar.dshLlmFallbacks` `0.8.2` → `0.8.8` (that literal had drifted a minor behind the package pin). Nothing upgrades an installed host: `doctor --target dsh` reports the older fallbacks row `drifted` until `init --target dsh` re-adds the pinned spec.
- **Audited, not assumed.** `dist/index.d.ts` and `dist/seeds.d.ts` are byte-identical between `0.8.6` and `0.8.8`, so the consumed `FallbacksService` surface and the seed/effective-role types are unchanged and the local structural mirror needs no edit. The cross-version differences are the peer corridor itself (`^0.2.2-rc.1` → `^0.2.2-rc.3`), implementation-side error wrapping, and `dist/subagents-seam.d.ts`, which now reads the flattened `SubagentActivationSpec` (rc.3 extends the start request instead of nesting it). That seam is internal to the plugin: `packages/dsh/src` imports nothing from the package, so no mstar code path changes.
- Workspace verification: the seven `fallbacks-*` / `peer-deps` suites 60 pass with zero skips, and both type gates (`typecheck:src`, `typecheck:tests`) exit clean.
- **The dsh plugin and host skills now gate and describe the rc.3 Agent Teams surface.** `@mstar-harness/dsh` records the three Team carriers (`team_task_create` / `team_task_update` `description`, `send_message.message`) as non-terminal, so a board write or an inbox acceptance no longer fabricates a delegation outcome; a durable teammate is created by the ordinary `subagent` / `subagent_fork` dispatch (`{ kind: 'activation', name }`, settled only from the child's `subagent/end`), and member identity resolves through the subagent catalog (`namesOf` / `resolveName` / `listDescendants`).
- **Removed with no compatibility shim:** `spawn_teammate`, the Team roster read, the roster-era member-name grammar, the `provisioning` / `failed` live member states, the `{ sent: true }` send result and the `noProgress` wait result. The injected prompt contract, the dispatch and ledger gates, the dsh READMEs and the delegation-channel knowledge note follow; a contract-lint leg refuses the removed carrier name if it reappears in the carrier map or `dsh-agent-teams.md`.
- **Host-detect vocabulary no longer accepts the retired tool.** `ToolSignal` and `mstar host detect --signals` accept only rc.3's dsh channels (`subagent`, `team_task_create`); the removed carrier is now an unknown token with the ordinary usage refusal.
- **Team delegation contract**: the injected Agent Teams contract now names the real channels — writable work defaults to one durable teammate per writable track (`subagent` / `subagent_fork`, legacy `spawn_teammate`) reused via `send_message`; 1–2 read-only seats go to `subagent` only (a fork inherits the conversation), and a 1–2-seat dispatch on a Team-mode root joins the roster, so a read-only seat is not a free one; fan-out of 3+ goes to `workflow`, whose children never join the roster; and a profile that disables the direct `subagent` rows carries read-only work of any size through `workflow`, whose script is chosen by the work.

- Version alignment with harness **4.7.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.0**.

## [4.6.2] - 2026-11-15

### Changed

- **The plugin-level below-floor runtime refusal is covered again.** A test installs the engine stub before importing the plugin, proves no store read happens, and restores the real exports afterwards so the replacement cannot leak into later files of the same process.
- **The frontmatter parity test asserts a parsed value.** The real-asset half compares a loaded `description` against an independent parse of the same file, for one agent and one command, instead of checking that keys exist.
- **The engine-status first render is a stated contract.** A workspace key that is not yet memoized answers with the version-only summary while the store-backed read warms in the background; a spec pins that first render and the second one after the refresh.
- Raised the `@deepseek-ai/dsh-*` corridor from `^0.2.2-rc.1` to `^0.2.2-rc.3` (63 `peerDependencies` entries plus six dev-only helper packages; the `@deepseek-ai/cordis ~4.1.0` peer still holds).
- Adapted the native role-preset channel to the flattened activation spec: since `0.2.2-rc.3` `SubagentActivationSpec` extends the start request instead of nesting it, so the channel merges `agentPreset` into the spec itself and forwards it by identity; the compile-time surface gate in `role-persona.spec.ts` now holds again.
- Migrated the activation-spec fixtures (`role-persona`, `role-gate`, `fork-gate`, `hmr-safety`, `persona-seam-probe`, `install-doctor-e2e`) and the fake `subagents` service to the same shape.
- The install-surface doctor e2e arms its preset-selection assertion only against an installed artifact built for this source tree's dsh corridor, so a published plugin one corridor behind no longer fails the source-level contract.
- Followed the upstream Team package renames (`dsh-agent-team` / `dsh-tool-agent-team`, the removed `dsh-experimental-agent-team-profile` overlay) in the host reference docs, and recorded that `interrupt_agent` ships OFF in every factory profile since `0.2.2-rc.3` (`tool-subagent-control.interrupt: false`).
- **`milestone assign` authorizes like every other direct issue write.** The only route that sets or changes an issue's milestone membership now takes `--actor project-manager` plus the `--expect-issue` / `--expect-store` revision CAS inside its write transaction, instead of resolving an acquired workflow coordinator session — so a milestone can be assigned or cleared with no workflow bound. `issue move` still writes the column, but only to clear it: a project move drops the membership and the move receipt reports the dropped id as `clearedMilestoneId`. A non-`project-manager` actor is still refused `issue.scope-refused`, and stale revisions still refuse with their existing codes.
- **The session selector is gone on both routes.** `milestone.assign` publishes no `sessionId` context option, no `--session-id` and no `--session-ref` on the CLI or over MCP; the issue write boundary drops `MutationContext.sessionRef` together with the scoped-session resolver and the ACTIVE binding re-check they fed. `--actor`, `--expect-issue`, `--expect-store`, `--operation` and the idempotent replay are unchanged.
- **The dsh panel assign channel no longer needs a coordinator binding.** It passes only the resolved harness root, so a workspace with no active workflow writes instead of being refused; an unresolvable target is answered as the adapter's own `store.not-active`, like every other panel write.

- Version alignment with harness **4.6.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.2**.

## [4.6.1] - 2026-11-14

### Changed

- Version alignment with harness **4.6.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.1**.

## [4.6.0] - 2026-11-13

### Changed

- Version alignment with harness **4.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.0**.

## [4.5.3] - 2026-11-13

### Changed

- Resolved Enforcement through one helper: the dsh boot diagnostic now honours an explicit
  `enforcement: soft`, so it no longer announces "hard is active" while the gates run warn-only, and
  the status gate and dispatch gate call the shared resolver instead of keeping their own copies.
- Derived the compound `problem_type` aggregate from the two track tuples, so adding a value is one
  edit and can no longer desynchronise aggregate validation from the track-specific required fields.
- Removed dsh surface with no consumer: the private `currentSelection` method, the
  `engine-status-endpoint` constant re-exports, and the duplicate endpoint-constant exports on the panel
  client. The wire module remains the single import path.
- **The engine-status catalog derives its panel projection once per cache build.** The pre-step gate called `panelDigestOf` on every step, re-serializing the whole catalog payload even when the payload came from an unchanged cache entry. The projection now lives on the cache entry (`CatalogCacheEntry.projection`), is computed where the entry is built, and is returned alongside the payload by `readCatalogPayload`, so the gate reads it instead of recomputing it. `panelDigestOf` stays exported and unchanged — it is still the definition of the projection. Change detection is untouched: the model row still compares rendered text, the panel still compares the full projection.
- **The dispatch L1 gate reads branch ownership instead of the whole execution graph.** `worktreeL1Violations` called `readExecutionState` and then mapped every workflow's full state and plan payload down to the four facts `collectActiveLifecycleBranches` reads. `readActiveLifecycleBranchDocs` (engine) is that projection in one pass: the same registry membership, workflow headers and plan rows with the same refusals, but only `id`, `branch` and each row's `id`/`metadata`, so the cost follows the ownership question instead of the tokens, sessions, merge leases, frozen inputs and receipts nobody at that call reads. Every active lifecycle is still collected — dropping siblings would hide a cross-lifecycle `worktree.main.residency-switched` collision, which `tests/worktree-l2.spec.ts` now covers with a sibling-owned branch.
- **The accepted nested React 18 from the `dsh-llm-fallbacks` dev dependency is stated, not worked around.** The package pins an external `react ^18` peer, so this React 19 workspace carries a nested React 18 tree for that dev-only plugin. It cannot reach shipped behavior — the package's `./client` surface is not mounted into the dashboard React tree and `src` never imports the package (only the test suite does) — so runtime is unaffected and no lockfile churn, alias or override is added. The decision and its reasoning live in `docs/adr/implemented/architecture/2026-11-12-fallbacks-dependency-boundaries.md`; the `packages/dsh` README pair cites it instead of restating the rationale.
- **A failed harness-prompt registration no longer leaks what already landed.** When `registerHarnessPrompt`'s `mstar:engine-status` context registration threw after the `mstar:harness-rules` section had registered, the contained failure path only logged: the section (and its captured resolver closure) stayed on the prompt layer with no disposer, because the fiber effect that owns both disposers is installed only on the success path. Both collected disposers are now run from the failure path through the same individually guarded, never-throws helper the success disposer uses, so a half-registered prompt layer unwinds to nothing. `onRegistered` still fires only after both entries land.
- **The engine-status plans segment comes from one assembler on both model-facing surfaces.** The compact `agent/pre-step` row and the always-on `mstar:engine-status` digest each built the `plans: …` text themselves, so an empty registry read `plans: none registered` in the row but `plans: none` in the digest. Both now call `plansSegment` in `catalog.ts`: an empty registry is `none registered`, an all-Done workflow is `all done`, and only the row cap stays per-surface. `tests/system-prompt.spec.ts` pins the digest's LENGTH ceiling with a 40-row registry, so an unbounded registry fails a test before it can grow the injected prompt.
- **The `native-commands.ts` identity comment now states the shipped route.** The header claimed the shared MCP connection carries no identity; it carries a per-call `sessionId`, published because the bundle launches `mstar mcp --trust-caller-session-id`, and that value is a bearer identity the engine resolves to the caller's own coordinator binding. Without the flag the selector stays unpublished and a supplied one is refused. The native surface stays the host-proven route and the only one reaching plugin-local state; the registration list is unchanged.
- **A milestone write refused in the gateway envelope keeps only the transport's own code.** `milestoneWrite` now passes through the `gateway/*` family the transport emits (`gateway/internal` for a thrown handler, `gateway/cancelled` for an aborted carrier) and maps every other envelope code to `transport-error`, so the retry channel keeps the operation id instead of settling on a code it does not own. Engine refusals (`milestone.invalid-input`, `store.revision-conflict`, `milestone.not-empty`) are unaffected: they arrive as the method's value and are decoded there, messages included.
- **The branch-ownership projection refuses a plan row that carries a second authority.** `readActiveLifecycleBranchDocs` applies the same plan-level `state_json` guard `readWorkflowView` already applies: a row state carrying `coordination` or `execution_lease` is `store.corrupt` ("owned by `coordination_json`, not by the row state") instead of being read as the row.

- Version alignment with harness **4.5.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.3**.

## [4.5.2] - 2026-11-11

### Changed

- **The dsh plugin gains its own plugin-detail page.** `locale/en.json` and `locale/zh.json` add `meta.detail` (`docs/DETAIL.md` / `docs/DETAIL.zh.md`), and each document renders a new product illustration (`docs/preview.svg` / `docs/preview.zh.svg`): the delivery process inside a session (PM plan, executor on a feature branch, three independent QC seats, PM Acceptance to merge-ready) beside the Morning Star Workflow sidebar panel with open items, issue flow and iteration progress.
- The illustration names only what ships: the session-side delivery roles, the sidebar panel, and the engine that records plans, reviews and acceptance. `package.json` ships the two documents and the two images and exposes them under `./docs/*`.
- No README change belongs to this part of the change set.

- Version alignment with harness **4.5.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.2**.

## [4.5.1] - 2026-11-11

### Harness

- The three tracked corpora — `{KNOWLEDGE_DIR}`, `{SPECS_DIR}`, `{ADR_DIR}` — now default to `<repoRoot>/.agents/<kind>/`. `packages/engine/src/path.ts` drops the harness-first candidate and the `{HARNESS_DIR}/<kind>/` fallback: the chain is `.mstarc` → `.agents/<kind>` → kind-specific secondaries → a **legacy read-only** `{HARNESS_DIR}/<kind>/` tail, and an absent corpus creates `.agents/<kind>/` (skipped by `create: false`). A tracked corpus therefore survives a fully gitignored `.mstar/`.
- `<repoRoot>` is now an explicit anchor rather than an assumption: `resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir` accept `opts.repoRoot` (defaulting to the harness dir's parent), and the CLI, `scaffoldHarness` and the catalog pass the checkout they know — so a harness configured outside the repository creates the corpus in the checkout that can commit it, not beside itself.
- `.mstarc` stays the only authority: a declared `knowledge_dir` / `specs_dir` / `adr_dir` is returned as declared, ahead of every candidate. Repositories that declare keys, including this one on `docs/{knowledge,specs,adr}`, keep their layout.
- Writers must **resolve the symbol before writing** — read `.mstarc`, or run `mstar path resolve` — and never compose a default path. That rule is now stated in `mstar-conventions` (symbol-table preamble and resolution chains), `mstar-doc-corpus` § Layout defaults, `mstar-knowledge` § Storage, `mstar-artifacts` § Workflow and `docs/specs/architecture/document-corpus.md`; it is the root fix for issue #714, where two competing defaults let an agent write an unshareable document into the harness root.
- The prose moved but two code paths did not, so they now resolve instead of composing: the `compound` write-gate matches the `{KNOWLEDGE_DIR}` the resolver returns (a literal `{HARNESS_DIR}/knowledge` had silently stopped covering `.agents/knowledge/`), and `compoundRefreshScope` takes the already-resolved knowledge root from its caller. `scaffoldHarness` derives its bootstrap `.mstarc` corpus keys from the directories it creates, so a nested harness (`harness_dir=runtime/harness`) declares `../.agents/<kind>` instead of a second corpus beside itself, and an already-declared corpus key is seeded where it points rather than in a second `.agents/<kind>` tree.
- Recorded as `docs/adr/implemented/architecture/2026-11-11-corpus-default-location.md`.

- Version alignment with harness **4.5.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.1**.

## [4.5.0] - 2026-11-11

### Fixed

- **The dsh host build owns its source-input provenance.** `bun run --cwd packages/dsh build` now runs `scripts/build-host.ts`, which after a successful build records `.dist-inputs.json`: the outputs it wrote plus a content fingerprint of every reachable input, taken from the build's own metafile rather than a directory walk. The stamp is removed up front and the build throws on failure, so a failed build cannot leave a current stamp over a stale `dist`.
- **Freshness is answered by content, not mtimes.** `checkHostBuild()` answers `current` / `stale` / `missing` and names the offending input, pairing every non-current answer with the single recovery `bun run --cwd packages/dsh build`. The packed-entry smoke consumes that check, so the mtime walk and its `CI_MTIME_GUARD_SKIP_REASON` CI bypass are gone: a regenerated-but-identical input stays `current`, an edited reachable input reads `stale`. The recorded set is the bundle's real inputs, which is why a fresh checkout's mtimes and the `cli:build`-regenerated `packages/commands/src` module no longer produce false answers.
- **The gated composition cases can no longer pass the dsh job by not running.** `isCiEnvironment()` now accepts a nonempty `GITHUB_ACTIONS` as well as a nonempty `CI` (nonempty-string semantics unchanged, including the literal `"false"`), so a runner child that unsets `CI` still executes the ten `test.if(...)` real-composition cases instead of demoting them to skips.
- **A scoped JUnit check counts only the gated cases.** `Test dsh` emits `.junit-dsh.xml` and a following `check:composition-report` step requires, for the two gated spec files only, a present suite, zero skipped **gated** cases, and at least the pinned **gated** count (2 and 8, held beside the file list). A gated case is one whose reported title carries the recorded skip reason, so the ordinary cases those two files also contain cannot stand in for a deleted gated one: a missing report, no executed gated case (including a many-case file whose gated cases were all deleted), one skipped gated case, or one gated case short of the pinned count fails the job. More gated cases than pinned pass, so a parametrized case cannot wedge the gate. Skips of ordinary cases — including inside the gated spec files — and skips in other files stay permitted, and the test step's own exit status is untouched because the check is a separate step.
- **The issue store gains an honest terminal state for a removed subject: `obsolete`.** One authoritative tuple in `packages/engine/src/issue.ts` now defines the disposition vocabulary, and every server schema, filter, aggregate, history query and outbound mapping derives from it instead of repeating a list. An `obsolete` close requires a nonblank reason and at least one removal reference, refuses any `canonicalIssueId` (including `null`/`""`) before mutation, and refuses with `issue.invalid-disposition` plus the exact removal-evidence recovery. Migration 19 is append-only and preserves existing rows, relations and triggers; the browser projection is generated from the same tuple, and `obsolete` maps to `Canceled` on outbound Linear pushes.

- Version alignment with harness **4.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.0**.

## [4.4.1] - 2026-11-10

### Changed

- Version alignment with harness **4.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.4.1**.

## [4.4.0] - 2026-11-09

### Changed

- **`dsh-llm-fallbacks` `0.7.0` → `0.8.2`** in the `@mstar-harness/dsh` devDependency and in the CLI install pin (`mstar.dshLlmFallbacks`), which `mstar init --target dsh` installs and `doctor` compares against; both pins move together and `bun.lock` resolves `dsh-llm-fallbacks@0.8.2` (its peers are the already-declared `^0.2.2-rc.1` corridor).
- **0.8.0 replaces the two-block config with named virtual chains.** Role rows keep identity plus an optional `chain` pointer; `fallback`, `roles.rules`, `roles.default` and the v1 `rootChain`/top-level `timeSlots` keys are removed (v1 configs upgrade in memory at read), and the `llm-fallbacks` service no longer exposes `resolveRole`. The adapter's structural mirror and service-surface probe drop `resolveRole`, the `EffectiveRole` mirror follows the v2 shape (`chain?: string`, no `fallback`), the advisory's legacy-key message and the README's legacy-key list follow upstream's `detectLegacyKeys` set, and the installed-deployment spec reads the seed payload as `{ list }`.
- **The seeds write path moves to the 0.8.x settings contract.** Upstream now persists roles through `settings.mutate(ns, pathOps)` and reads the stored user section through `settings.describe()`; the real-fallbacks test harness's settings fake models that pair instead of the retired `update` patch-merge, so the installed-deployment e2e converges (every mstar role seed persisted).
- **Role-set assertions and docs follow the source mirror.** The QA retirement shrank the `mode: subagent` role set; the installed-deployment e2e no longer pins a minimum id count and the README no longer states one, so a fresh adoption seeds exactly the mirror-derived mstar roles plus the upstream presets and the next role change needs no test or doc edit.

- Version alignment with harness **4.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.4.0**.

## [4.3.0] - 2026-11-08

### Harness

- **Removed every byte-snapshot, digest-equality and hard-coded-content assertion from the test suites.** These assertions are unstable by construction — a read-only SQLite open leaves `-wal`/`-shm` beside the store, an unflushed write can live only in the WAL, build artifacts differ between bun versions, whitespace and key order vary — and they describe implementation bytes instead of the behavior under test. `AGENTS.md` now states the prohibition in the same terms, including that a hash may still be computed as an *input* but never be the thing an assertion compares.
- `MCP control-root admission class > an absolute harness B from a host launched in A touches only B` (I-001050) now asserts the store's `issues` and `store_operations` row counts instead of a directory snapshot. Verified red by pointing the capture at `A` (reports `issues: 1`).
- `prreview-execution-cli`, `sdd-evidence`, `migrate`, `projection`, `execution-ledgers`, `store-upgrade-minimal`, `execution-consumers`, `evaluation-integrity`, `review-advice`, `runtime`, `execution-host-inventory`, `prepare-release`, `core` and the skill-eval suites lost their digest and pinned-version assertions; each test keeps its behavioral assertions.
- A companion test pins the contract the new row-count assertion relies on: a read-only store open leaves those row counts untouched.
- `@mstar-harness/omp` no longer computes or returns the inventory digests: `historyExportBodyDigest`, `historyExportDigest` and `inventoryDigest` are removed, and `export` carries the document alone. Nothing in the repository read or compared them, and their only test expression was a digest comparison.
- **`mstar-host` → `references/dsh.md` now carries only what an orchestrator acts on**: detection tokens, delegation-channel selection, dispatch shape, `roleGate` / `dispatchBinding`, QC and SDD dispatch defaults, and gotchas. Every plugin-internal fact defers to `packages/dsh/README.md` through one pointer line per block — `§ Web client plugin (workflow panel)`, `§ Gates`, `§ Native command surface`, `§ Agent-flow ledger`. 1034 → 573 lines.
- The README received only the deltas its own sections lacked, never a copy: the panel's settle-to-dispatch pairing, its no-compass iteration inference and the current panel-QA scope; the gated carrier list, the `.mstarc` enforcement sources, the store-authority refusal class, the register-kind classification and a new **`§ Execution read route`** (engine resolver, DB authority, the five-rung lifecycle order and `unbound-multi-active`); the MCP argument-refusal aggregation; and the ledger's single record path, settle branches, child-identity join bounds, immediate cache invalidation, per-boundary target validation and maintainer view. `README.zh.md` mirrors each addition and `README.i18n.yaml` re-records both blob hashes.
- Deleted outright, never migrated: the twelve removed `mstar_<family>_<action>` mirrors and the retired `mstar/engineStatus` narration. Their rationale already lives in `docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md` § Alternatives considered, so a reader at HEAD no longer meets an inventory of tools that do not exist.
- `dsh.md` stays above the plan's 300-line target at **573 lines**: the surviving sections are orchestration text (delegation channels, PM dispatch, read-only fan-out, harness-dir/dispatchBinding), which the extraction must not cut.
- **The four dsh read-only fan-out scripts are real files now.** `mstar-qc-tri`, `mstar-audit-fanout`, `mstar-pr-seats` and `mstar-review-single` moved byte-identically out of the `dsh-workflow-scripts.md` fenced blocks into `packages/dsh/workflows/*.js` (each body's SHA-256 recorded before the file was created). Inlined in a skill, the shipped artifact could not be read or diffed as a script and could be edited without review.
- **The reference is a call contract.** `skills/mstar-host/references/dsh-workflow-scripts.md` drops from 626 to 115 lines: per script it keeps when to use it, its `meta` identity, the required `args` and their guard, the read-only guarantee, the seat-count routing summary — including the one-seat SDD task review that must not take a roster slot — and the failure surface. No orchestration instruction was cut.
- **`reportsDir` is no longer a required argument.** `mstar-pr-seats` never read it — the seats are read-only and return their findings in the result, so the review run directory belongs to the caller. The guard no longer rejects a call that omits it.
- **The delivery surface is derived, not pinned.** `scripts/dsh-workflow-files-contract.test.ts` reads the shipped set from `packages/dsh/workflows/` and asserts every body parses, `package.json` ships that directory, and the skill's `meta` identities and `**File**` anchors name exactly those files — a rename, an added script or an unshipped directory fails without editing the test. `scripts/dsh-workflow-script-bounds.test.ts` executes the shipped `mstar-audit-fanout.js` instead of extracting its text from Markdown, so the pool-depth behaviour is measured on the file that actually runs.
- `packages/dsh/README.md` gains `§ Workflow scripts` — file, purpose and required `args` — with the Chinese side mirrored and `README.i18n.yaml` re-recorded. The package's `files` list now includes `workflows`, so a published tarball carries the four scripts (`npm pack --dry-run` lists all four), and the recorded package digest in `scripts/packaging-manifests/{manifest,dsh}.json` follows that manifest edit.
- Raised `dsh-llm-fallbacks` from `0.6.13` to `0.7.0` in the dsh plugin devDependency and in the CLI install pin (`mstar.dshLlmFallbacks` in `packages/cli/package.json`), which `mstar init --target dsh` installs and doctor compares against; both pins move together and `bun.lock` resolves `dsh-llm-fallbacks@0.7.0`.
- 0.7.0 rewrites upstream routing — only the virtual `FallbacksChain/Auto` adapter is a fallback path, the `agent/request` / `agent/request-error` listeners are gone, and the `automatch` / `override` / `authorized-route` modules are removed. That rewrite is external to this repo.
- The consumed surface is unchanged: every `FallbacksService` member, `presetRoles`, and the seed types the plugin mirrors still resolve, so no source or mirror adaptation was needed — the fallbacks specs and the dsh install end-to-end spec pass against 0.7.0 unchanged.

- Version alignment with harness **4.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.3.0**.

## [4.2.3] - 2026-11-06

### Changed

- Raised the `@deepseek-ai/dsh-*` corridor from `^0.2.1-rc.5` to `^0.2.2-rc.1` (63 `peerDependencies` entries plus five dev-only helper packages), and added `@deepseek-ai/dsh-tool-executor-native@0.2.2-rc.1` as a test-only dev dependency.
- Raised the `@deepseek-ai/cordis` peer from `^4.0.5` to `~4.1.0` (the range every `0.2.2-rc.1` package now declares); the lockfile resolves `cordis@4.1.0` with `cordis-plugin-loader`/`cordis-plugin-include` at `1.1.0`. Consumers still pinning `cordis@4.0.x` must upgrade.
- Adapted the test harness to the rewritten tool-execution layer: every boot composition mounts the native tool executor, and the five affected specs execute tool calls through the `ToolBatchInput`/`ToolBatchResult` contract via one shared helper instead of the removed single-call API.
- Updated the client-bundle test loader shim for the new upstream bundle surface (`require.asset(...)` plus the chat bundle's `ctx.get("connection")` read at `apply` time), so the first-party transcript-row spec keeps rendering the real upstream chat bundle.
- Read the optional `agentPresets` registry through a local structural view, since `0.2.2-rc.1` no longer merges the agent-preset registry's `Context` augmentation into this package.

- Version alignment with harness **4.2.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.3**.

## [4.2.2] - 2026-11-05

### Changed

- Version alignment with harness **4.2.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.2**.

## [4.2.1] - 2026-11-04

### Changed

- Version alignment with harness **4.2.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.1**.

## [4.2.0] - 2026-11-04

### Harness

- **The enabled `linear-mcp` row consumes the stored credential.** The row gains `inject: [mstarLinearAuth]` and
  its `headers` is the loader expression `!!js ctx.mstarLinearAuth.authorizationHeaders()`, so the bearer exists
  only in the row's evaluated config - never in the bundle, a profile patch, a settings payload or a log. The new
  `MstarLinearAuth` service (`src/linear-settings.ts`) reads the credential file on every call, silently refreshes
  a due credential from its persisted expiry (one in-flight attempt, coalesced, newer-file-wins, no retry spin)
  and re-mounts the enabled row through the public `Fiber.restart()` seam - no enabled-bit write and no
  `setPluginEnabled` bounce. A rejected refresh is reported as the observed `linear.reauth-required` fact; an
  unknown expiry is reported as unknown, never guessed. Every credential adoption - the first Settings
  authorization, a reauthorization, or a newer file another process wrote - goes through the same service path,
  so a host that booted without a credential arms its schedule on that first grant rather than never refreshing it.
- **The Linear Settings card re-reads host facts at each visit.** The one card store lives for the client plugin,
  so it no longer trusts a cached row enable bit: the card's render re-reads `linearStatus`, and stale facts
  render as unknown, so disabling the row takes the Authorize action away again. A status poll that gets no host
  answer is no longer folded into a terminal `denied`: the card keeps observing for a bounded number of polls,
  then ends the attempt as `unreachable` after re-reading the host facts. A grant that is valid but cannot write
  now offers reauthorization instead of leaving the push refusal pointing at an action the card does not show.

- Version alignment with harness **4.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.0**.

## [4.1.6] - 2026-11-03

### Changed

- Version alignment with harness **4.1.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.6**.

## [4.1.5] - 2026-11-02

### Changed

- **Linear binding configuration.** `.mstarc` gains an optional `[linear]` connection block (`enabled`, `mode`, `workspace`, `team`) plus `[linear.mapping]` for per-value correspondence overrides. Parsing stays INI and additive: `[config]` behavior is unchanged, unknown keys stay ignored, and validation lives in a separate `parseLinearBinding` so parse-time forward compatibility is preserved. Boolean spellings `true/1/yes/on` are read as enabled (an unreadable value is refused by name); `mode` accepts `mirror` only. Refusals: `linear.mode-refused`, `linear.binding-incomplete`, `linear.binding-invalid`.
- **Project↔provider correspondence.** New `mstar project bind --project <id> --provider linear --remote-project <name-or-id>` records which external project a store project mirrors in `project_bindings` (one transaction per call, receipt in the same commit), and `mstar project show` returns it or the named absence `linear.binding-absent`. `workspace`/`team` are never flags — they come from the repo's own `.mstarc`, and a parent directory's configuration is never inherited. Re-binding the identical pair is a no-op success; a different pair is refused as `linear.rebind-refused`, an unregistered project as `linear.project-unregistered`, a remote project already backing another store project as `linear.binding-conflict`.
- **Read-only readiness surface.** The dashboard gains a `sync-binding` view (`/api/sync-binding`) carrying the connection summary and a `ProbeResult`-shaped readiness state with its cause, never guessed from configuration — with no host probe it reports `not-probed`. The host defines the capability: the dsh Linear probe performs one `initialize` + `tools/list` handshake under a deadline, reports `ready` only when the listing verb is actually listed, redacts transport messages before they reach the cause, and throws `linear.list-unimplemented` instead of a fabricated empty page.
- **Linear MCP row, shipped disabled.** The dsh profile bundle now inserts a `linear-mcp` client row pointed at
  Linear's hosted server (`transport: streamable-http`, `url: https://mcp.linear.app/mcp`) alongside the existing
  `mstar-mcp` row. It ships with `disabled: true`: Linear needs an OAuth grant or a team-scoped API key only the
  operator can supply, and an enabled row without credentials spends a startup probe on a 401 and logs a failed
  connection every boot. Enable it by overriding the row in the profile (or home) layer — `disabled: false`, plus
  a `headers` entry (`Authorization: Bearer <key>`) when a token is held; tools then appear as
  `mcp__linear__<tool>`. It is not part of the mstar channel: removing it changes nothing about the mstar surface.
- **Mirrored rows refuse an occurrence addressed by id.** `appendOccurrence` now refuses
  `issue.scope-refused` when the target issue carries a non-`local` provider, completing the invariant that
  `captureIssueOn` already enforced on the identity path. Previously a local recurrence could land on an imported
  row by id, and the changelog wording over-claimed the guarantee.
- **M0 read-only mirror import.** `mstar issue-sync import --project <id> [--max-pages <n>]` pulls the bound
  Linear project's issues into the store through the existing capture path: rows carry `provider='linear'`,
  `external_id` and `url`, a documented synthetic identity triple, and never merge into a local capture. A second
  run with unchanged remote state imports nothing and writes no row (the cursor makes the re-read a no-op), and a
  remote change to an already-imported item is re-planned once (`replanItem`, the new `applied → pending`
  transition) and applied exactly once. Imported rows are excluded from the local-only findings gate.
- A run advances its resumable cursor **only when the page it processed left nothing stranded**: an item still
  `failed`, or one the adapter could not map, blocks the advance so the next run re-reads that page (the overlap
  window) and the `failed → pending` retry can actually run. An unmappable item fails by identity with its page
  index and lets the rest of the page proceed.
- Probe failures keep their own cause and recovery: `linear.host-unavailable` (the host cannot reach its MCP
  service) and `linear.access-denied` (re-authorize the host) are distinct from the configuration-only
  `linear.provider-disabled`. The ingest path enforces the active-store guard, and remote revisions are compared
  as instants, never as strings.
- The dsh Linear listing adapter maps pages over an injected MCP transport: an embedded `errors` payload, an
  unmappable page or a transport failure refuses `linear.query-failed` instead of looking like an empty project,
  and no credential reaches a message. The tool name, argument schema and page envelope were read from the live
  service once, in an authenticated session; that transcript is not part of this repository, so a reader re-derives
  them by running `tools/list` and `tools/call` against the endpoint rather than auditing a stored record.

- Version alignment with harness **4.1.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.5**.

## [4.1.4] - 2026-10-31

### Changed

- **dsh local-suite determinism:** ten boot-dependent real-composition cases, on three named surfaces, now run only where the environment is deterministic. `packages/dsh/tests/harness.ts` exports the one CI interpretation (`isCiEnvironment()`) plus two recorded reasons; every `bootApp`-dependent case in the skills mount real-composition describe, the full-app boot case and the launch-cwd child-boot case use `test.if(isCiEnvironment())` and carry `LOCAL_SKILL_MOUNT_SKIP_REASON` in their titles, so a local run reports them as explicit skips instead of `timed out after 5000ms`, while CI executes every original assertion unchanged. `assertPackedEntryCurrent()` returns its skip reason in CI instead of silently returning, and the existing test now asserts that return and still runs every packed-artifact assertion in both environments. No assertion, timeout or product code changed; a local skip is not a pass, and CI remains the only execution evidence for the gated bodies. The stale-install co-factor (`dsh-skill*` rc.4 installed vs rc.5 pinned) is recorded as not separately excluded, not claimed fixed.
Bump `@deepseek-ai/dsh-*` peers to `^0.2.1-rc.5` (corridor rc.4 → rc.5; thinking-block rendering; no plugin source changes).

- Version alignment with harness **4.1.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.4**.

## [4.1.3] - 2026-10-30

### Changed

- **Focus reads an idle session as a state, not a gate paragraph**: no active lifecycle is the ordinary state between lifecycles, so the screen shows one compact status line and a single hint in the workflow panel. The workflow-selection gate's internal sentence no longer reaches the screen, and the bare plan-board heading is gone.
- Any **other** binding error keeps its message as one compact secondary line (truncated, full text on hover) with its repair picker, instead of a page-dominating paragraph.
- The Focus panels state their **scope**: residual counts read "all projects", milestones keep their project id and label the store's unattributed bucket, and the delivery line keeps its "no iteration" wording — so neighbouring numbers cannot be read as one another's.
- No new design tokens or dependencies; the new copy ships in both locales.

- Version alignment with harness **4.1.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.3**.

## [4.1.2] - 2026-10-29

### Changed

- **Focus** now renders the confirmed four panels — Active workflow with the plan board, Open residual issues, Milestones, and Latest iteration with the five-step gate — all three project panels fed by ONE shared `overview` dashboard-view read. Every session fact is kept, each panel resolves its own absence arm, a failed overview read degrades those panels only, and no lifecycle starts no polling.
- **Overview** drops the "Dated history (table alternative)" disclosure and its copy: the issue-flow chart, legend, gap note and range meta stay.
- **Project page**: the roadmap's direction moves into the header (falling back to the catalog description), the catalog-identity, roadmap-authority, stored-markdown and stored-facts blocks are removed, and the Roadmap feature gains a target-ordered milestone timeline (open / total per node, missing targets last, plus an unassigned-issues node) above the unchanged milestone board.
- **Milestone write channel** on the project page: create, edit name/target/status, assign and unassign issues, and remove an empty milestone — one engine verb per action with the observed store revision, the store's own refusal surfaced verbatim in place, and the read re-issued after either arm. A transport-ambiguous write retries with the SAME operation id, so the engine replays its receipt instead of writing twice.
- **Iterations** list and detail read the engine DTO: the lifecycle column and filter are the execution lifecycle (`active` / `completed` / `stopped`, catalog archive state stays on the detail), a new Projects column carries the iteration's project membership, plan counts come from the DTO's composed membership (no local join), and terminal iterations answer their projected execution. The attribution-based empty/absent arms and the scoped project filter are unchanged.
- `packages/ui/design-system/prototype.html`, `snapshot.json` and `DESIGN.md` follow the prototype-first order: the project-detail and iterations templates carry the confirmed baseline, and the new timeline and write controls are declared identically in the prototype and the product stylesheet.
- **Leaf-seat shell signal (#548):** a leaf/subagent session now carries its seat into the shell transport, closing the "leaf launches the CLI under the parent's ambient identity" gap for leafs that use their shell normally. The dsh plugin registers a `shellEnv` contributor exporting `DSH_MSTAR_LEAF_SEAT=1` on leaf executions (the shared `isLeafSeatHeader` predicate — one leaf rule), omp prefixes `export MSTAR_LEAF_SEAT=1;` onto a task session's bash calls, and the CLI reads either marker and attests `leafSeat: true` on every coordinator **registration** tuple it hands the engine (bind, recover, register, adopt, close, reopen and the seat-addressing reads — a leaf-permitted write such as `workflow-note.append` is deliberately left unstamped), so the engine's `coordination.leaf-seat` refusal fires on the CLI transport. Boundary: the marker is an environment channel — a leaf that deliberately strips it (`env -u`) before invoking the CLI is still indistinguishable, and non-`1` values are ignored, never a leaf claim.
- **Leaf-signal disclosure (#619):** the panel snapshot now carries `leafSignal` — `{ active, reason?, recovery? }` — and the host writes one `mstar-leaf-signal` warning the first time the `shellEnv` service is found absent. A dsh composition without `@deepseek-ai/dsh-shell-env` never injects `DSH_MSTAR_LEAF_SEAT`, so a leaf-launched CLI silently loses the engine's `coordination.leaf-seat` refusal; that silent degradation is now stated with its recovery (add `@deepseek-ai/dsh-shell-env` to the composition). The probe is per panel read, never cached, so a service that loads later flips the field to `active` without a restart. Nothing here hard-fails and the plugin still loads without the service. Reachability is stated rather than implied: the state travels on a panel read and the log line is written on the FIRST panel read, so a host that never opens the panel is disclosed on its next read — no timer manufactures an apply-time alarm, because a cordis composition can still mount the service after this plugin. The once-gate is re-armed on every apply generation, so a reload discloses a still-missing service again instead of staying silent behind a consumed gate.
- **Scope boundary (do not widen):** the field and the warning report the missing `shellEnv` service ONLY. They say nothing about the environment channel's other, separately declared limit — a leaf that strips the marker itself (`env -u`, `sudo`'s `env_reset`) remains indistinguishable, and no part of this change detects or fixes that. Carrying the variable is a precondition of attesting it, not something this disclosure establishes.

- Version alignment with harness **4.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.2**.

## [4.1.1] - 2026-10-28

### Changed

Bump `@deepseek-ai/dsh-*` peers to `^0.2.1-rc.4` (corridor rc.3 → rc.4; ACP/MCP stdout hygiene + UI tooltip fixes; no plugin source changes).

- Version alignment with harness **4.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.1**.

## [4.1.0] - 2026-10-27

### Harness

- The dsh panel now carries the whole product instead of three sections: the right Sidebar mounts the shared shell (a `Focus` landing view plus the five destinations), and the main area mounts a keyed full-page seat from the **same** shell, so both seats resolve one destination set from one source. All four record types open from their lists and return; a project detail switches between its three features with `Roadmap` permanently default. A project opens from the reads the product has — its own roadmap plus its project-scoped issues and iterations — and its identity (title, lifecycle, path) comes from its catalog row, so a project that declares no roadmap still shows who it is instead of a name synthesised from its id. The shell declares the named `pane` container the shared responsive rules key off, so the product reflows at container widths inside the Sidebar rather than at window widths.
- Removed the real-time surfaces the owner rejected: the event-log section and its graph, the five-step gate stepper, the meta dock, the freshness footer, and the **5-second polling loop** behind them. The snapshot payload shrank to the session digest, and the plugin's own locale table went from 412 to 72 lines because most of it described surfaces that no longer exist.
- The read path is per-view and one-shot: no timer, no visibility gating, a bounded deadline per request, and a degraded member never rendered as "nothing here". A successful workflow pick re-reads what depends on the binding, so the product's only write is visibly effective. The **Iterations** destination reads its own page instead of waiting on a workflow binding, and discloses "showing N of M" when the store holds more rows than that page rather than capping quietly.
- The host is untouched: no patch, no fork, no `@deepseek-ai/*` value import in the client bundle, and no palette aliasing — the plugin resolves the host's colour *scheme* and lets the shared tokens own the palette.
- The **issue detail screen now renders the six panels the prototype has and §8.1 had removed**: `Identity keys`, `Source`, `Occurrences`, `Disposition history`, `Relations` and `Provenance`. The data was never missing — `store-read.ts` already returned `occurrences`, `transitions`, `relations`, `provenance`, `provider` and `identityKey`; the view model forwarded sixteen fields and stopped. The screen is now the prototype's two columns (`detail-grid` at `1.15fr : 1fr`, measured identical at 1440 px and collapsing to one column at 720 and 375), and its nine blocks carry the prototype's `.sec` rhythm rather than a class name that appeared in no stylesheet.
- The **relation read joins the other end's title**, so the `Title` column is the joined issue's own title instead of a permanent dash, and an unknown project states `null` dates instead of empty strings that read as recorded blanks.
- **Four class names that no stylesheet defined are gone**: `fact-block` (the issue detail's nine blocks, which had therefore lost every separator), `detail-text` (four paragraphs), `screen-sub` (the overview subtitle) and `attribution` (the iteration list's note). A new `bun run --cwd packages/ui check:classes` scans every component for a `className` literal absent from `tokens.css`, `base.css` and `product.css` and fails on one.
- The **gate track names its five steps** (`Start · Execute · Close · PR delivery · Merge ready`) — `copy.gateStepLabels` existed in both dictionaries and was read by nothing, so the track printed `step 1 of 5 … step 5 of 5` — and the **milestone counts cell reads `retired of total · N open`** (`5/14 · 9 open`), where it had rendered `resolved of total` with no tail, understating progress on every milestone with retired-but-unresolved issues.
- Fixed **every container query in the product being dead**. The CSS-module pass
  rewrites a named query's prelude into a per-module hash
  (`@container pane_8f31a`), while the single `container: pane / inline-size`
  declaration stays in the global sheet under the plain name, so nothing matched and
  the 400–900px pane rendered the wide layout squeezed. Component and screen queries
  are now **unnamed** (`@container (max-width: 619px)`); the collapse, the
  two-column fold and the chrome stacking all work again. `build-web.test.ts` asserts
  the emitted artifact carries no named container query, and the component-layer suite
  asserts no module writes one.
- Gave the **list tables declared column widths**. `table-layout: fixed` split an
  undeclared column set evenly, so eight columns of ~90px each rendered `I-…`, `d…`
  and `● runningplan…`; and the collapse rule's positional 20%/80% widths zeroed the
  *third* primary column on screens that have one. Each list now declares a px width
  for every column but the title (which takes the remainder), `DataTable` computes a
  floor of *declared + 120px*, the card body scrolls inside itself rather than
  squeezing a column below its identity, and the collapsed form hides secondary
  columns by rule with their facts on the row's second line. The `<colgroup>` is gone
  so a hidden column leaves no width behind it. Measured at a 400px container: narrowest
  cell 80–112px, zero truncated cells, no page overflow.
- Added the **pane frame** to the shared layer (`MS_PANE_HEAD_CLASS`,
  `MS_PANE_BODY_CLASS`): the prototype's surface band closed by a hairline, and the
  body's closing inset. The dsh seat mounts both inside its pane (the tab strip stays
  the pane's top edge), and the dashboard's window header is the same band — its
  `currentColor` border is now the shared hairline. `DESIGN.md` records the narrow-band
  decision: the prototype defines no narrow list, so the product chooses priority
  columns below 619px, declared widths above it, and a scroll floor as the net.
- Made a screen title **own its row below the collapse floor** and truncate inside the frame.
  A title squeezed beside the summary stacked a two-glyph CJK title one glyph per line, and a
  `max-content` floor then let a long title escape its pane instead (measured 852px in a 360px
  frame). The head now wraps and the title takes the full row; its floor is zero and an ellipsis
  marks what does not fit.
- Made the collapsed second line the **same activation target** as its record: it now carries
  the row's pointer handler, hover and cursor, while the tab stop and the key handler stay on
  the main row, so keyboard order is still one stop per record. `DESIGN.md` records what the
  extra `<tr>` costs (a screen reader hears two rows per record) and where it stops (list
  variant, below 620px, one spanned cell, facts non-interactive).
- Extended the **render gate** to the bands that were never tested: 760px and 420px
  for all five destinations, asserting no squeezed cell, a card that fills its
  container, a title that is not truncated, prose that wraps at 10+ characters per
  line, reachable and labelled header controls, no page overflow, and — the anchor that
  separates a real collapse from an overflow — no sideways scroll inside the table's
  card. One catalog iteration is seeded so the Iterations screen has a table to squeeze.
- Gave every list table the **prototype's own column widths** and made the wide pane stop
  squeezing: the Issues table at 720px cut its last column at the pane edge and rendered
  `dsh-inte…` and `imp…`. The widths now follow `design-v1.html:1196-1198` (id 86, project 128,
  kind 112, severity 100, disposition 104, last activity 116, rounded to what the product's
  identifiers need), the title absorbs the remainder, and the floor for the flexible column is
  96px instead of 120px. Measured at 720: table 678px in a 678px card, seven whole columns, the
  title the widest at 146px. The milestone column became **wide-only** (`wide: true`): hidden
  below 900px of container, never restated on the second line, because the prototype's sidebar
  shows seven columns and the eighth is what pushed the table past its card.
- Put every list's columns in the **prototype's order** — the Issues table read
  `ID | Title | Severity | Disposition | Kind | Project | Last activity` where the prototype reads
  `ID | Title | Project | Kind | Severity | Disposition | Last activity`
  (`design-v1.html:1199-1207`), and Projects led with the title where the prototype leads with
  the id (`:1757-1762`). Widths travel with their facts. The render gate now asserts the
  sequence, not just its length.
- Made the residual panel the prototype's **compact two-column tally**
  (`design-v1.html:2424-2434`): two severities per row with the count right-aligned, one column
  below 480px, and the reconciling total in the panel's meta slot (`26 open · all projects`)
  instead of a plain five-row list.
- Made the Overview **one vertical run of full-width sections at every width**, in the
  prototype's sidebar order (active workflow, residuals, milestones, the latest iteration)
  instead of a two-column grid whose second card squeezed prose one glyph per line at 1900px.
- Inset the **pane's head band** through the shared shell: `.ms-pane-head` carries the
  prototype's `padding-inline: 12px` nav inset (`design-v1.html:487`) on its surface + hairline,
  so the dsh pane's nav no longer touches the pane's edges. The dashboard's window header mounts
  the same class and keeps its own 20px gutter, which is what the prototype's window header
  uses. The host's tab strip stays the pane's top edge.
- Extended the render gate with the anchors those deviations would have caught: every list's
  column count and the absence of table overflow at 720px, the Overview as one full-width run at
  720 and 1900, and the head band's horizontal inset.

- Version alignment with harness **4.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.0**.

## [4.0.9] - 2026-10-24

### Changed

- Version alignment with harness **4.0.9**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.9**.

## [4.0.8] - 2026-10-24

### Changed

- **Removed the unused npm `schemastery` devDependency from the dsh plugin.** The plugin imports the hosted `@deepseek-ai/schemastery` peer fork only, so the devDependency backed no import; `bun.lock` drops it (and its `cosmokit` transitive) with no other dependency change.
- Upgraded the `@deepseek-ai/dsh-*` peer cohort to `^0.2.1-rc.3` (corridor `dsh-v0.2.1-rc.2` → `dsh-v0.2.1-rc.3`: More menus for browsing/creating plugins; New Session draft fix after switching sessions; DeepSeek API-key adapter model-list updates aligned with account sign-in). Session format v4 unchanged.
- **A relative control root is refused, never resolved against the launch directory.** `MSTAR_HARNESS_DIR` must now be an absolute path: a relative value refuses the MCP connection at startup with `mcp.control-root-unresolved`, naming the cause and the absolute-path recovery, because the server's launch directory is the host's and never anchors a caller's root. A per-call `harness` selector follows the same rule as `--harness`: a relative value is a named refusal instead of a launch-directory resolution, so a root selector can no longer double-join through the invocation workspace. The refusal recovery text no longer offers the relative form.
- The mcp `--harness` help and the dsh README document the absolute-only rule.
- **The dsh delegation contract now states channel once, in one place.** `skills/mstar-host/references/dsh.md` defers its PM-dispatch, SDD-implement and 1–2 read-only rows to the Delegation channels contract instead of mandating one `subagent` call per Assignment, and names the script each 1–2-seat read-only workload actually uses (`mstar-pr-seats` for a PR review, `mstar-audit-fanout` for a codebase audit, `mstar-review-single` for an SDD task review).
- **The board scope and the prompt path are two different channels.** `dsh-agent-teams.md` states the sibling-worktree case explicitly: a checkout outside the workspace (the normal `…/{repo}.worktrees/<track>` shape) cannot be expressed as a `write_scopes` value, so the prompt carries its absolute path and the field is omitted, while a checkout inside the workspace records its repository-relative prefixes.
- **One shared `On dsh:` pointer block** replaces the five divergent ones (`mstar-roles/references/project-manager.md`, `mstar-dispatch-gates`, `mstar-review-qc`, `mstar-iteration`, `mstar-sdd` — the last one merged from two adjacent blocks): channel decision, then a pointer to `dsh.md` § Delegation channels + `dsh-agent-teams.md`, with no numeric limits restated.
- **Sticky implementer SSOT carries its dsh row** (`skills/mstar-sdd/references/sticky-implementer-session.md`): Agent Teams resumes the durable teammate by name via `send_message`, the direct-`subagent` profile uses continuation resume through the recorded id, and the session ledger's `host_agent_id` is defined for both.
- **The dsh README states the leaf-seat refused CLASSES** instead of naming individual commands, pointing at the shared derivation the CLI `--seat` help reads (`packages/commands/src/coordinator-seat.ts`, mirrored by `packages/dsh/src/gates/coordinator-seat.ts`), so the documented set follows the command layer.

- Version alignment with harness **4.0.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.8**.

## [4.0.7] - 2026-10-23

### Changed

- **Delegation contract in the harness prompt block.** When the Agent Teams layer is mounted, `mstar:harness-rules` now also names `spawn_teammate` as the default dispatch channel for writable work and requires every delegation prompt (`workflow agent()` included) to open with `## Assignment` + `Execute as: <role>`. A coordinator that is mid-task on something else does not open `mstar-host` → `references/dsh.md`, which until now was the only place either fact was written down — and neither the dispatch gate (no pre-start seam on `workflow`) nor the role gate can correct a header-less dispatch after the fact.
- **A cross-root `mstar_plan_bind` no longer loses its adopted control root on a host restart.** The plugin opens one `mstar_execution_binding_roots` storage domain when the host provides the storage-domain service and mirrors every adoption receipt and clear into it, so the workflow ledger's attribution and the native `mstar_execution_clear` still resolve the root the bind selected after a restart — with no resume re-bind, and without ever writing the workspace root.
- The storage-domain service stays optional: a host that provides it after the apply installs the seam when the service arrives, while a host that never provides it keeps today's per-process receipt and warns once, at the first adoption, that the receipt is not durable. The bind's wait for the durable acknowledgment is bounded, so a stalled backend or a close that never settles its pending writes logs the cause once and answers from that receipt. A refused `open` (including an HMR re-apply meeting `already-open`), an install that fails after the domain already opened, or a fiber torn down while the open was in flight leaves that receipt in place, logs one warning naming the cause and its recovery (restart so the next apply retries the open or install, then a resume re-bind carrying the original session reference records the receipt durably), and never blocks the plugin from mounting. The resume re-bind stays the named recovery for the per-process receipt itself.
- The seam's disposer uninstalls it before closing the domain, so no consumer reads a closing handle; draining the queued durable writes is the domain's job when the host shuts down gracefully (host behaviour).
- Added the **dispatch-role gate** (`roleGate`, default `hard`) at the subagent start seam: an explicit `Execute as:` / `Act as:` / `Role:` declaration — or a backticked/bold already-declared role id — in the Assignment header is normalized into the canonical Assignment header before the preset merge, so `rolePresets` and the fallbacks persona chain bind the role instead of silently starting a role-less child. Every `Execute as` header line is repaired with its label normalized (the parsers bind the LAST line, case-sensitively), and both candidate tiers are scanned on fence-masked text inside the Assignment header, so a role id quoted in a body sentence or a fenced block is never a repair candidate; a canonical declaration that exists only inside a fenced block is refused under `hard` (the header read is fence-unaware and the seam still binds that quote). `hard` refuses a start with no reliable declaration — or with two or more distinct ones, naming the ids and the exactly-one rule — with the exact fix and the mode-appropriate recovery (`warn` advises once per apply and suggests `off`); a role field that IS present but unusable (empty, or not a lowercase role id) gets its own cause-specific message naming the raw value and the accepted shape. `off` skips only the refusal, a single explicit declaration is still normalized. The non-harness exemption is judged at the child's EFFECTIVE start directory (absolute `cwd` used as-is, relative resolved against the parent's current directory, omitted inherited from it), and that parent directory is the working-directory projection the runtime itself resolves against — not the immutable `header.cwd` — so the default `subagent` / `spawn_teammate` starts are gated by the directory the parent is in NOW. Prompts that already carry a usable declaration, requests carrying `agentPreset`, and unknown providers pass through silently. A repair is reported only after the rewritten header is re-parsed with the same reader the preset merge uses: a declaration the rewrite cannot make that read bind (another `Execute as` line keeps winning) is refused under `hard` with its own cause and fix instead of being claimed as repaired.
- `roleGate` is one of the plugin's `volatile` config fields: it is read from the Loader's live config reference on every start, so the dsh plugin configuration form can edit it and the save (written into the profile patch) applies on the next subagent start without a reload.
- `dispatchBinding` no longer carries a constant default: the anti-recursion CALLER is derived from the CALLING session, never invented. An explicit value (profile or the live `volatile` settings field, applied on the next dispatch) wins verbatim; without one, a ROOT session (`session.header.parentSession` absent — in this harness the coordinating agent) reads as `project-manager`, while a CHILD session — or a session the gate cannot read (the exec-less host `beforeDispatch` hook) — stays EMPTY and fails closed with `dispatch.anti-recursion.empty-binding`, because a leaf must not dispatch. An explicitly blank binding also fails closed, with one plugin warn at apply that points at the settings form. The red line is untouched (an `Execute as` equal to the resolved caller is still refused as `dispatch.anti-recursion.self-type`). A deployment whose coordinator is not the root session must set the binding explicitly.
- Documented `roleGate` and the derived `dispatchBinding` caller in the dsh README (EN/ZH), the bundle README, and the host dispatch reference.
- **Two flaky suites now assert their own property instead of the store's wire image.** `packages/dsh/tests/native-commands.spec.ts` acquires one store connection per fixture root when the store is created or seeded, keeps it through the case's assertions and closes it in cleanup, so the clear and durable-slot reads meet an open store rather than the journal-less WAL shape a just-closed writer leaves for the next read-only open; the durable-slot reader also fails with the store's own reason instead of folding an unreadable store into "no record". `packages/engine/src/host-state-store.test.ts` proves a schema-refused read mutates nothing through logical content — the shared `store_meta.revision` and the recorded `dsh_status_emissions` row, compared across the read on one held connection — and names the element that changed, instead of comparing the store file's bytes before and after.
- Neither suite gained a retry, sleep or second attempt: the ordering that produced the failure is gone, not waited out.
- `dispatchBinding` is now read ONLY for a ROOT calling session. A child session never inherits the configured binding: its anti-recursion caller is empty whatever the field says, so an Assignment-shaped dispatch from a leaf fails closed with `dispatch.anti-recursion.empty-binding` instead of being compared against the configured coordinator. Previously an explicit binding won for every caller, which let any leaf that could dispatch borrow the configured coordinator identity and defeat the anti-recursion precheck. Within a root session the field keeps its semantics — an explicit value wins verbatim, an explicitly blank value fails closed, and no explicit value reads as `project-manager` — and the exec-less host `beforeDispatch` hook falls back to an empty caller like any other unreadable session, never to the configured value.
- Consequence, documented instead of worked around: a deployment whose coordinator is NOT the root session cannot be served by this field, and the README sentences inviting such a deployment to set it explicitly are removed. Updated the dsh README (EN/ZH), the bundle README, and the host dispatch reference.
- The exec-less path is documented as reachable only from a host hook that supplies no calling session (in-repo, only tests drive it) — every production dispatch carries its calling agent — so an embedder wiring such a hook must resolve a session before dispatching; `dispatchBinding` is not its recovery. The root read also trusts `session.header.parentSession`, and a host provider that does not stamp a child's parent would be read as root.

- Version alignment with harness **4.0.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.7**.

## [4.0.6] - 2026-10-23

### Harness

- **The shipped dsh row opts in to caller session identity.** It now passes `mstar mcp --trust-caller-session-id` (omp's row already did), so the per-call `sessionId` selector is published on the dsh connection and an identity-bearing action — `plan progress`, `plan complete`, `workflow register/evidence/phase`, `session recover`, `workflow-note.append` — runs on the MCP surface instead of being pushed to the CLI. Before this, the dsh row did not pass the flag, so every such action refused with "requires an acquired runtime session identity" while the native surface covered only plan bind, audit report validation and execution clear. The flag stays the deployment's explicit statement that it owns the connection's trust boundary: a connection launched without it still publishes no selector and still refuses a supplied one.
- **On an opted-in connection the value is a bearer identity, and the docs say so.** `executionContextFor` turns `sessionId` into `context.caller`, the engine resolves the caller's OWN coordinator binding from it, and the optional `--expect` token is derived when omitted — so knowing a live session id is enough to act as that session. Authorization is that binding row plus the CAS token; no binding lookup, role check or CAS check is weakened. The ADR, both package READMEs, the bundle comment and the two host references state this instead of calling the value mere attribution.
- **Store-level commands are CLI-only.** Every `store.*` command (`init`, `upgrade`, `migrate`, `backup`, `activate`, `retire`, `execution.restore`, `execution.restore-preview`, `execution.export`) is no longer published on the MCP connection: they move or reshape the whole store, including `execution_sessions` rows whose `session_id` is a bearer identity on an opted-in connection, and that payload cannot be redacted without making a backup unrestorable. They are operator work against a checkout, not runtime work. MCP carries the runtime surface — plans, workflows, issues, ledger reads.
- **The identity-missing refusal and the `mstar schema` MCP requirement now name a route the caller can actually use**: `sessionId` on a `--trust-caller-session-id` connection (the shipped dsh and omp rows), `--session-id` or `MSTAR_HOST_SESSION_ID` on the CLI (dsh shells also export `DSH_SESSION_ID`, which the CLI reads), otherwise the native tool or the CLI. The shared sentence no longer claims `--expect` authorizes every command: `workflow-note.append` takes a `sessionRef` and has no `--expect` input.
- **A refusal no longer hands out a working identity.** `coordination.identity-mismatch` used to echo the ACTIVE holder's `sessionId` in its message, `current_facts`, `needed` and `details`; it now reports the holder's state and epoch only. Once the selector is published, that echo was a directly replayable input for a coordinator-scoped write.
- **engine**: add `dashboard-view`, holding the generic dashboard request layer (`dashboardFilters`, `readDashboardView`, `dashboardFailure`) that every transport shares. `queryDashboard` / `withStoreRead` are unchanged.
- **commands**: the dashboard transport keeps only its URL route table and re-exports the shared layer from the engine — no second copy of the query validation.
- **dsh**: the workflow panel renders from the control-root `store.db` authorities instead of the last model-emitted engine-status payload, and polls a new `mstar/panelSnapshot` endpoint while its tab is visible. The panel now has three tabs — 任务迭代 / 项目路线图 / 事件记录: the agents tab, its page and its projection are removed, the two event partitions are merged into one chronological flow, and a new roadmap page renders the direction, goals and milestone↔issue membership with four distinct absence states. `mstar/engineStatus` no longer answers reads; the catalog emission, `mstar/selectWorkflow` and the durable selection are unchanged. The three catalog facts no dashboard DTO carries (iteration gate, knowledge digest, resolved selection) ride the snapshot as `retained` and disclose their own build instant, separate from the store-read time. The browser supplies only the session and its workspace: the workflow, iteration and project are resolved server-side, a workspace with no harness answers its own `no-harness` state instead of a degraded read, and a cancelled request stops the host read before its next view.

- Version alignment with harness **4.0.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.6**.

## [4.0.5] - 2026-10-22

### Harness

- **dsh publishes three native tools again; every other mstar command is an MCP family action.** The native surface drops from fifteen tools to three and keeps only what the MCP route cannot do — `mstar_plan_bind` (the sole writer of the dsh-local durable `executionBinding` slot and its adoption receipt), `mstar_audit_validate` (the review-report credential scan, which no `mstar_audit` action publishes) and `mstar_execution_clear` (no shared `execution.clear` command). The twelve removed mirrors duplicated an MCP tool 1:1 and cost ~10k characters of fixed context per request; the earlier `dsh native-command-surface` fragment's named-writable set is superseded by this one. **One exception to the 1:1 claim:** the removed compound-validate mirror also published a dsh-only `repo_root` reference-existence check that `compound.validate` does not carry, so that capability has no MCP twin (it belongs to the `mstar-compound-refresh` write seam).
- **Holding an old tool name?** There is no alias and no compatibility tool, and none is planned: call the folded family instead — `mcp__mstar__mstar_<family>` with the matching `action` (the old `mstar_plan_prepare` spelling becomes `mstar_plan` + `action: "prepare"`, and so on) — and read a family's real actions and fields with `mcp__mstar__mstar_schema` (`"action": "schema"` plus `family: <name>`, or `command: <family>.<action>` for one leaf contract). Across the MCP server the same fold took `tools/list` from 113 tools / 173,340 characters of description plus input schema to 33 tools / 32,670 characters.
- **The model-facing `<mstar_engine_status>` row is one delta line.** Measured on the richest payload: 899 characters / 15 lines → 212 characters / 3 lines. It carries the selected workflow, its non-Done plans, the branch anchors and the phase-gate verdict; the residuals rollup, branch policy, spec-integration anchor, plan row scopes, knowledge digest, compass direction and agent-flow ledger are payload-only (the panel renders them) and stay readable from the engine authorities. One disclosure survives: when the issue authority could not be READ at all, the row renders a fixed `issues: unavailable (…)` line naming the cause and the recovery — failure-only, so a readable authority renders nothing and no count bump can move it, which keeps an unreadable rollup distinguishable from an empty one. The always-on system-prompt digest keeps the version, the active workflow, its non-Done plans, the branch anchors and the gate verdict, so a row-less step is never factless.
- **Skill descriptions are trigger contracts again.** All 24 `skills/*/SKILL.md` frontmatter descriptions were cut from 11,281 characters to 4,242 (longest file 932 → 198) by removing methodology summaries, phase lists and path enumerations the body already owns — every trigger word that makes a skill discoverable is kept. The dsh Agent Teams reference now also states the report budget: durable conclusions live in files, a teammate reply is status + artifact path + a short summary under ~15 lines / ~1,200 characters, because the lead re-reads every reply on every later turn of its session (measured: 110 replies / 240k characters in one session).
- **Several ACTIVE lifecycles no longer stall a session's writes.** The dsh selection resolver refused every lifecycle-scoped operation with `workflow.selection.unbound-multi-active` whenever more than one lifecycle was active and the session cwd matched several of them — the ordinary parallel-worktree case. It now resolves a new rung between the session's explicit pick and the single-entry tail: **the plan row the operation names** (`Plan Path` / `SDD dir` on an Assignment, `--plan` on a command). A plan row belongs to exactly one lifecycle, so naming it identifies its owner with no pick and no discriminating cwd. An explicit pick still outranks it, so a pick that names a lifecycle WITHOUT the requested plan row surfaces its own `lease.dispatch.plan-not-found` instead of silently switching lifecycle, and a plan id no lifecycle holds stays unresolved rather than guessed.
- **The refusal is scoped to one operation, not a session pause.** When no rung applies the error now lists the active ids and the ways to name one (`--workflow`, a plan row, a worktree) instead of declaring that writes are paused; every other operation keeps working and one session can drive several lifecycles by naming the plan on each call.
- **Agent Teams is the default delegation channel when mounted.** The host rules presented the channel as a shape filter ("one-shot Assignment → `subagent`", "not for isolated writable tracks"), so a multi-task plan with independent writable tracks was forced onto serial `subagent` dispatches even where the Team layer was loaded. Mounted Agent Teams is now the starting channel: the plan's tasks go on the board first, then one teammate per track. `subagent` is the documented fallback when the layer is absent (or for a one-off seat the board does not track), and `workflow` stays the read-only fan-out surface.
- **Parallel writable tracks are a Team workload.** A teammate is a subagent child carrying the ordinary agent toolset, so the channel's missing `cwd` field means a shared STARTING directory, not an inability to isolate. The worktree procedure still owns checkout creation (one writable seat per worktree, L2); the Lead hands each member its absolute checkout path **in the prompt** and records the repository-relative prefixes it may modify in the task's `write_scopes` — that field is workspace-relative and refuses absolute paths, so a checkout path never goes there.
- **Every execution section now follows the same channel.** The PM dispatch, SDD implement and 1–2-seat sections previously instructed one `subagent` call per Assignment regardless of the mounted profile, which contradicts a Team-mounted toolset where the direct rows are disabled; they now name the mounted channel and keep `subagent` as the direct-profile shape. The dispatch-gate table also lists the Agent Teams carriers it already covers.
- **Exactly one gated carrier per Assignment.** All four Team calls are dispatch carriers (`spawn_teammate.prompt`, `team_task_create.description`, `team_task_update.description`, `send_message.message`), and both failure directions are now closed: a board row repeating the `## Assignment` header recorded a SECOND dispatch (one that never settles, leaving a permanently unresolved duplicate), while a teammate reused on a track was steered header-free with no carrier at all — so the later task's field, lease and worktree gates never ran and nothing was recorded. The board `description` is coordination text (ids, scope, acceptance) in every case, and each task's Assignment rides exactly one carrier: the track's first task in the `spawn_teammate` prompt, every later task on that track in the `send_message` that starts it.
- **Seats are budgeted per track, not per task.** The roster is finite and has no removal operation, and a Team profile disables the direct `subagent` rows — so a "fresh teammate per task" policy exhausted the roster mid-plan and left the remaining mandatory implementation and review work undispatchable. One durable teammate now owns one writable track and is reused across that track's tasks via `send_message`; task reviewers take no seat and run as fresh-context `workflow` single seats, which keeps review isolation without touching the roster. Team width is budgeted against `maxMembers` before the first spawn, with a documented at-cap recovery instead of a ninth spawn attempt.
- **A one-seat read-only `workflow` run is a supported route.** Routing task reviews off the roster only works if the reviewer has somewhere to go: the host contract reserved `workflow` for N≥3 and a Team profile disables the direct `subagent` rows, so the promised no-roster path had no legal carrier. The contract now states that a single read-only seat may run through `workflow` when no direct delegation can carry it — the cost is one `workflow-run` node instead of a subagent card — while writable fan-out still never uses it (no per-child pre-start veto seam).
- **The single-seat template is Mode A with the canonical report payload.** The first version of the template selected `code-reviewer` Mode B by carrying `Task category: audit` (the audit executor), and returned only a verdict plus unclassified findings — which cannot express the mandatory Mode A report, and left the caller unable to persist `{SDD_DIR}/task-N-review.md` when the child cannot write. The template now selects Mode A (a non-`audit` category), takes the four Mode A inputs (task brief, implementer report, diff artifact, Global Constraints verbatim), and returns the canonical sections plus a complete `reportMarkdown` the caller persists.
- **The single-seat route now has an executable template.** Stating that a one-seat `workflow` run is supported is not enough while the canonical script reference still told callers to keep every 1–2-seat delegation on `subagent` and shipped no single-seat script — a compliant PM had no documented way to invoke the reviewer route. Added `mstar-review-single` (`dsh-workflow-scripts.md` § 4: `meta`, `args`, `script` and the verdict schema) with a per-task operator table row, and pointed the host rules at it.
- **Review/audit seats declare their round bounds, and a wave moves a member.** Every `workflow` seat template for a review or audit role now carries `Budget (review / QC seats)` and `Return shape (review / QC seats)` — `validateAssignmentFields` requires both for `qc-specialist*` / `code-reviewer` / `qa-engineer` and for any `Task category: audit`, and `workflow` has no per-child pre-start gate, so the omission used to pass silently and the seat ran unbounded. Separately, the oversized-plan recovery no longer claims a completed wave frees capacity: `maxMembers` counts created teammates and the roster is non-recyclable, so the supported move is to `reassign` an idle member to the later track and `send_message` it the new absolute checkout, branch and full Assignment (that steer is the later task's gated carrier).
- **Regression coverage.** `packages/dsh/tests/execution-read.spec.ts` pins the plan-row rung, its precedence below cwd evidence, and the unknown-plan case; `packages/dsh/tests/dispatch-gate.spec.ts` pins an SDD dispatch that resolves its lifecycle from the Assignment alone while two lifecycles are active.
- **ONE shared MCP connection; the per-agent scoped mount is gone.** The dsh bundle's `mstar-mcp` row is the whole MCP channel for the host: the plugin registers no MCP client of its own, and a subagent shares the connection its parent already has. A per-agent instance could never carry per-call arguments (a dsh gate cannot rewrite tool arguments), so it bought no capability — only one Node process per agent.
- **The control root is DECLARED, never inferred.** It resolves in one ordered rule: the launch pin (`mstar mcp --harness <absolute path>`, else a non-blank `MSTAR_HARNESS_DIR`), then the admitted call's `harness` field; `harness.scaffold` keeps its null-root bootstrap exception, the commands whose contract reads no control root (`schema`, `path.resolve`, `host.*`, `doctor`, the read-only validators) run with a null root instead of being refused, and every other call that declares no root is refused with `[mcp.control-root-unresolved]` naming the cause and the recoveries — the two launcher ones are universal, the per-call `harness` selector is tool-dependent. The launch cwd is the HOST's directory and is no longer a root candidate anywhere — adopting it would root writes on an unrelated project. A pin beats a per-call `harness`, and the invocation workspace now anchors on the root actually used, so cwd-derived paths land under the declared harness. The declared root reaches every handler as the RESOLVED harness dir, whichever launcher fact declared it, so a relative `MSTAR_HARNESS_DIR` is resolved exactly once: `harness.scaffold` creates that directory instead of re-reading the variable against the workspace anchor it derived and silently creating a second, different harness.
- **On an unpinned connection `harness` is REQUIRED** on every published tool whose root is not otherwise fixed, so a caller cannot omit the one fact the root resolution needs; a pinned connection keeps the field optional, since the pin is the default.
- **A declared root selector IS the call root, pinned or not.** On an unpinned connection every root selector a command declares reaches the resolver as that call's root — including a non-`harness` one such as `sdd.workspace`'s `controlRoot`, which the transport accepted but never forwarded, so that action refused with `mcp.control-root-unresolved` although the caller named a real root. A pinned connection still replaces `harness` with the pin and removes every other root selector, so the pin keeps deciding.
- **An omitted `harness` on a union input is reported together with the fields admission already refused**, never instead of them: the requirement is computed before the refusal is chosen, so a call that also carries a key the action does not accept learns it in the same response, not one retry later.
- **A root-free command cannot take its answer from the launch directory either.** A null root also leaves the invocation workspace at the server's launch directory, so the members that DEFAULT a path from it now require that input instead, absolutely, on a connection that declared no workspace: `harness.scaffold` (the bootstrap exception admits the null root, never an unnamed directory, so it creates nothing in the host checkout), `roles.validate`, `path.resolve`, `plugin.validate`, `audit.secret-scan` / `supply-chain`, `pr-review.seat-prompt` and `doctor`'s project scope; `pr-review.size` / `post` refuse outright, since their subject IS the checkout and `gh` would resolve the host's repository. A relative value is refused for the same reason — including a required `reportFile` (`pr-review.validate-report`, `qc.validate-report`), which would otherwise be read from the host checkout, `pr-review.tally`'s `findings` payload, which would otherwise settle a verdict about the wrong run, `pr-review.seat-prompt`'s folded-diff file and `pr-review.worktree-cleanup`'s worktree path, which would otherwise aim a delete at the host checkout. ONE refusal reports every such field, so a call that leaves two paths unnamed does not learn them one retry at a time. Every refusal names the cause and the launcher recoveries, `doctor --scope global` keeps working, and an explicitly named workspace (`mstar mcp --workspace`) or a pinned root lifts them all. The whole class is pinned at the COMMAND level by a second classification axis in `test/mcp-harness-root.test.ts`: every root-free command must appear there and is exercised through a real call. Which of its fields are path inputs is declared by hand in `pathInputs`, so a new path field added to an existing command is covered only once it is listed there.
- **The project-root commands read the DECLARED workspace.** `doctor`'s project scope and `plugin.validate` resolve the project around `context.cwd`, so an MCP server launched with `--workspace` (or pinned to a root, whose parent anchors the workspace) diagnoses and validates THAT checkout instead of the host's process directory. A relative `--root` resolves against the same workspace. The CLI is unchanged: its `context.cwd` is where the operator ran.
- **A validator's relative path argument belongs to the DECLARED workspace.** `review.seats` and `worktree.qc-alignment` read their assignment files through the invocation workspace instead of the process's own directory, and every other path the validation family resolves (`lint`, `skill.lint`, `roles.validate`, `design-md.validate`, `compound.validate`, `dispatch.validate`, `qc.validate-report`) is discovered from that same workspace: `mstar mcp --workspace /caller` now reads `/caller`'s files instead of the host checkout's. On a connection that declared no workspace EVERY path input this family reads is declared once for the family and must be absolute: the two assignment inputs, `lint`'s target, `design-md.validate`'s directory, `skill.lint`'s skill directory and `dispatch.validate`'s assignment file all refuse a relative value with the cause and the launcher recoveries, in the same refusal shape as the other launch-directory members. ONE declaration (`pathInputs`) lists those path inputs and is applied once before any handler branch, so every listed input is checked there and none is reachable only inside a branch; a new path field must be added to that table, and the CLI is unchanged (its invocation directory is where the operator ran).
- **The unpinned requirement follows the DECLARED root selector.** With no declared root, the selector a command publishes as its root is REQUIRED, whichever field name it uses: `harness` for most commands and `controlRoot` for `sdd.workspace`, which previously advertised a field as optional that the resolver refused to do without. `tools/list` and admission now agree with the enforcement, and a pinned connection keeps the selector optional because the pin is the default.
- **An operation TARGET is an explicit input too.** `store.execution.export` / `restore-preview` / `restore` require an absolute `harness` naming the store they read or restore, and `path.resolve` requires its start `path` when the connection declared no root: neither is discovered from the launch directory, so an omitted target can no longer read — or, for `restore`, write — the host checkout's own store. `harness` is published as a REQUIRED field on every route, so CLI help, `schema` and the MCP tool contract agree with the enforcement instead of advertising a call that can only refuse. Both refusals name the field and the recovery.
- **The MCP-only identity wiring is retired from the CLI (`mstar mcp`).** `--identity-env`, the declared-identity lock, selector stripping and the connection-wide default session id are all gone. The connection carries no identity and by default accepts none from a caller either: a call that supplies `sessionId` is refused with `mcp.caller-identity-unavailable`, and only an explicit launch opt-in (`mstar mcp --trust-caller-session-id`, OFF in the shipped row) publishes the selector. That refusal is aggregated with the call's other input diagnostics, so one response reports every problem. An operation that NEEDS a session identity runs on the dsh native command surface, where it comes from `exec.agent.id`, or through the CLI — the native tools cover plan bind, audit report validation and execution clear only, so plan prepare/progress/complete are CLI-only today.
- **The host leaf-seat guard reads the folded tool name, never a separator count.** The connection's server name is deployment-owned: it may contain `__`, and `dsh-mcp-client` rewrites a folded name that needs a character replaced or is over its 64-character limit into `<51-char prefix>_<12 hex of the identity hash>`. The guard matches the known mstar family tools instead of splitting on the last separator, so a leaf calling `plan.complete` / `workflow.evidence` on the shared row is refused whatever that row is named — instead of the refusal depending on a `--seat` the shared row does not carry. A truncated name cannot be attributed at all, so a seat-shaped action on one is refused as well (`leaf-seat.unattributed-tool`), naming the recovery: run the operation from the non-leaf coordinating session, and name the row's `serverName` so the folded names stay attributable.
- Updated `packages/dsh/README.md` (+ `.zh.md`, `bundle/README.md`) and `skills/mstar-host/references/dsh.md` to describe the shipped surface.
- **The dsh artifact no longer peer-depends on the unpublished `@mstar-harness/commands`.** That package is `private` and the release workflow never publishes it, so an installed `@mstar-harness/dsh` resolved a peer that could not exist and the plugin failed at ESM instantiation — before `apply` ran, with no recovery route. It is now a build-time workspace `devDependency` that `bun build` inlines (the build script builds it first, as the CLI build already did); the only `@mstar-harness/*` peer left is the published `@mstar-harness/engine`. The bundled entry grows from 0.31 MB / 37 modules to 1.51 MB / 133 modules. Verified by packing the package and importing it in a clean project that has no mstar packages: `import('@mstar-harness/dsh')` returns its 28 exports with `@mstar-harness/commands` absent, and `packages/dsh/tests/peer-deps.spec.ts` now refuses a peer on any private workspace package.

- Version alignment with harness **4.0.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.5**.

## [4.0.4] - 2026-10-20

### Harness

- **A native `plan bind` with an explicit `harness` adopts into THAT harness.** The durable execution-binding slot and the engine resume now resolve from the harness the bind itself selected (the explicit per-call `harness` when present, the workspace harness otherwise), so a bind naming a different control root no longer leaves its coordinator seat in one store and its binding slot in another — ledger attribution reads the root the bind actually committed in.
- **Agent-flow settle/continuation pairing is call-scoped.** The durable dispatch, settle, and continuation ledger rows carry the live tool-call id at write time, and the panel projection pairs on the exact `(agent, role, planId, taskId, callId)` identity, so two concurrent same-identity dispatches each keep their own settle and continuation attribution instead of the later dispatch absorbing the earlier call's continuation.
- **The exported agent-flow event union includes `continuation`.** `AgentFlowView.events` now carries the nonterminal `continuation` member (`state` / `reason` / `callId`) as a typed union element, the internal `as AgentFlowView` escape is removed, and typed consumers narrow per kind instead of casting.
- **A team member's early `subagent/end` is buffered even before any pairing write exists.** The end-buffer admission is roster-gated rather than pairing-map-gated, so a teammate whose initial turn settles before the first spawn pairing write is reconciled and settled by that write instead of silently dropped.
- **The mstar-audit fan-out stays inside the child pool.** The workflow-based audit template fired all nine category seats in a single `parallel()` barrier, which the host subagent pool (8 active by default, over-cap activations hard-rejected) exceeds on hosts where the `workflow` tool's own `min(16, cores - 2)` concurrency is larger. The template now launches seats in sequential chunks of `Math.min(8, categories.length)`, keeping in-flight children ≤ 8 on any host; the returned envelope preserves the original category order.
- **A `subagent` activation return is now "started, not settled".** The agent-flow ledger settled a dispatch `ok` the moment the activation call returned — 61–268 ms after dispatch, long before the child did any work. The real settle now follows the child's completion through the existing stop-reason mapping, and an activation whose child end never arrives stays open instead of being falsely settled.
- **dsh delegation channels are capability-based, not `subagent`-only.** The engine `ToolSignal` vocabulary and the CLI `host.detect` token list accept the official Agent Teams carriers (`spawn_teammate`, `team_task_create`) next to `subagent`/`subagent_fork`, and `detectHost` reports `dsh` for any of them. Detection order is unchanged (cursor → opencode → omp → dsh → kimi → zcode → codex); the dsh row only gains accepted tokens, and every other row's verdicts stay identical.
- **The dispatch gate covers the Agent Teams tools.** A separate `TEAM_DISPATCH_TOOLS` map (fixed names, no new Config key) resolves each carrier's Assignment text — `spawn_teammate.prompt`, `team_task_create.description`, `team_task_update.description`, `send_message.message` — and routes it through the SAME gate core (shape guard, one hard resolution, advisory/veto vocabulary, lease + worktree + anti-recursion checks) as `subagent`. `DEFAULT_DISPATCH_TOOLS` stays exactly `['subagent','subagent_fork']`. The team branch is terminal for the names it owns, so a deployment that also lists a team name in `Config.dispatchTools` gets ONE decision and ONE ledger row per call, not two. Non-Assignment coordination text, a missing carrier (a status-only `team_task_update`) and a non-string/empty carrier stay silent pass-throughs. A renamed team tool stays out of reach until its fixed name is added (same documented caveat as renamed subagent instances).
- **The agent-flow ledger records team dispatches without a false settle.** A team carrier that produced a dispatch row is never settled at tool return: `spawn_teammate` returns once the member is created, `send_message` only means inbox acceptance, and task-board writes are not delegation completions. The member's own turn is the completion: the roster read resolves the model-facing member name to its child session and the verified `subagent/end` settlement records the mapped outcome (`completed → ok`, `aborted`/`refusal → denied`, `error`/`max-tokens → error`). Every other shape records an explicit `kind: 'continuation'`, `state: 'unresolved'` durable marker instead of a fabricated `ok`. The call pairing key now carries the tool name as well as the session, so a later non-gated call whose per-message id collides can never settle a team dispatch; every team post-execute consumes its entry (bounded state), the member-child map is capped with an explicit marker on eviction, and team calls reserve no call-window catalog slot. With the experimental team service absent, team tools record nothing at all and nothing throws.
- **Documentation**: `skills/mstar-host/references/dsh.md` now describes each delegation channel's shape and the corrected concurrency paragraph (no `run_in_background` requirement), and the new `skills/mstar-host/references/dsh-agent-teams.md` records the team protocol (roster naming, plan-row ⇄ task mirroring, wake discipline, capacity, creation-failure handling).
- **Upgrade notes**: no Config, state or session-format change; an installation without the experimental Agent Teams bundle behaves exactly as before (team-specific paths are optional and degrade to no-ops), and the subagent gate/ledger paths are unchanged. The unresolved-continuation marker is a durable ledger row only — the panel and model views keep their existing event kinds in this change.
- **dsh gains native writable mstar command tools.** The named writable set — `mstar_plan_bind`, `mstar_plan_prepare`, `mstar_plan_progress`, `mstar_plan_complete`, `mstar_workflow_register`, `mstar_issue_add`, `mstar_issue_close` — registers as dsh tools: each calls the shared `@mstar-harness/commands` implementation in-process through its programmatic entry (the same admission + execution path the CLI uses), injects the caller identity from `exec.agent.id` (a session id argument is stripped before admission, so identity is never model-choosable), and surfaces engine refusal envelopes verbatim. No shell anywhere in the path: `executeCommand` runs in-process and the injected effects carry refusing stubs, so a process/dashboard/browser-taking command refuses by construction.
- **A successful native `plan bind` adopts the durable execution binding.** Both bind arms persist the canonical binding slot (the reference must name the carrying session, the engine resume succeeds before any write, and foreign/copied/stale references are refused with the engine's own code verbatim), so workflow-ledger attribution works with no slash command; the user's workflow selection and exclusion floor are preserved.
- **One scoped MCP mount per agent on dsh.** Every non-leaf agent gets its own scoped `@deepseek-ai/dsh-mcp-client` instance whose stdio child carries `MSTAR_HOST_SESSION_ID = agent.id`, so each agent's MCP tool calls are attributed to its own session id and a subagent never inherits the parent's id. The identity attribution costs one stdio child process per non-leaf agent (linear in concurrent non-leaf agents, restarted on HMR reload); leaf seats and deployments without the MCP client pay nothing, and such deployments keep the single shared bundle row. The mount base is the deployment's MStar row selected by the row's OWN identity — the bundle row id, else the MStar server identity in its config (`serverName`, or the `@mstar-harness/cli … mcp` launch args) — never by the MCP client package name alone, because a profile may enable another `dsh-mcp-client` row for a different server ahead of it; when no row is identifiably the MStar row the shipped-row mirror is the base, never another server's row.
- **The `/mstar-execution` slash command is removed — the native path replaces it.** An operator binds with the native `mstar_plan_bind` tool (adoption happens automatically on success) and clears with the new `mstar_execution_clear` tool, which takes no parameters, derives its identity from `exec.agent.id`, preserves the user selection, and refuses with the named `no clearable execution binding` error when there is nothing to clear. The removed command's `run` arm has no native replacement in this change: coordinator sessions launch through the engine's own `session run` path instead.
- **Fast team members no longer lose their settle row.** A teammate whose first turn finishes before the spawn call's post-execute runs used to have its `subagent/end` dropped (the pairing map was not populated yet), leaving the dispatch without an outcome until capacity eviction. Unmatched team-child endings now land in a bounded LRU buffer (`1024`, independent of the pairing-map bound) and the spawn pairing reconciles against it first: a buffered end settles the dispatch through the normal stop-reason mapping (`completed → ok`, `aborted`/`refusal → denied`, `error`/`max-tokens → error`), and eviction records the child id with an explicit no-settle-fabricated warn instead of a fabricated row. Non-team children never enter the buffer; without the experimental team service nothing buffers and nothing throws.
- **Coordination writes no longer render as phantom running work.** Assignment-shaped `team_task_create` / `team_task_update` / `send_message` dispatches always recorded an explicit `continuation`/`unresolved` row, but the panel projected any dispatch without a paired settle as `running`. The row is now projected: an entity whose latest fact is the unresolved continuation renders a distinct `unresolved` state (grey legend entry, excluded from the executing count), the event log shows the row's reason, and a dispatch with no events after it stays honestly `running`. The shared wire view keeps its existing event vocabulary (a contained cast at the read boundary; extending `AgentFlowEventView` is deliberate follow-up work).
- The bundled mstar slash-command registration fails loud when the packaged `harness-commands/` mirror is missing: the plugin boot now logs an ERROR naming the expected mirror path and the recovery (`bun run dsh:bundle-assets`) instead of silently registering nothing.

- Version alignment with harness **4.0.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.4**.

## [4.0.3] - 2026-10-18

### Harness

- **dsh engine-status row**: the model-facing `<mstar_engine_status>` block no longer repeats the **watermark trio** — it renders only the iteration phase gate and the workspace-state digest. `mstar version:` / `harness dir:` / `enforcement:` stay in the persisted payload (the panel meta dock renders version + harness dir; enforcement stays in the state section) and stay model-visible once in the always-on system prompt (`mstar:engine-status` digest + `mstar:harness-rules`), so the row is now a projection of the payload rather than a byte-identical render.
- Emission is **change-driven instead of per-turn**: the row is appended on the first emission for a session+workspace and then only when its rendered text or the panel-relevant payload projection changes, so an unchanged session no longer accumulates an identical copy on every turn's first step. The projection excludes the store revision, which the emission's own write advances.
- A workspace with **no resolved `{HARNESS_DIR}` composes no row** (after the watermark removal it would be an empty wrapper).
- **Watermark fallback:** a host composition without `dsh-system-prompt` registers neither prompt section, so the row re-renders the watermark trio (`mstar version:` / `harness dir:` / `enforcement:`) there — the version, harness dir and enforcement facts stay in the model's context in that composition too. The default composition (a system prompt is present) keeps the watermark in the prompt only.
- The no-active-lifecycle message no longer points at the retired `status.json` root: it names the cause and the real recovery commands (`mstar workflow register` for a plan, `mstar iteration register` for an iteration), and the row's `leases` line became `row scope` — each plan row's own recorded worktree + branch, a scope rather than an ownership claim.
- Documented the resulting panel semantics: the stored emission is the last payload the model saw, so its freshness footer `turn` / `at` mean *last emission*; after host-side context compaction the row is not periodically re-anchored until the next change (the system-prompt digest still carries the version, the active workflow and its plans).
- **`dsh-llm-fallbacks` pin bumped `0.6.6` → `0.6.7`**: the two hand-written literals move together — the `@mstar-harness/dsh` devDependency (`packages/dsh/package.json`) and the CLI install-spec constant (`packages/cli/package.json` → `mstar.dshLlmFallbacks`, read by `init` / `doctor --target dsh`) — and the lock re-resolves the row to `0.6.7` with the registry integrity for that version. `0.6.7` keeps the same peer set as `0.6.6` (the `^0.2.1-rc.2` dsh cohort, `@deepseek-ai/cordis` `^4.0.5`, `@deepseek-ai/schemastery` `^3.18.5`, `react` `^18.2.0`), so the workspace peer line already matches it; its only service-surface change is additive (a dispatch-role getter plus role-projection exports), none of it consumed by mstar — the structural mirror and its real → view type gate need no change. Nothing upgrades an already-installed host: `doctor --target dsh` reports an older row `drifted` until `init --target dsh` re-adds the pinned spec. Workspace verification: `tests/peer-deps.spec.ts` 7 pass, the `fallbacks-*` suites 53 pass (60 tests across the scoped 7-file set, zero skips), and both type gates (`typecheck:src` and `typecheck:tests`) exit clean.
- `@mstar-harness/dsh` now ships a package-root **plugin icon** (`icon.svg`: the Morning Star brand star, tile dropped, on dsh's 36px artwork canvas), so the dsh **Plugins page** renders the Morning Star mark on the package card and its component rows instead of the generic plugin glyph.
- Declared `icon` in the package manifest and added `icon.svg` to the published `files` list; the icon is faceted gold so one asset reads on both the light and dark plugin surfaces.
- `@mstar-harness/dsh` now ships `locale/en.json` + `locale/zh.json`, so the dsh **Plugins page** shows the plugin's localized title and description instead of the raw package name and the long npm description.
- Declared the `./locale/*.json` subpath export and added `locale` to the published `files` list (the same shape as `dsh-advisor` and `dsh-llm-fallbacks`).
- **dsh plugin**: the engine-status catalog row now emits the producer-owned `{ kind: 'mstar-engine', form: 'catalog' }` source instead of the retired `{ kind: 'plugin', plugin: 'mstar-engine' }` wrapper. dsh session-format V4 refuses that wrapper at message admission (`format v4 message requires a producer-owned source kind`), so every composed step failed to persist; the panel anchor reader now accepts the V3→V4-migrated legacy kinds (`plugin:mstar-engine` and `plugin:mstar-engine-status`), keeping existing sessions anchored.
- Added a regression test that runs the real composed row through dsh's V4 row admission, and proves that admission refuses the retired wrapper.

- Version alignment with harness **4.0.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.3**.

## [4.0.2] - 2026-10-18

### Changed

- **`dsh-llm-fallbacks` pin bumped `0.6.5` → `0.6.6`**: the two hand-written literals move together — the `@mstar-harness/dsh` devDependency (`packages/dsh/package.json`) and the CLI install-spec constant (`packages/cli/package.json` → `mstar.dshLlmFallbacks`, read by `init` / `doctor --target dsh`) — and the lock re-resolves the row to `0.6.6`. `0.6.6` requires a `^0.2.1-rc.2` host, so the pin completes only on that cohort line: the lock still carries the older transitive `@deepseek-ai/dsh-client-ui-plugin-manager@0.2.0-rc.2` copy (with nested `dsh-timeout` / `dsh-typert-protocol` / `dsh-brand` at `0.2.0-rc.2`), because `packages/dsh` declares no direct peer for that name. Nothing upgrades an already-installed host: `doctor --target dsh` reports the older row `drifted` until `init --target dsh` re-adds the pinned spec. Workspace verification covers the direct pinned row and the peer/type gates: `tests/peer-deps.spec.ts` 7 pass, the `fallbacks-*` suites 53 pass, and both `typecheck` gates (`typecheck:src` and `typecheck:tests`) exit clean.
- Upgraded the `@deepseek-ai/dsh-*` peer cohort to `^0.2.1-rc.1` (corridor `dsh-v0.2.0-rc.2` → `dsh-v0.2.1-rc.1`, rolling up alpha.1–alpha.5: custom plugin index, Agent-create-plugin entry, on-demand official bundles, experimental Mods/DevTools/COT-translation/worktrees, secret masking, Web DeepSeek login, `engines.dsh` compatibility preference, Slot `conversation.input.model.label`; dropped the peer on the removed `@deepseek-ai/dsh-invariants`, added `@deepseek-ai/dsh-agent-preset-registry`). Session format v4 unchanged.
- **dsh plugin — role identity now rides agent presets**: dsh 0.2.1 removed `SubagentStartRequest.persona` and the `start`/`startContinuable` pair (`startActivation` is the one start surface; `tool-subagent` rejects a `persona` config and points at a preset). A role-matched delegation therefore SELECTS a deployed agent preset (`SubagentStartRequest.agentPreset`) — `Config.rolePersonas` (role → persona text) is replaced by `Config.rolePresets` (role → preset id), and the deployment declares one complete preset per role (mounting `@deepseek-ai/dsh-persona` for its identity) since a preset owns the child's whole composition. Selection is capability-gated (independent-selection providers only) and skipped, with one debug log, when the composition mounts no `agentPresets` registry; configured ids are validated once per apply.
- The `@mstar-harness/dsh/invariant` companion stays a documented no-op: upstream removed the `invariants` service and the `./invariant` convention, so the entry is now a loadable no-op that requires no host service.
- Upgraded the `@deepseek-ai/dsh-*` peer cohort to `^0.2.1-rc.2` (corridor `dsh-v0.2.1-rc.1` → `dsh-v0.2.1-rc.2`: DeepSeek Search/Fetch web-search settings UI; Flash-1017 temporary model-label badge package; cohort pin). Session format v4 unchanged.
- Review output now lives in a dedicated **`{REVIEW_DIR}`** tree (default `{HARNESS_DIR}/reviews/`, `.mstarc` `review_dir` aware) with run-scoped directory names — `<date>-codebase-<level>-<round>`, `<date>-pr<N>`, `<date>-branch-<slug>`, `<date>-diff-<short-sha>`; `reviewRunDirName` / `resolveReviewRunDir` / `resolveReviewDir` are exported and `harness scaffold` creates `reviews/`.
- **The codebase audit writes a review report, not plans**: `scaffoldAuditReport` writes `<reviewsDir>/<date>-codebase-<level>-<round>/README.md` (same finding gates; the README drops the plan execution-order block). `mstar audit scaffold` gains `--level` / `--round` / `--reviews-dir` / `--dir`, and the `promote` verb of the `mstar audit` family — with `scaffoldAuditPlan`, the plan-Status-block validators and the plan-list helper — is **removed**. The audit seam now scans markdown under `{REVIEW_DIR}` with the credential scan as its only validator.
- **PR review reports and evidence move to `{REVIEW_DIR}/<date>-pr<N>/`**: `prReviewReportPath` takes `reviewsDir` instead of `reportsDir`, and `mstar pr-review report-path` takes an optional `--reviews-dir` defaulting to the resolved `{REVIEW_DIR}`; the dsh `mstar-pr-seats` `reportsDir` argument is that same review run directory.
- Updated the audit/review skills, the slash commands, `docs/commands.md` + `docs/runtime-reference.md` and the plan-lifecycle references: no plan files, no promotion producer, no plan-quality-bar citation on the review surface.
- `mstar path resolve` also reports `reviewDir`, and the conventions skill records that a directory key declared outside `{HARNESS_DIR}` (e.g. `review_dir=process/reviews`) is not covered by the canonical ignore snippet.

- Version alignment with harness **4.0.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.2**.

## [4.0.1] - 2026-10-16

### Changed

- Version alignment with harness **4.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.1**.

## [4.0.0] - 2026-10-15

### Harness

- The **omp gate hook now fails closed**: an unexpected error inside a gate returns an explicit deny envelope (gate name + error summary) instead of `undefined`, which the host read as allow; envelope-construction failures rethrow (#443).
- **dsh `workflow-policy` gains direct decision tests**: allowlist normalization/boundaries, mode behaviors, unknown-name handling, ask-cache hit/miss and key normalization, and uncovered-plan precedence, with mutation-bite proof (#444).
- The **codex agent installer caps retained backups** at the 3 newest per target (mtime-ordered, best-effort pruning that cannot fail an install) (#448, partial — engine receipts/ledger retention remains open).
- **Projection reads skip the rewrite when nothing changed**: an unchanged generation fingerprint with intact published rows performs no SQL write; changed inputs render byte-identical legacy output; deleted/corrupt published rows are rebuilt (#449).
- The **loopback dashboard now requires a per-launch random token**: the CLI prints the tokenized URL once, valid tokens set an HttpOnly SameSite=Strict cookie for in-page requests, missing/wrong tokens get a state-free 403; Host/Origin checks unchanged (#450).
- **Removed the dead `judgment review-advice` command** end to end (registration, family, CLI adapter/tests, docs, skill routing). It could never succeed — its only production call passed a null evaluator channel, which the runtime refuses before reading any input. The shadow evaluation path in `packages/judgment` is unchanged. The sandbox calibration worker (`scripts/evaluate.ts`) was migrated off the removed CLI spawn: it now imports the built judgment API bundle and submits via `connectEvaluatorChannel` in the same sandbox/supervisor flow (#440).
- **`hooks/session-context.mjs` is now a bundled artifact**: its source moved to `hooks/src/session-context.ts` and is built through the ZCode hooks builder (engine inlined), so the SessionStart hook runs standalone without `node_modules`; the fail-soft unavailable-authority diagnostic is preserved and covered by a bare-copy smoke test (#446).
- **Gate path resolution is single-sourced in the engine** (`host-gate-paths.ts`) and adopted by all five enforcement sites (opencode v1, opencode-v2, omp, dsh, ZCode write gate): symlink chains are followed to the real landing path with an 8-hop fail-close bound — v1/omp/dsh/ZCode upgrade from one-hop resolution, closing the alias-bypass class fixed in opencode-v2 during batch 1. Each host keeps its own refusal envelope (#442).
- Added the `/amazing-test-audit` entry (Codex/dsh project command installation included) and the `mstar-audit` test-suite deep method `references/test-audit.md` — value bar, authoring gate, junk-pattern sweep, retention bar, per-candidate evidence, discovery lanes, and whole-subsystem campaign (per-test R/F/C/D ledger); wired into SKILL.md variant dispatch, playbook § 4, and the full-audit scope variants.
- Added the four canonical audit command definitions with bounded scaffold/promotion writes and the existing secret and supply-chain scanners.
- Routed the audit CLI identities through the shared command definitions and added fixture-backed family coverage.
- **Test-authoring audit check:** codebase, test-suite and PR reviews now report incidental, source-shape, wiring or environment-constant assertions with the conclusion “delete, or replace with a product-behaviour assertion”. Aligned implementer and reviewer contracts include the four PR #280 counter-examples while preserving product-behaviour assertions and fails-first regression defences; rejected assertions are never renamed or re-pinned.
- **PR-review score is now a diminishing-deduction score with bands.** `computePrTally` deducts per finding within a class — must-fix 45 then 15 each additional; should-fix `max(12 − 3·(n−1), 2)` → 12,9,6,3,2,2…; nit 2 then 1 each (class cap 8); unverified 5 each (class cap 15) — floors `score_pct` at 0, and annotates the result with a **score band**: `mergeable` ≥ 90 · `good` 80–89 · `pass` 60–79 · `fail` < 60. Verdict derivation is unchanged (count-driven, 3 tokens) and score/band never override it. New engine exports `PrScoreBand` / `PR_SCORE_BANDS` / `scoreBand()`; `PrTallyResult` gains `band`.
- The chat display header is now `{verdict} · {score_pct}% ({band})`, and the posted report's Verdict heading reads `· Score <score_pct>% (<band>)` — the derived number is labeled **Score** (the per-finding `- **Confidence**:` evidence field is a different concept and stays unchanged).
- `mstar pr-review validate-report` recomputes `score_pct` from the same locked schedule (no second formula), and `mstar.review/v1` envelopes accept an optional `tally.band` — absent stays valid, present must be a valid band token. The envelope payload schema/help advertises those tokens, and `MstarReviewV1.tally` uses a band-optional envelope tally shape (`MstarReviewTally`) so legacy band-less envelopes still typecheck.
- Updated `mstar-audit/references/pr-review.md` (deduction schedule table, band definition, worked-example check table, display contract), `commands/amazing-pr-review.md` and `docs/commands.md`.
- Bulk dev-dependency refresh merging dependabot PRs #455–#460 into one change: GitHub Actions version bumps, @types/node 26, js-yaml 5, vitest 5, katex 0.19, shiki/@shikijs/langs 4.5, `@modelcontextprotocol/client` 2.3.1, simple-icons 16.34, `use-sync-external-store` 1.7, and the `dsh-llm-fallbacks` 0.6.5 pin synced into the engine constant.
- Type checking and declaration emit now run on TypeScript 7 (tsgo); the four AST-based lint scanners keep parsing with TypeScript 5 through the new `typescript5` alias until tsgo ships a `createSourceFile`-style parsing API.
- Renamed the Chinese brand copy to **晨星** across the docs, skill descriptions, host reference, marketplace `zh-CN` display names and the dsh panel locale value.
- Dropped the parenthetical Chinese gloss from the English plugin `longDescription` fields and the package READMEs — `Morning Star …` now reads directly, with no `(晨星)` substitute. The root README pair keeps the bilingual brand line (`Morning Star (晨星)`), so both languages change in the same set.
- **Runtime-facing READMEs.** README.md and README_CN.md are rewritten for people running the harness with their own coding tools: plain-language positioning and use cases, a condensed install/verify surface covering all seven hosts, the three entry shapes (single task, iteration, audit/review/verification), the delivery workflow as one Mermaid diagram per language, and a help-driven CLI section (`--help` lists a command's inputs, including issue payload fields with requiredness and type; a usage refusal names the problem, the help route, and the recovery).
- **Product identity restored.** Both READMEs carry the original subtitle (`Harness Workflow Engine · Agent Plugin`) and the full badge set — CI, license, version, last commit, dshfind, Greptile, and the four npm download badges.
- **Role overview retained.** Both READMEs keep the original role table followed by a short explanation of how the PM dispatches work; the Markdown customization wording is removed.
- **Workflow diagram.** The numbered workflow list is replaced by one Mermaid diagram per README: plan → implementation → independent review → acceptance with rework loops → iteration repetition → PR checks and review corrections → merge-ready → explicitly authorized merge → verified merge and post-merge close, with scope notes for the hotfix/inline and report-only routes.
- **Dashboard and MCP sections.** Both READMEs gain dedicated Dashboard and MCP sections — what the user sees or does, plus a minimal startup example — which replace the duplicate dashboard/MCP bullets in the command-line section.
- **Reference split.** Component, storage, CLI-contract, report, and enforcement detail moved off the homepage into the new docs/runtime-reference.md — detailed role/skill references and MCP host-integration material live there too, while the role overview and a short user-facing MCP introduction stay on the README — and INSTALL.md's report link now points at its Offline report draft anchor.
- **Install facts corrected.** omp installs only when its CLI is present; `init` defaults to `--scope project` with host-specific surfaces (dsh's profile is machine-global; Codex's global scope skips the command skills); the runtime reference documents all seven host MCP launch configurations, including the shipped dsh Cordis row loaded through the `@deepseek-ai/dsh-mcp-client` bridge plugin, and iteration wording follows the Phase 2–6 lifecycle.
- **Simpler README installation entry.** The English and Chinese installation sections now start directly with the host table. A **Node.js 24+** badge links to the full prerequisites in `INSTALL.md`; existing badges are retained, and MCP prerequisite links point to the same reference. Runtime requirements are unchanged.
- Recorded the repository's CLI-usage rule in `AGENTS.md`: run this checkout's own build (`bun run --cwd packages/cli build`, then `packages/cli/dist/mstar-harness.js`) rather than a globally installed `mstar`/`mstar-harness`. A global install is the released package for other projects — linking this checkout into it makes those projects run unreleased code, and invoking the global copy here runs a released CLI against unreleased engine behavior.
- Added two **prose-hygiene rules** to `mstar-compound`'s knowledge-document quality gate: durable bodies state the rule and the outcome, not the authoring date (timestamps belong to the frontmatter `date` / `last_updated` schema fields), and citations use repo-relative paths or `{HARNESS_DIR}`-style symbols rather than machine-local absolute paths.
- Reinforces the existing `CONCEPTS.md` rule (no status/date/owner fields) at the compound write path.
- **Guard 8** validates links and heading anchors across tracked Markdown, using the canonical `github-slugger` behavior to resolve heading fragments.
- Same-file fragments such as `#section-name` are checked against their source document.
- **`drift-lint` gate clean**: dashboard file-header comments rewritten to behaviour-only prose — tracked text carries no local plan/iteration ids (14 provenance citations cleared; the scan reports 0).
- Restored the product name in both README titles: the H1 pair reads `Morning Star` again instead of `Morning Star (晨星)`. The Chinese brand name stays in the Chinese page's lead line, and the two one-line edits keep the README pair size-mirrored.
- Ignored transient **Bun cache output** (`/Library/Caches/bun/`) at the repository root so session-environment cache dumps no longer dirty worktree `git status` or block clean-worktree gates.
- **`validate` gate repaired**: the engine builds and typechecks again — the duplicate root `Severity` re-export (core vs issue vocabularies) is resolved to the canonical core path, and the undefined-narrowing / matcher-overload errors in the engine tests and `initializeStore` are fixed with no runtime semantics change. `packages/cli` `typecheck:src` now regenerates the gitignored dashboard asset module first (`scripts/build-web.ts`; deterministic, round-trip-verified), so a fresh checkout typechecks without a full build.
- Removed the unused tracked root `specs/` directory: `{SPECS_DIR}` resolution picks `{HARNESS_DIR}/specs/` first, so the root copy was shadowed, shipped in no package, and referenced nowhere.
- Removed the `MSTAR_STORE_TEST_RUNNER` environment gate from the workflow-ledger test drain; tests now invoke the explicit drain without production behavior being selectable through the process environment.
- Rebound background job settlement to the pinned `@deepseek-ai/dsh-jobs` `JobRegistry.events.subscribe` lifecycle API. Terminal `settled` events carry the job projection used to pair background dispatches; the obsolete `onJobDone` call was removed.
- **Hashes are provenance, not gates.** Remove content-hash and canonical-serialized equality refusals across prepared documents, submitted evidence, workflow/catalog/roadmap operations, migration/coverage/activation, recovery and stored schema records. Ordinary document edits no longer require restoration, adoption, resealing or re-signing; recorded digests remain historical information.
- **Keep real constraints.** Same-operation-id/different-request replay conflicts, current semantic scope/owner/QA/state/path requirements, numeric revision and execution-token constraints, and actual Git delivery facts remain. Remove obsolete byte-version, manifest/coverage hash and restore-loss digest admission inputs without adding bypass or replacement-seal protocols.
- Align canonical CLI/workflow/evidence guidance and add four targeted routing scenarios with semantic negative controls; generated host assets continue to derive from canonical sources.
- Accept equivalent session-reference and execution-token key JSON without byte canonicalization. Preserve interrupted ledger tails instead of truncating or refusing them, and retire only reviewed index rows while preserving added rows and narrative content.
- Add a bounded architecture check for hash, raw-byte and canonical-equality refusals/assertions, with operation-id lookup evidence required for each replay exception.
- Remove persist --expect-version, Prepare recovery/amendment byte-version inputs and store execution restore --accept-loss-digest. Removed extra-primary launch admission is not replaced by another seal.
- Restore compares authorized loss row identities/revisions and operation IDs, inventories and installs one private backup image, and retains fresh pre-restore safety backups. Re-preview is needed only for newly endangered work or authority generations, never for a changed digest.
- Legacy migration derives current source data under its root lock, preserving workflow/plan membership and current coordinator ownership. Deleted launch reservations have no replay/repair successor.
- State `persist write` replacement semantics in help, update obsolete hash/CAS expectations in consumer tests, and escape non-ASCII code literals for bundled CLI execution.
- Validate recovery-point paths before staging the image so missing/unreadable points return typed refusals with public backup/preview recovery. Rebuild the committed ZCode hook bundle from the current engine.
- Keep the retained ledger descriptor open through commit so inode reuse cannot mask a replaced destination; clear stale migration `ended_at` fields while preserving authored notes. Keep actor-only mutation scenarios independently isolated instead of grouping thirteen CLI processes under one timeout.
- Execution authority lives in store.db: ordinary primary-coordinator prepare/progress/complete and workflow transitions use atomic SQLite transactions, CAS and receipts; per-row PM identity/transfer/execution-lease admission is removed.
- Registration atomically publishes catalog delta, ordinary workflow/row metadata, root membership and receipt. Catalog edits do not silently relocate registered plan pointers; no sealed Assignment is required.
- Added the authoritative execution read route: workflow/plan state is read from the store in one read transaction, and a missing, staged, corrupt or busy authority refuses (`execution.consumer-not-ready`) instead of degrading to leftover root/snapshot JSON, newest-workflow guessing or dashboard projections. While the authority is active the retired file writes are refused at every entry boundary.
- Replaced the staged execution migration preview/apply/activate/retire/abort protocol with the single static `mstar store upgrade --operator <name>` path: it opens or creates the store, imports recognizable stopped-workspace state and activates authority in one run, leaving skipped source bytes in place. Standalone backups freeze the file-native bodies a SQLite copy does not carry (ledgers, identity index, cursors, history chunks, selection body) together with their accepted-record identities.
- Completion is witnessed by a sealed Git proof instead of refs alone (checkout/git/common-dir identity, `HEAD` and its refs, the index, every tracked path's content and mode, the directory listings a new untracked path changes, merge/rebase sentinels, the object inventory). It is re-read from the filesystem with no child process and no await immediately before the completion transaction, so a worktree, index, untracked or object-store change inside that window refuses without a `Done`, a receipt or a released lease.
- Added the execution coverage substrate: a closed 18-surface inventory with a byte codec per surface, and a validator that recomputes coverage from the retained bytes — hashing every named witness and deriving each result hash from what the bytes say — so an invented result, a changed byte, a borrowed or unpinned witness, a foreign workflow identity or a mislabelled capability refuses as `execution.coverage-incomplete`.
- An injected `ArtifactStore` (`setArtifactStore` / `--store` / `MSTAR_STORE_MODULE`) is served behind a guard that refuses the root register, a workflow snapshot and their `json` aliases while the canonical control root's authority is active; the control root is resolved from the process, never from the injector's own claim.
- Updated `mstar-artifacts` `references/status-and-residuals.md`: the transport split (active DB authority vs pre-activation file route) is now stated where the v2 file shapes, lease fields and lockdir prose are introduced, instead of only in the later coordination section — remaining snapshot-as-SSOT references are scoped to the pre-activation transport or legacy history.
- Canonicalize active workflow registration's catalog plan path relative to the plans root, accepting canonical absolute plan paths without changing the execution resolver input.
- Coordinator recovery is an explicit attested bootstrap: it names the prior holder, adopts only the ownership that revocation orphaned, and never revives an old-epoch lease.
- Source readiness does not switch installed consumers, bump version surfaces or claim live activation or release. The committed ZCode hook bundle `hooks/mstar-write-gate.mjs` is rebuilt from the current engine; installed fencing and consumer refresh remain separate operational work.
- Kept standalone backup recovery (`store backup`, `store execution restore-preview`, `store execution restore`) and live-state export (`store execution export`) independent from upgrade.
- Added whole-store recovery (`previewExecutionRestore` / `restoreExecutionBackup` / `exportExecutionState`): the backup carries committed WAL-visible work, restore internally checks authorized loss row identities/revisions and operation IDs and retains a fresh safety backup, and the diagnostic export is inert and credential-free. No caller-supplied CLI loss-digest flag is required.
- CLI/session/host writes use independently acquired workflow coordinator identity with explicit plan addresses and checked or derived current transport context. No per-plan PM identity or child transfer survives.
- Kept the file forms only in explicitly labelled pre-activation sections that also state an active authority refuses them; no active instruction tells a reader to hand-edit a snapshot or to treat a legacy envelope as the live route.
- Made the session reference a lookup rather than a bearer credential: it names a stored row and grants nothing without the caller the engine compares inside its own transaction, and a reference, an expectation value or an operation id is never forwarded into a child assignment. Resume is not recovery — a stopped owner is replaced only by the explicit recovery verb on an active authority, or by the guarded Prepare recovery on the file route.
- Host specifics moved to their owning host references and were sourced from the reviewed implementations; the DSh README pair was realigned on the ledger identity/dedup authority, the durable cursor and the archived display tail.
- Added two vocabulary entries to `CONCEPTS.md`: **Consulted header set** (a label-keyed plan parser consults a closed, exactly-matched label set — never a prefix, so a descriptive sibling such as `Working branch policy` cannot alias a consulted field) and **Maintenance exclusion** (the single outermost lock an engine lifecycle operation holds so no cooperative writer in any package can append into its window; a coordination discipline, not an authority).
- Documented the shipped coordinator identity routes in the skill corpus: the host-owned `mstar_coordinator` entry (`bind`, `show-recovery`, `recover`), the local `plan bind --coordinator --session-id` form, the `mstar workflow recover-coordinator` verb, and the registered-plan pointer forms. The corpus separates pre-activation routes from active-store DB recovery (full execution token + stop attestation) and native one-shot model handoff (`mstar-host/references/omp.md`, `mstar-use-cli/references/plan-and-workflow.md`, `mstar-use-cli/references/preconditions.md`).
- Registered plan pointers are documented as the **canonical absolute** `{PLAN_DIR}/<plan-id>.md` — a canonical absolute or normalized harness-relative input is accepted, the repository-relative `.mstar/plans/<id>.md` spelling is refused before the first journal/snapshot/root write — and the guarded `correctPlanFiles` correction is the same-row repair, changing only `row.file` plus `updated_at` under the existing Prepare admission and current semantic/revision constraints, not obsolete byte-version inputs (`mstar-artifacts/references/status-and-residuals.md`, `mstar-iteration/references/phase-1-prepare.md`).
- Workflow coordinator identity is explicitly acquired; public recovery output contains safe facts, never envelope paths/body. No Assignment or row identity is a binding input.
- Documentation alignment itself changes no source behaviour, flag or refusal code and claims no installed generation, released verb availability or operational handoff.
- Removed `status.json` from the engine `compoundRefreshScope` allow-list (its ACTIVE file-route guard refuses that path); regression coverage asserts the narrowed scope and the ACTIVE refusal through the real write port.
- Appended the `Amendment 2026-10-06 — ACTIVE store execution authority` to the frozen plan-workflow lifecycle contract: store registration/close seams primary, file routes as pre-activation/engine-absent fallback.
- Closed the knowledge_refs carrier decision on catalog relations (`mstar catalog link`); snapshot `plans[].metadata.knowledge_refs` labeled legacy read-only across artifacts/compound/compound-refresh.
- Added execution-authority state and the supported upgrade entry to `status validate`; clarified route-scoped tokens and plan-file addressing.
- `mstar store upgrade --operator <name>` is the sole default execution-state upgrade: it opens or creates the store, imports recognizable records in one run, activates authority, and returns one result with skipped items. Unknown and unresolved sources remain at their original paths; no attestation, inventory, staged manifest, coverage gate, activation barrier, or command-owned recovery point is required.
- Removed `store safe-upgrade` and the staged execution `preview`, `apply`, `activate`, `retire`, and `abort` verbs. Standalone `store backup` remains; execution `restore-preview`, `restore`, and `export` remain as independent backup/disaster-recovery and live-state reporting utilities.
- **Canonical store administration:** CLI and MCP store operations now accept the project's canonical control root through explicit `--harness` selection or normal project discovery. Backup verification, maintenance locks and migration/activation attestation guards remain in force; command help documents the supported target.
- Store-upgrade migration retirement now requires current snapshot or root execution evidence; stale journal history alone no longer qualifies.
- Added `workflow adopt-terminal` to record an adoption receipt for an unregistered workflow header, with a revision CAS and truthful status reporting.
- Restrict the `mstar persist` family to `review` and `json`; engine `status` and `snapshot` kinds remain internal to the migration path, whose permanent consumer is `migrate.ts`.
- Retire the coordinated artifact read/replace chain and its public exports. The coordinated purge-entry veto remains deferred to the T21 terminal sweep.
- Registration replay no longer answers over a **terminal lifecycle snapshot**: during the close window (terminal snapshot on disk, root entry still present) a committed registration refuses with `catalog.registration-terminal-lifecycle`; committed reconcile replays apply the same guard. Let an in-flight close finish; if it was interrupted, run `mstar status workflow-close --workflow <workflow-id> --harness '<harness-root>'` to finish unregistering, then retry the registration. Ordinary plan-row progress replays still replay the committed receipt (#323).
- **Dashboard views:** Workflow and iteration views now read from the execution authority on ACTIVE harnesses instead of refusing the request. Fixes #354.
- **ACTIVE projection:** Removed an unreachable synthetic plan validator and redundant lease queries; completed plans with retained released leases remain visible without historical ownership.
- Added the file-native workflow notes ledger (`appendWorkflowNote`): one canonical line per note, appended under the execution-maintenance exclusion and the per-workflow status lock, with the synchronous current-session assertion as the last step before the fsynced byte write. Migrated legacy lines and the inline plan notes stay byte-for-byte preserved — nothing rewrites, reorders or compacts a retained ledger, and no note becomes a DB event.
- A note's identity is the caller's stable id: the same id with the same body replays without appending, the same id with a changed body refuses, and an id already recorded elsewhere refuses instead of picking a winner. A crash-cut partial line of the record being written is reconciled into exactly one accepted line; an unaccepted prefix that follows the record's own accepted line is healed by removing that prefix only; an unterminated tail that is not that record's partial refuses with every retained byte left in place.
- The retained leaf's trust decision is its open: `O_NOFOLLOW` plus a re-verification of that same descriptor's device/inode **and its bytes**, so a leaf swapped for a symlink, replaced or removed between the read and the commit refuses instead of being followed, truncated or written through.
- Durable writes complete a short write (a capacity-limited descriptor can accept fewer bytes than it was given) and refuse a write that accepts nothing, in both the ledger append and the atomic-replace helper.
- The DSh agent-flow ledger now derives every new row's identity from verified native facts — the log's verified incarnation plus the carrying session and call id — makes the accepted-identity index the dedup authority and the cursor sidecar a per-incarnation scan bound, and keeps the append, the identity commit and the scan-bound advance inside one shared-lock critical section. Display compaction is a single transaction recorded in a transient journal (before/after tail hashes plus the exact archive range), and evicted lines are archived byte-exact into sealed history chunks before the display tail is rewritten.
- Both agent-flow write paths take the same execution-maintenance exclusion as the engine's activation, restore and migration before their own lock, so a plugin write inside that window is refused with a bounded advisory instead of landing in a directory that is being rewritten.
- Exported the lifecycle-branch fact type from the engine package entry point for the commands consumer.
- Removed the retired file-route Prepare recovery suite and `lease.verify-integration` setup-verb test cases; surviving L1 lease coverage remains in `worktree check`.
- ACTIVE iteration registration now canonicalizes compass references to harness-relative paths and refuses paths that escape the harness, including through symlinks.
- Replaced retired recovery instructions with ACTIVE status/token reads, coordinator recovery, and an actionable failed-close/re-register route for a missing delivery kind.
- `mstar worktree check --entry` admission is now workflow-type specific: a standalone plan workflow requires only the source/target anchors its registration records (and uses `target` for main-worktree residency), while iteration workflows keep the required base/target/integration anchors plus the integration-checkout validation. Missing-anchor refusals now give per-type, achievable recovery instructions.
- Audit-promote CLI fixtures assert the ACTIVE execution graph (single store initialization, activated token) instead of the retired snapshot/`status.json` projections.
- Made the status-write gate execution-authority-only and regenerated its bundled hook.
- Removed retired lease verify-integration assertions from the MCP identity test and retained the active worktree check surface.
- Inject acquired session identity into `milestone.assign` while preserving the optional checked session reference.
- Removed the retired empty status template fixture and its validation case.
- **OMP**: `mstar_coordinator` gained the active `bind` / `recover` forms that call the DB verbs directly under the host-derived execution identity, with `show-recovery` answering from the DB on an active root and keeping the unchanged Prepare view on the file route. The route is read from the addressed control root, never selected by a tool argument: a mixed or partial key set, an active form on a pre-activation root and a Prepare form on an active root all refuse before any IO.
- **OMP**: `mstar_phase2 {operation:"bind"}` takes no caller-supplied session path and adopts what the addressed root's own authority holds (the DB coordinator binding on the active route, the workflow's own recorded envelope on the file route). The durable record is version 2; earlier records stay readable as legacy history and are never upgraded into a DB binding, and an active binding always supersedes one.
- **OMP**: added a read-only hidden-history reader/exporter that classifies one session ledger by its exact hidden entry types, preserves every payload verbatim with its digest, and decodes only what a verified producer schema admits. An entry whose producer is unknown or whose payload cannot be admitted is retained in full and diagnosed rather than guessed into a session or another type, and the exporter refuses instead of exporting with evidence missing.
- **DSh**: session selection and exclusion floors persist separately from rebuildable engine-status emissions; only canonical execution-binding witnesses are stored, and a stale, revoked, missing, corrupt or scope-mismatched authority is refused without falling back to the root register or the newest workflow. The legacy target route survives only when no active authority exists.
- **DSh**: added the plugin-owned `/mstar-execution` human command (closed JSON `adopt | clear | run`) — identity comes from the carrying native session, known leaf/subagent seats are refused before any parse or harness probe, and `run` launches a shell-free child whose execution-identity transport is overwritten while every spoof and legacy key is removed.
- **OpenCode**: the execution identity is derived from the native hook session id plus an independently acquired scope, the session's own reference is learned from its CLI traffic and carried into a real shared-CLI invocation, and both legacy keys are removed while the root comes only from an explicit flag or the child's working directory.
- Inject the omp session's native identity into eligible Morning Star MCP calls and diagnose a missing ACTIVE-workflow identity injection path.
- **omp now supplies the Morning Star MCP `sessionId` per call (issue #383a).** The new `mcp-identity` extension (registered in `omp.extensions`) revises eligible `mcp__morning_star_mstar_*` `tool_call` inputs to `{ ...input, sessionId: <native id> }`, so a standalone plan workflow chain — `workflow register -> coordinator bind -> plan prepare -> progress` — carries the calling session's identity without the agent passing ids by hand. Eligibility is schema-aware: a tool qualifies only when its declared `ToolInfo.parameters` schema declares `sessionId` (the host revalidates revised inputs, so an undeclared key would be rejected host-side); the name prefix is a prefilter only. Injection is additive-only: an explicit caller id is never overridden, `block` is never set, and the id is read per event from `ctx.sessionManager.getSessionId()`, so leaf sessions carry their own id.
- Restored host session identity injection for shell commands with an idempotency guard, keeping repeated revisions from stacking `MSTAR_HOST_SESSION_ID` exports without touching the `env` input.
- Changed the coordinator-visible OMP notice **bar titles** to the shared types: the phase-2 diagnostic notice and the model-handoff notice now send `customType` `mstar:notice`, and the bounded phase-2 advisory sends `mstar:advisory` (previously `mstar:phase2-notice` / `mstar:model-handoff-notice` / `mstar:phase2-advisory`). The bar header prints the sent type, so the visible title now matches the shared Morning Star notice family.
- Unchanged: the hidden durable ledger identities `mstar:phase2` / `mstar:model-handoff`, their restore and dedup identity, the observed body workflow id/status/fallback, the delivery/continuation options and every machine refusal code (`phase2.workflow-terminal` included). A visible title rename is not a ledger or refusal-code change.
- Source-level change to the emitted values plus the matching host-reference paragraph; the emitted body states its own workflow status once. No installed UI, renderer registration, bundled host copy or publication is claimed by this entry.
- Removed the dead omp validator tool sources (`src/tools/`: `mstar_iteration_gate`, `mstar_worktree_check`, `mstar_status_validate`, `mstar_lease_verify`, `mstar_path_resolve`, `mstar_dispatch_validate`). The build stopped compiling and shipping them when the MCP stdio server moved into the CLI; the same capabilities are served by `npx @mstar-harness/cli mcp` through the packaged `mcp.json` (`iteration.gate`, `worktree.check`, `status.validate`, `lease.verify`, `path.resolve`, `dispatch.validate`). One scope note: the CLI `path.resolve` command resolves the four top-level directory symbols (`{HARNESS_DIR}` / `{SPECS_DIR}` / `{WORKFLOW_DIR}` / `{PROJECT_DIR}`); the per-plan `{PLAN_DIR}` / `{SDD_DIR}` and the `{ITERATION_DIR}` / `{KNOWLEDGE_DIR}` symbols follow the documented resolution conventions from `{HARNESS_DIR}` (engine `resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir`; SSOT `mstar-conventions`). Deleted the omp-side test arms that pinned them (`execution-read` validator suite, `worktree-check`, the `store-cutover` tool route, the bundle-smoke custom-tool probe) and the cross-package arms in `packages/cli/test/tools-v2-smoke.test.ts`; the omp `tool_call` pre-hook coverage is unchanged.
- Widened the optional host peer to `@oh-my-pi/pi-coding-agent@^18.3.0` (any 18.x host) and moved the development baseline in `devDependencies` to `18.3.0`, so the suite validates against the host users actually run. The exact `18.2.1` pin had already drifted from reality: hosts in the omp 18.3.0 line refuse any `bash` tool call whose input carries `env` without a service `name` (`ready and env require a service name.`), a parameter-surface contract this package's shell-transport code must respect.
- Upgraded the `@deepseek-ai/dsh-*` peer cohort to `^0.2.0-rc.2` (corridor `dsh-v0.2.0-rc.1` → `dsh-v0.2.0-rc.2`: desktop menu-bar bundled dsh install, experimental async Q&A, model-picker fuzzy search, UX/desktop fixes, pi-ai → 0.87.1; deferred until npm published 0.2.0-rc.2). Session format v4 unchanged.
- Renamed the `@deepseek-ai/dsh-*` peers `dsh-agent-presets` → `dsh-agent-preset` and `dsh-code-runtime` → `dsh-ptc-runtime`.
- Migrated the planMode bridge from `agent/session-start` to serial `agent/created`.
- Bumped the `dsh-llm-fallbacks` devDependency `0.5.2` → `0.6.4` (first fallbacks generation matching the `0.2.0-rc.1` peer cohort); the engine `DSH_LLM_FALLBACKS_VERSION` pin moves with it.
Route the live workflow picker through ACTIVE execution state, fail closed when dispatch-ledger targets are omitted, preserve alternate branch-form lease matching, and reuse one ACTIVE workflow-source read across dispatch gates and recording.
- Corrected package release surfaces, hosted-install dependency specs, CLI option decoding, installed-host MCP doctor paths, request-scoped store selection, child stdin policy, and dashboard lifecycle cleanup; aligned CI consumers with the canonical command definitions.
- Integrated the stdio MCP server into `@mstar-harness/cli` as `mstar mcp`; host configs now launch `npx @mstar-harness/cli mcp`. The standalone MCP package, per-host bundles, and native bridges are removed.
- **MCP health checks host configs, not per-host bundles.** `mstar doctor` MCP inspection now validates each host's real MCP configuration file and its `npx @mstar-harness/cli mcp` launch entry (server entry resolved from `command`/`args` arrays), replacing the retired `build-info.json`/`stdio.js` bundle probes, and refuses runtimes below each packaged target's native floor. `evidence.verify` reports a failed assessment as `ok` data with an `assessmentPassed` flag instead of a `refused` envelope.
- **DSH gains its Cordis MCP client row.** The shipped dsh bundle patch inserts an `mstar-mcp` row (`@deepseek-ai/dsh-mcp-client`, stdio `npx @mstar-harness/cli mcp`, server name `mstar`) next to the plugin row; `mstar-harness doctor --target dsh` parses the profile's Cordis sources structurally (comment-proof) and reports aligned only with the bridge plugin installed. `spawnProcess` normalizes ENOENT to a deterministic `executable not found in $PATH` error, and relative dev-command args resolve against `MSTAR_CLI_PROJECT_ROOT`.
- Documented CLI-based MCP launch paths for the six JSON-backed hosts and OpenCode's plugin-injected config, plus the DSH Cordis YAML follow-up; recorded runtime prerequisites, doctor status meanings, host/session boundaries, and separate installed-host verification.
- Recorded the OpenCode V1 `@opencode-ai/plugin` 1.4.8 pin and removal of the global CLI fallback.
- Added the `consumer-v1` source/package inventory producer (`scripts/execution-consumer-manifest.ts`): per consumer (engine, CLI, DSh, OMP, OpenCode, ZCode) it records the canonical build-input closure, the generated output closure, the entrypoint, the exact runtime target and floor, the declared capability and the copied-instruction trees each package bundles from the repo-root `skills/`, `commands/`, `agents/` and `assets/` corpus — reusing the existing build layouts instead of introducing a second build system. `--write` emits the manifests; `--check` re-verifies every written manifest against the bytes on disk without writing anything.
- The producer also publishes one per-consumer evidence document derived from the aggregate, so the handoff form cannot disagree with the operator-facing artifact.
- Assembled-package Node regression drives the built CLI's coordinator registration, binding, ordinary source/configuration/progress and exact retry; it compares public/store facts, current consumer manifests and committed ZCode hook stdin/exit behavior. It never launches a per-row PM.
- The regression states explicitly what it is not: no native host process, no installed binary and no TypeScript source import. Host entrypoints are covered by generated-manifest parity plus a populated OMP-shaped database fixture executed against the built engine generation.
- A `.gitignore` that already states any harness-root rule (`.mstar` or `.agents`, including a leading slash, a negation or a partial rule) is **author-owned**: scaffold, the install fence and `doctor` make no change at all — no append, reorder, dedupe or normalization, and the file bytes stay exactly as written. Unrelated paths and a lone `.mstarc` entry do not declare, and the custom-layout skip is unchanged.
- Added the exported `hasHarnessRootDeclaration(content)` predicate to the engine path module: a mechanical, read-only line scan that recognizes either layout's root rule, including a leading slash, a negation and a partial declaration, and introduces no glob, escaping or precedence semantics.
- `validateGitignore` now returns `gitignore.author-declared` for a declared file before any missing-entry computation and proposes no rewrite. A missing file stays `gitignore.missing`, and an undeclared file still reports the canonical entries it lacks. The canonical-completeness success branch was retired as unreachable, because canonical content is itself a declaration.
- **Removed application file/directory mutexes** without a replacement mutex protocol. Native SQLite transactions/CAS, authorization and genuine workflow integration ownership remain; ordinary notes and documents are not authority.
- **Workflow notes are a plain append log**: repeated IDs/submissions append again, one LF-framed `O_APPEND` write preserves peer bytes on failure, tolerant readers continue past partial records, and receipts return the note ID without an accepted-operation replay promise. An admitted append may finish after later session revocation; its record is not current execution authority. Native device/inode observations reject a detected replacement during append; they are not a mutex and do not prevent subsequent external rotation.
- **Production note, catalog-purge and execution-restore operations ignore removed test-control environment values**: a working-directory `.env` cannot execute test scripts, truncate unrelated files, park production work or select recovery fault injection. Failure and interleaving instrumentation lives only in the test suite.
- **Dsh host state uses the existing control-root database** for events, accepted source identities, scan bounds, bindings and newest status emissions, without JSONL tail/index/cursor/cache authority or file compaction. Dispatch, settle and workflow-verdict evidence follows the selected logical workflow ID, never a destination directory basename. Native session logging continues before ACTIVE authority; unavailable persistence reports supported init/upgrade recovery. Engine-status reads preserve native refusal causes and distinguish a true addressed no-row answer from absent, staged, corrupt and schema-refused authority. Legacy binding imports reject a session already bound at another cwd while preserving same-pair replay and the existing explicit skip recovery.
- **Legacy Dsh import preserves tail-only replay identities** and reads source leaves through no-follow file descriptors; identical native replay preserves the original event, conflicting identity bytes refuse, and a replaced symlink leaf is not followed.
- **Legacy execution recovery imports directly** through `store upgrade`, retaining original v1/v2 source bytes; standalone `mstar migrate` staging and internal status/snapshot writers are retired, and engine `ArtifactKind` is `review | json` only. Active standalone v1 lifts require one addressed `--delivery` JSON object per original workflow ID, supporting different delivery intents in one same-source retry before execution registration; kind is never inferred, and inapplicable declarations refuse. Store initialization may already have committed when declarations refuse. Existing Dsh skip acknowledgements recover an unregistered symlinked Dsh source, including the whole `workflows/` root with `--ack-skip-dsh dsh-workflows`, without following it or changing link/target bytes; registered execution sources retain containment/no-follow checks and cannot be discarded by a Dsh acknowledgement. Database backup captures a consistent native image; restore replaces all authority domains transactionally on the same live database with a new epoch, without freezing or rolling back ordinary files. A committed restore remains successful if its optional filesystem receipt copy fails, returning `recoveryReceiptPath: null`; pre-commit cleanup reclaims only the attempt's own safety image when the native store generation proves it did not commit, and preserves images on changed or unreadable authority. Fresh-store failures distinguish unpublished filesystem failure from an already-published store whose handle could not open, with phase-specific public recovery.
- **Unsafe registered sources and native-ID collisions have explicit import recovery**: optional `--ack-skip-workflow <id...>` skips only named refused execution imports, independently of Dsh disposal, while preserving source/link/target bytes and existing native rows. Unknown/noncolliding acknowledgements report a usage error before registered unsafe-source refusals. Receipts disclose lost imports; default no-follow and ordinary physical containment remain, with no fabricated resumption.
- **Nested execution-source refusals use the same workflow acknowledgement**, including symlink/non-regular snapshots. Legacy status, snapshots and session bytes use no-follow, identity-checked descriptors; session validation consumes those bytes without reopening the path. The checkpointed-authority regression no longer waits for garbage collection or asserts SQLite cleanup timing.
- **Legacy source leaves are opened non-blocking**, so a FIFO or other special file at a registered leaf refuses by type and names its recovery instead of hanging the command; a decidable sibling source in the same run still imports. The same bounded, type-checked, no-follow read covers the v1 `iterations/<id>/delivery-compass.md` leaf, which a special file at that path would otherwise have blocked.
- **The v1 conversion consumes the already-verified register bytes** rather than re-acquiring `status.json` by path, so classification and the converted rows come from one descriptor-verified read on the supported v1 route.
- **A store-upgrade receipt is bound to the imported source**: the source digest participates in the request identity, so reusing one `operationId` over changed legacy bytes conflicts instead of answering with a receipt that describes bytes the run never imported. Unchanged input still replays its retained receipt.
- **The upgrade retry survives a publication race**: an upgrade that loses `initializeStore`'s create-only publication race is pointed back at `store upgrade` (its legacy import may be unfinished) instead of at the "do not initialize or migrate an existing store" instruction meant for `store init`.
- **A history chunk that vanishes after enumeration refuses**: the DSH import no longer reads that `ENOENT` as "this workflow kept no retained history", so the identities in a vanished chunk cannot be skipped silently; a genuinely missing history directory keeps its previous treatment.
- **A v1 compass that changes under the probe is refused**: once the type probe has observed a compass, a leaf that vanishes or becomes a link before its read refuses by name instead of being treated as absent (which would silently regroup that iteration's plans); the non-regular-compass refusal names both supported repairs — replace it with a regular file, or remove it to convert those plans as standalone rows.
- **A malformed v1 plan row is skippable**: a converted v1 lifecycle whose rows cannot be imported refuses as that lifecycle's own source and is addressable by `--ack-skip-workflow <original id>`, exactly like a malformed v2 snapshot, so one agent-authored row no longer blocks every valid workflow.
- **Root `status.json` `residual_findings` are reported rather than dropped**: the v1 conversion states the exact count and the supported route (a project register document at `projects/<id>/residuals.json`, or the issue verbs), leaving the legacy field untouched.
- **The upgrade recovery and help name the complete skip vocabulary**: the machine-facing DSH recovery also names `--ack-skip-workflow` for ids this run already committed, and the command description lists every source class the acknowledgement accepts.
- **A refused legacy source is always skippable by its id**: a registered snapshot whose plan rows are missing, duplicated or unconvertible now refuses as that workflow's own source (the default refusal names `--ack-skip-workflow`), so one malformed row no longer aborts the upgrade or blocks every healthy sibling import.
- **The acknowledged-skip disposition names the refused source, not a presumed cause**: a nested-source skip no longer asserts that its (real, in-root) containing directory is unsafe; the per-item reason carries the exact cause.
- **Both source digests are ordered by code unit, never by the process locale**: the same legacy bytes keep one identity across machines, locales and ICU versions, so a same-input retry is never falsely refused as `execution.operation-conflict`.
- **The v1 compass refusal names three supported exits**, and a link raced into the open window refuses exactly like a static one: replace the compass with a regular file (keeping the iteration grouping), remove it (converting those plans as standalone rows), or explicitly start without importing any legacy source (`store init --harness <new-empty-control-root>`, existing data untouched). The descriptor is also identity-checked against the probe, so a swapped-in regular file cannot contribute its bytes.
- **A `workflows/` entry that sources nothing is treated as absent**, not as a conflict: a regular file (or other non-directory) with no registration under it no longer aborts the upgrade, while a registration under it keeps the existing per-source refusal.
- **The upgrade receipt binds the bytes it consumed**: each source hash is taken from the single descriptor read that produced the rows (and the v1 compass reads record theirs), so the digest no longer re-acquires the same paths; a DSH refusal that follows a committed execution import names both acknowledgements its advertised retry needs.
- **Catalog purge-registration settles the native execution journal only**, without reading, hashing or rewriting the recorded snapshot: the failed producer's source bytes are retained exactly, and an edited document no longer blocks journal cleanup. The recorded digest remains historical failure evidence on the receipt, never a re-certification of the live file; identity, generation, catalog-revision, ACTIVE and recorded-receipt replay guards remain.
- **New store publication synchronizes its parent directory** before removing the fallback image. A failed barrier reports the published partial outcome, retains readable data and the fallback, and supports recovery through the same public upgrade entry.
- Retired `mstar migrate` now recognizes its former delivery and branch flags before returning the explicit no-writer refusal. Legacy-status and Dsh workflow-selection diagnostics direct operators to `mstar store upgrade --operator <name> --harness <control-root>`.
- **Milestone mechanism** in the project store: `mstar milestone add|update|assign` write milestone metadata and the sole issue association under store-revision CAS; read-only `list`/`status` expose open/resolved/other-retired rollups. Delivery is an explicit status change that requires at least one linked issue and zero open ones.
- **Composed roadmap surfaces**: `mstar roadmap export` (JSON v2 / grouped Markdown) and the roadmap dashboard render milestones — target, status, linked issues and counts — alongside the retained Direction; they work without Markdown content and never modify milestone records.
- **Governance wording** now references milestones: the Durable Roadmap Gate accepts a milestone ID plus linked-issue acceptance/owner/dependency/trigger evidence, and retired `roadmap.md` stubs remain history/import transport only.
- **Project roadmap authority** now lives in the project store record, not a live `roadmap.md`: CLI, dashboard and dsh read the same content; a known project with no roadmap is reported explicitly.
- **Roadmap authoring** uses read-only import preview and reviewed apply, revision-guarded replacement, and Markdown/JSON transport export. Harness scaffold registers `_default` without writing roadmap Markdown; legacy files remain import candidates or history.
- **Iteration close** reads the stored roadmap, exports an independent candidate and replaces it against observed revisions instead of editing a live project roadmap file. Runtime guidance now points to one governance rule home.
- Fixed roadmap CLI discovery, import-preview round-tripping, dashboard absence handling, and legacy roadmap migration disclosure without creating a second authority.
- Refused worktree cleanup when ignored files would be lost; refreshed the committed hook bundle and migration/scaffold expectations.
- Corrected roadmap dashboard and project-rollup absence messages, and updated migration-6 test expectations.
- Read dsh project roadmap milestones from the store authority and disclose absent, partial, and unavailable roadmap coverage in the panel.
- Restored catalog facts in roadmap views, clarified the empty project rollup message, and retained migration steps in successful JSON output.
- Added the read-only local dashboard: `mstar dashboard` serves the issue list/detail with recorded history, the workflow / iteration / roadmap views and one cumulative captured-vs-retired issue-flow chart on `127.0.0.1` (loopback only, no bind option), from the issue store and the lazy execution/roadmap projections. The dashboard never mutates; unknown historical dates are disclosed and counted separately, pre-store buckets are labelled register history, and the issue-flow chart is paired with an accessible data table.
- **Dashboard roadmap is now a milestone board**: the roadmap page lays each project's milestones out as columns (one column per milestone, in store ordinal order) with that milestone's assigned issues as the items inside it — mono id, disposition badge and stored title — instead of the previous vertical card list. The project's unassigned issues appear as an explicit, named trailing column; the count is named on the no-milestones branch too, so it is never silently dropped.
- **Direction demoted below the board**: the content authority's Direction and the stored historical document now render as collapsed sections under the board, each keeping its own heading and its existing "content authority ≠ milestone data" wording. Catalog facts and the store/projection freshness block are unchanged, and a refused roadmap read still renders its notice — never an empty board, never the empty-milestones state.
- **Dashboard roadmap entry is projects-first**: opening `#roadmap` without a `?project=` now lists every catalog project (title, id, lifecycle, open-issue count) and each entry links into that project's read-only roadmap, replacing the "add the project to the URL" dead end.
- **New `projects` dashboard read view** end to end: engine `DashboardView` + `ProjectListDTO`/`ProjectListItem` (complete, deliberately unpaged read over the catalog table with an open-issue count), the param-free `/api/projects` transport route, and the regenerated offline dashboard bundle.
- **Gate path resolution is single-sourced in the engine**: `@mstar-harness/engine` now owns the landing-path resolver (`landedPathOf`, the chained form) and the case-folded authority naming/classification, and the OpenCode v1, OpenCode v2, omp, dsh and ZCode write gates import it instead of keeping hand copies. The copies had drifted — four of them followed a single symlink hop while v2 followed the chain — so a two-link alias chain to a harness authority file (`store.db` / `-wal` / `-shm`) bypassed the gate. Every gate now resolves the chain (8-hop bound, cycle/overflow refuses fail-closed with `write.symlink-resolution-refused`) and classifies case-variant authority names identically; each host keeps its own refusal envelope (#442).
- **BREAKING — remove the entire plan-PM product route.** One workflow primary coordinator now drives every row through ordinary `prepare`, `progress`, `issue-add`, `issue-close` and direct `complete`. Per-plan sessions/roles/claims/binding, sealed Assignment admission and handoff/accept/return/integration-start/integration-accept/reconcile/repair/release protocols are removed, without aliases or a relocated transfer sequence. Coordinator bootstrap/resume and explicit stopped workflow-coordinator recovery remain.
- **No-argument iteration drive only.** `/iteration-drive` rejects all nonempty input before boot; old scoped flags never silently become whole-iteration authorization. OMP removes extra-primary preferences, capacity/terminal transports and launch journals; native leaf dispatch and the bounded bind/checkpoint/read-only-history scheduling observer remain. Model-handoff behavior is unchanged.
- **Ordinary revisable configuration.** Source branch/worktree metadata and QA/cleanup are configured through prepare, including while active. Defaults are mandatory QA and allow-residual cleanup. Valid metadata/defaults require no ceremonial prepare record or immutable plan/Assignment bytes. Transactions, CAS, exact-request receipts, explicit authorization, L1/L2 checkout isolation, SDD, QC tri and QA remain.
- **Three distinct completion obligations remain.** Iteration completion verifies the actual already-performed serial two-parent merge in the clean recorded integration checkout and leaves parent compound/PR/verified-merge/close intact, with no child PR. Standalone development verifies its registered source without iteration integration and retains its own delivery tail. Standalone report-only consumes explicit matching policy fulfilment recorded before Done and retains evidence-backed close, without fabricated Git/integration/compound-before-PR/PR. Complete releases only applicable integration exclusion, retains ownership and preserves timestamps on exact replay; it never performs or repeats Git merge.
- **Explicit authority and historical cutover.** An already-selected store root is never rediscovered: missing or empty `--harness` targets refuse without opening another ACTIVE store and remain recoverable through public store upgrade. Schema-8 retirement requires full operator-stop attestation and preserves business provenance; imported completed ownership uses current metadata/completion, never a retained plan-PM handoff reader.
- **Authority, phase and retained-track corrections.** ACTIVE authority veto precedes malformed plan-read payload validation; recorded numeric progress contributes to iteration phase derivation. FILE worktree checks retain the selected row's track ownership and expose ordinary observed-revision progress recovery with the explicit control root, without clearing live tracks or weakening checkout/identity guards.
- **Policy/host parity.** Canonical skills, command text, templates, routing pressure data, bounded-resolution dispositions and README pairs use the same direct route across hosts. DSh keeps real writable scope checks against row metadata and their existing public refusal codes, not a per-row holder. Superseded unreleased seal/admission/stopped-plan-owner fragments are retired, while unrelated issue/transport/model-handoff behavior is preserved.
- **Reviewer least privilege.** Remove the deleted plan-lease verifier's exact/wildcard Bash permissions from QC tri and code-reviewer thin shells. Do not replace them with integration/business mutation or build/test grants; role prompts remain thin and existing review boundaries remain unchanged.
- **Report-only policy-evidence idempotency.** The recorded fulfilment remains the basis that authorized `Done` on both transports: re-pointing its evidence reference after completion refuses with the same stable code, while identical re-recording is an idempotent no-op. The development tail remains write-time-only.
- **Completed-row coherence stays positive under direct completion.** A `Done` standalone row must satisfy its declared completion kind and applicable integration/no-lease constraints, not bypass them through another state label. The former `validateStandaloneCompletedCoherence` handoff-state bug let a one-word rewrite bypass integration contamination, `integration_worktree_path` / `branch.integration` and no-lease checks, allowing close to stamp `completed`/`ended_at`, unregister the root and pass phase 6 while a handoff was still `accepted`; the direct route retains completion coherence without reinstating that retired handoff reader.
- **One severity vocabulary: `critical | high | medium | low | nit`.** The wrong `info` value had spread into the residual/issue severity axis — the engine SSOT, residual validation, CLI payloads and rollups, the dsh view/schema, and the `mstar-artifacts` reference — so every severity site names `nit` again and `info` is refused as an out-of-enum value.
- **Stored severities are converted by a new schema migration**, never by hand-edited rows: it rebuilds the `issues` table with the `nit` CHECK and rewrites the stored `info` values to `nit` while copying, preserving every row. Earlier migration statements and the `warning → low` legacy read normalization are unchanged.

- Version alignment with harness **4.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.0**.

## [3.11.2] - 2026-09-19

### Changed

- Version alignment with harness **3.11.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.2**.

## [3.11.1] - 2026-09-18

### Changed

- Version alignment with harness **3.11.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.1**.

## [3.11.0] - 2026-09-18

### Changed

- Version alignment with harness **3.11.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.0**.

## [3.10.3] - 2026-09-17

### Changed

- Version alignment with harness **3.10.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.10.3**.

## [3.10.2] - 2026-09-17

### Changed

- Version alignment with harness **3.10.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.10.2**.

## [3.10.1] - 2026-09-17

### Changed

- Version alignment with harness **3.10.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.10.1**.

## [3.10.0] - 2026-09-16

### Changed

- Version alignment with harness **3.10.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.10.0**.

## [3.9.4] - 2026-09-15

### Changed

- Version alignment with harness **3.9.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.4**.

## [3.9.3] - 2026-09-15

### Changed

- Version alignment with harness **3.9.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.3**.

## [3.9.2] - 2026-09-14

### Changed

- Version alignment with harness **3.9.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.2**.

## [3.9.1] - 2026-09-14

### Changed

- Version alignment with harness **3.9.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.1**.

## [3.9.0] - 2026-09-13

### Testing

- Generated the synthetic audit password before interpolating the test document, preserving random secret-detection coverage while preventing a source scanner from mistaking the nested expression for a hardcoded credential.
- Updated **dsh headless guidance** to retain restricted permissions for unattended work, verify effective session permissions, and move operations requiring approval to the web profile instead of removing sandbox restrictions.
- Unify active lifecycle branch checks across hosts, retain parallel track ownership, bound SDD Git probes, and preserve integration-cwd workflow selection.

- Version alignment with harness **3.9.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.0**.

## [3.8.3] - 2026-09-12

### Changed

- Version alignment with harness **3.8.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.3**.

## [3.8.2] - 2026-09-12

### Changed

- **dsh plugin**: background subagent dispatches now pair their settle on the registry **`jobId`** carried by the `{ kind: 'background', jobId }` tool result (the upstream rename away from `taskId`) — the terminal arrives via `ctx.inject(['jobs'])` → `jobs.onJobDone` (`completed → ok` / `killed → denied` / `failed → error`), so a background dispatch no longer stays `running` with no paired settle.
- **dsh plugin**: the ledger now carries child-session identity — a settle row carries an optional `childId` (a foreground `runId`, or a background child id the catalog join already supplied) and `taskRef` (the registry job id, distinct from the Assignment `Task N` tag `taskId`), and a new **nonterminal `subagent-link` row** correlates the parent-owned `subagent/catalog` child id back to the dispatch identity (`role` / `planId` / `taskId`, plus `taskRef` for a background one-shot) through a per-dispatch call-window join — an IDENTITY record, never a completion, so a running child is labellable.
- **dsh plugin**: role text is normalized at the write boundary (trimmed, ONE leading `@` stripped), so `@explore` and `explore` are one actor across the dispatch, settle and link rows.
- **dsh plugin**: the event log's detail rows show the **child session id** (missing → 「—」, never a guessed value), and an agents window holding only link rows is classified link-only rather than settle-only.
- **dsh plugin**: the compact model-facing agent-flow line now reports dispatch/settle **activity** only — `subagent-link` identity rows share their dispatch's role but no longer inflate the `by role` totals (they remain in the structured `source.agentFlow` summary).
- **dsh plugin**: a saturated per-Session call-window slot map now announces itself — the capacity refusal logs ONE bounded warn per apply (parent session identity + cap) instead of degrading child-identity linking silently for the rest of the session.
- **dsh plugin**: the goal bridge is now **advisory-only** — mstar writes **zero goal state** (no `create`, `edit`, `complete`, `pause` or `resume`), so the plugin can no longer re-arm a goal an operator paused: a human `/goal pause` stays paused across mstar's own dispatch and session edges (the mirrored-iteration-objective writer, its drift rebuild and its registration edges are removed, not gated).
- **dsh plugin**: the retained bridge is ONE `session/event` listener that reports a **blocked goal** — one `mstar/goal-bridge` warn per qualifying envelope, carrying the `blockedReason.code`, a bounded objective summary and the project-register residual pointer — and it reads envelope/workspace attribution only, calling neither the goals service nor any harness write.
- **dsh plugin**: `Config.maxGoalRounds` is removed from the plugin schema — its only consumer was the removed mirror writer. A legacy raw key stays an inert unknown option, never an arming path, and the plugin adds no compatibility parser and no flag that re-enables the removed behavior.
- **dsh plugin**: the shared steering helpers (`isRootLikeAgent`, `rootAgentOf`, `steeringCompass`) now live in `gates/steering.ts`, consumed by the planMode bridge; the advisory imports none of them.
- **`dsh-llm-fallbacks` upgraded `0.4.1` → `0.5.2`** (the line adapted to `@deepseek-ai/dsh-*` `^0.1.5-rc.2`): the dsh devDependency, the new `@mstar-harness/engine` `DSH_LLM_FALLBACKS_VERSION` export, and the CLI `init --target dsh` install spec are the EXACT `0.5.2`. Two hand-written literals only (`packages/dsh/package.json` + the engine export); the CLI adapter and the dsh tests import the export, and a lockstep test fails if the two ever drift.
- **The 0.5.x role-identity delivery composes with mstar's own persona channel.** The plugin resolves the Assignment `**Execute as**:` role and delivers that role's persona on the child's start; mstar already delivers its native `SubagentStartRequest.persona`, and an explicit caller-set `request.persona` WINS in both (each side returns early when a persona is already present) — an Assignment-header persona is never replaced after the bump.
- **Upstream preset roles shrank on this line.** `presetRoles` no longer bundles `designer` / `librarian`: 5 preset ids, so the seeded taxonomy union is 13 mstar ids + 5 presets = 18 (was 20). The coexistence and boot-order drift anchors follow the installed upstream value, so the next preset change fails those suites instead of drifting silently.
- 0.5.2 provides its `llm-fallbacks` service INSIDE `ctx.inject(['settings'], …)` — a composition without a `settings` service applies the plugin but registers no service (the real dsh app always composes `dsh-settings-file`). The consumed nine-key service surface is unchanged.
- **The dsh `init` / `doctor` install surface is version-aware for the fallbacks row.** A profile whose `dsh-llm-fallbacks` install is not the pinned version (an operator `link:` checkout from the previous line included) is reported `drifted` by `doctor --target dsh` (exit 1, both versions named) instead of `mounted` + healthy, and `init --target dsh` re-adds the pinned spec instead of reporting `skipped-existing` — the upgrade path from the previous pin, documented in `INSTALL.md` / `docs/cli.md`.
- **dsh docs**: the package README now documents the recommended `workflowNames` allowlist for the native read-only fan-out path on dsh — `mstar-qc-tri` (plan QC tri), `mstar-audit-fanout` (large-repo `/codebase-audit`), `mstar-pr-seats` (`/amazing-pr-review deep`) — with the production-overlay note in the same place: with the shipped empty allowlist every name is *unknown*, which the default `workflowGate: 'warn'` turns into one survivable `workflow.name.unknown` advisory; a deployment that also wants unknown names vetoed sets `workflowGate: 'hard'` in the profile layer. No default changed — `workflowGate` stays `'warn'` and `workflowNames` stays unset (operator overlays, never mstar defaults).
- **dsh read-only fan-out (docs)**: `skills/mstar-host/references/dsh.md` gains the **Read-only fan-out via the `workflow` tool** section and `references/dsh-workflow-scripts.md` ships the copy-pasteable `script` + `meta` templates for the three names; `commands/codebase-audit.md` and `commands/amazing-pr-review.md` carry the dsh-conditional sentence (slash → native `workflow` tool → conversation `workflow-run` node, other hosts unchanged), and `skills/mstar-sdd/SKILL.md` notes the plan QC tri MAY run through the qc-tri script while per-task implementers stay serial `subagent`.
- Session-scoped **multi-active workflow selection**: catalog cache keys include `session.header.id`, the panel `selectWorkflow` control durably binds one active lifecycle per session, and the engine-status response carries a live `binding` separate from the last model emission. Unbound N>1 is a picker error (`workflow.selection.unbound-multi-active`) — never `workflows[0]`.
- **dsh plugin**: the workflow-ledger **cold scan** and `session/created` backfill now enumerate the installed Session's log through its real `seq` + `eventAt(index)` surface instead of the nonexistent `.events` array — on a real Session the old read never matched, so the scan returned immediately and, after a plugin re-apply / restart, the **bound** workflow's Event Log stayed empty for the `tool-workflow/run-start` rows already sitting in that session's log (constructor-seeded replay/resume/fork events never publish on the `session/event` firehose, so the scan was their only route). The scan captures the end seq once from `session.seq` and walks `eventAt(i)` from `max(success cursor, exclusion floor, fork-lineage cut)` up to it — no whole-log copy (`snapshotEvents()` is deliberately not used), and events appended after the capture remain the live firehose's job. The log-rebuild guard now compares the recorded cursor against `session.seq` rather than `.events.length`, and there is no `.events` compatibility path. Durable record-then-advance watermarking, `withWorkflowDirLock`, and the carrying-session binding hint + durable `excludedBeforeSeq` exclusion floor are unchanged.
- **dsh plugin**: two containment repairs on the same scan — the per-session `header.id` read now runs inside the per-session `try`, so one hostile getter can no longer abort the apply-time scan of the remaining sessions (the warn falls back to an `unknown` placeholder instead of re-reading), and an `excludedBeforeSeq` floor recorded past a session's captured log end is reported as identity / log-rebuild drift (one warn, scan skipped) even when the log is empty, instead of being silently swallowed — the intentional exclusion record is never reset.
- **dsh plugin**: the scan now also bounds its walk by the **fork-lineage cut** (`Session.inheritedEventCount`) — a forked child session no longer re-records its parent's inherited `tool-workflow/*` prefix into the same workflow dir: the `session/created` backfill of a fork (the child has no cursor of its own) starts at `max(success cursor, exclusion floor, inheritedEventCount)` and records only the child's OWN events, instead of appending the parent's rows a second time (attributed to the child and breaking the one-row-per-(runId, kind, envelope seq) invariant).

- Version alignment with harness **3.8.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.2**.

## [3.8.1] - 2026-09-11

### Changed

- Version alignment with harness **3.8.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.1**.

- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.5-rc.2` and refresh the lock against the `0.1.5-rc.2` line (badge `0.1.5-rc.2`). Corridor `0.1.5-rc.1 → 0.1.5-rc.2` is cohort bump + web feedback/deliverables polish; no adapter-code changes; no `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin.

## [3.8.0] - 2026-09-10

### Changed

- Version alignment with harness **3.8.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.0**.

## [3.7.3] - 2026-09-10

### dsh

- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.5-rc.1` and refresh the lock against the `0.1.5-rc.1` line (badge `0.1.5-rc.1`). Corridor rollup from `dsh-v0.1.2-rc.1` through alphas (`0.1.3-alpha.1/2`, `0.1.5-alpha.1/2`) to this RC. No `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin is added (neither is published at `0.1.5-rc.1`). Remote / `dsh-api-remotes` stays; `host-apiproxy` stays out of the client-bundle INLINE_SAFE allowlist; `SessionEvent.ignorable` usage is kept. The fallbacks-only / transitive dsh packages are declared as `@mstar-harness/dsh` peers at the same caret so those packages resolve into the checked graph and the `peer-deps.spec.ts` single-line guard covers the whole family.
- Lock converges to a single `0.1.5-rc.1` dsh line. No root `package.json` overrides.
- Compensate for `@deepseek-ai/dsh-client-store` / `dsh-client-ui-primitives` / `dsh-client-ui-renderer` publishing without their former runtime dependencies: add `zustand`/`immer`, the previous primitives markdown/shiki stack, and `use-sync-external-store` as `@mstar-harness/dsh` **devDependencies** so client-seam tests and typecheck can load the registry packages.

- Version alignment with harness **3.7.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.3**.

## [3.7.2] - 2026-09-09

### Changed

- Moved the `mode: primary` **`project-manager`** agent shell out of the shared `agents/` subagent surface into `packages/opencode/agents/` (OpenCode-only). Host plugin surfaces (ZCode / omp / Claude-plugin manifests) no longer register PM as a subagent — PM entry stays via the `pm` skill; OpenCode bundling merges the shell into `harness-agents/`.
- Updated omp/dsh mirror contracts and host docs to match.

- Version alignment with harness **3.7.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.2**.

## [3.7.1] - 2026-09-09

### Changed

- **dsh fallbacks seeds now converge on boot.** The mstar role-seed declaration survives the provider's apply window: a transient `seeds: settings service is unavailable` reject is retried (3 attempts across the provider's apply window) instead of failing the boot declaration, an ultimately-failed declaration logs exactly one terminal error while the decision-point retry stays available, and the adoption advisory arms only after a converged re-declare — no manual `roles.list` edit is needed for the 13 seeded mstar roles.
- **Persona seam probe with fail-loud warn.** The native persona channel's cordis `internal/get` seam is probed once per apply (temporary canary listener + one controlled proxied `ctx.subagents` read, never `ctx.get`; fully try/catch-wrapped): a missing or unrecognized seam logs ONE warn (`role persona channel not installed — cordis 'internal/get' seam missing or unrecognized (rolePersonas will not be merged into subagent starts)` + reason) instead of failing silently; a healthy boot produces NO warn (on today's composition the apply ctx does not resolve `subagents`, so each apply emits one no-warn `service-absent` debug — cordis resolves the service in dispatch scopes, where reads are intercepted per read; `wrap-skipped` is pinned but not reachable from the shipped apply wiring; probe-internal errors degrade fail-open); merge/delegation semantics unchanged. A dedicated probe family (`tests/persona-seam-probe.spec.ts`, 10 cases) pins the seam name (via the exported `PERSONA_SEAM_EVENT` constant), the outcome table, and the warn text verbatim; the installed-artifact assertion arms once the release carrying the probe publishes (surface-vintage guard in `tests/install-e2e.spec.ts`).
- **`rolePersonas` docs now state the merge semantics explicitly.** The Config JSDoc and the README config table spell out all three cases unambiguously: the request's own `persona` wins as-is (caller intent is never overridden — no role merge), a non-empty entry beats the bundled `harness-agents/` mirror default, and an **empty-string** entry is treated as unset and falls through to the mirror default — documentation only, persona resolution behavior unchanged.
- **Seed mirror views are compile-tied to the real fallbacks types.** A dedicated typegate spec (run by `typecheck:tests`, the same channel as the existing service-view gate) asserts the mstar seed mirror views stay assignable from the real `dsh-llm-fallbacks` module shapes — drift fails the typecheck, not a runtime dispatch; `packages/dsh/src/` keeps zero runtime and zero type imports of the fallbacks package.
- **Skill-lint runtime-mode parity is pinned by tests** on the canonical fixture rows (`classifySkillLint` routes `mstar-*` ids to the runtime profile; `lintFiveQuestion` receives `profile.mode`), closing the stale roadmap observation; the `fallbacks-decoration` fixture-flake observation is closed as obsolete (the spec no longer exists).
- **The `rolePersonaAgentsDir` module sink lifetime is documented and pinned by a re-bind test** (one plugin row per process; the per-apply `setRolePersonaAgentsDir` call is the re-bind/reset and also resets the mirror-absent latch) — no refactor, persona delivery semantics unchanged.

- Version alignment with harness **3.7.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.1**.

## [3.7.0] - 2026-09-08

### Changed

- **One skill-lint classification policy across hosts**: CLI `mstar skill lint`, dsh skill-lint gate and drift Guard 5 now consume the shared Engine classifier `classifySkillLint` (exact `mstar-harness-core` → five-question exempt, `mstar-skill-authoring` → strict authoring, other `mstar-*` → runtime aliases, everything else → strict authoring). Identity is the resolved skill-directory basename — never the YAML `name` — so shipped runtime skills no longer receive conflicting dsh/CLI judgments; frontmatter and ephemeral-citation checks stay active in every profile and dsh content-blind repair behavior is unchanged.
- **Real-corpus parity + drift sensitivity evidence**: before/after lint decisions recorded on the shipped corpus (pre-fix dsh failed 15/20 `mstar-*` skills in authoring mode; candidate dsh, CLI and Guard 5 all pass the 18 runtime skills with 0 violations), plus red probes proving an intentionally mismatched classification or a removed real heading fails the corpus guard.

- Version alignment with harness **3.7.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.0**.

## [3.6.3] - 2026-09-06

### Changed

- Replaced static synthetic credentials in security tests with locally generated disposable values (random tokens, locally signed JWTs, in-memory RSA and OpenSSH keys), preserving every detection and redaction assertion without requiring an OpenSSH executable. CLI coverage now also asserts a tracked token is found and its value never printed.
- Reworded the placeholder-masking comment in the engine audit source and the mstar-audit prompt-injection rules to state the invariant without quoting attack phrasing; paired before/after classification checks keep the defensive behavior identical.
- Added an advisory HOL Plugin Security Scan workflow for pull requests, main-branch pushes, and manual runs, with a pinned Action, explicit Cisco skill analysis, an 80-point/high-severity target, and reports preserved on threshold failure. Repository-owned suppressions remain untrusted.
- Included the MIT license and a link to the shared security disclosure policy in the dsh package distribution.

- Version alignment with harness **3.6.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.3**.

## [3.6.2] - 2026-09-05

### Changed

- Version alignment with harness **3.6.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.2**.

## [3.6.1] - 2026-09-03

### Changed

- Version alignment with harness **3.6.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.1**.

## [3.6.0] - 2026-09-03

### dsh

- **`dsh-llm-fallbacks` upgraded to `0.4.1`** (the line adapted to `@deepseek-ai/dsh-*` `^0.1.2-rc.1`): the repo's devDependency and the dsh adapter's install spec are now the EXACT `0.4.1` (no caret). The unpinned add previously forwarded the dsh CLI's own manifest spec (`^0.3.5`), whose dist re-exports `installSettingsSection` from `@deepseek-ai/dsh-settings` — an export the rc.1 line removed — breaking the installed-artifact boot; the installed dsh e2e specs now also pin the fallbacks add and extend the shipped-surface probe to the native persona channel (`internal/get` + `request.persona`), so a published dist built on the superseded additive-section path is re-added pinned to the repo version instead of silently booting stale.
- Both dsh install e2e specs run green end to end against the real registry (previously failing on the `^0.3.5` re-export break).
- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.2-rc.1` and refresh the lock against the `0.1.2-rc.1` line (badge `0.1.2-rc.1`). Alpha.3 already removed the optional SQLite session persistence upstream — nothing to migrate, and no `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin is added (neither is published at `0.1.2-rc.1`). Remote / `dsh-api-remotes` stays; `host-apiproxy` stays out of the client-bundle INLINE_SAFE allowlist; `SessionEvent.ignorable` usage is kept.
- Lock converges to a single `0.1.2-rc.1` dsh line. `dsh-llm-fallbacks@0.4.0-alpha.1` (dev-time-only) still peers `^0.1.2-alpha.3`, and bun pins a prerelease range to the exact published version, so the three fallbacks-only peer-resident packages (`@deepseek-ai/dsh-api-session-controller`, `dsh-util-time`, `dsh-util-workspace-path`) are declared as `@mstar-harness/dsh` peers at `^0.1.2-rc.1` — all three are published at that tag and carry zero mstar imports, keeping the resolved graph on one line (the `peer-deps.spec.ts` single-line guard).

- Version alignment with harness **3.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0**.

## [3.6.0-alpha.4] - 2026-09-03

### Changed

- Documented **headless profile support**: the plugin mounts unchanged in the dsh headless profile (`dsh plugin --profile headless add @mstar-harness/dsh`) — all gates, the skill mount, the engine-status catalog, the harness-rules injection, and the 7 `mstar_*` tools ride `dsh-base` seams that headless inherits; verified on dsh 0.1.0-rc.6 (catalog row, harness-dir probe from the session cwd, dispatch-gate hard deny/pass, child dispatch).
- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.2-alpha.3` and refresh the lock against the `0.1.2-alpha.3` line (badge `0.1.2-alpha.3`). Alpha.3 removed the optional SQLite session persistence upstream — nothing to migrate, and no `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin is added (neither is published at `0.1.2-alpha.3`). Remote / `dsh-api-remotes` stays; `host-apiproxy` stays out of the client-bundle INLINE_SAFE allowlist; `SessionEvent.ignorable` usage is kept.
- Lock converges to a single `0.1.2-alpha.3` dsh line. `dsh-llm-fallbacks@0.4.0-alpha.1` (dev-time-only) still peers `^0.1.2-alpha.2`, and bun pins a prerelease range to the exact published version, so the three fallbacks-only peer-resident packages (`@deepseek-ai/dsh-api-session-controller`, `dsh-util-time`, `dsh-util-workspace-path`) are declared as `@mstar-harness/dsh` peers at `^0.1.2-alpha.3` — all three are published at that tag and carry zero mstar imports, keeping the resolved graph on one line (the `peer-deps.spec.ts` single-line guard).
- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.2-alpha.4` and refresh the lock against the `0.1.2-alpha.4` line (badge `0.1.2-alpha.4`). Alpha.3 removed the optional SQLite session persistence upstream — nothing to migrate, and no `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin is added (neither is published at `0.1.2-alpha.4`). Remote / `dsh-api-remotes` stays; `host-apiproxy` stays out of the client-bundle INLINE_SAFE allowlist; `SessionEvent.ignorable` usage is kept.
- Lock converges to a single `0.1.2-alpha.4` dsh line. `dsh-llm-fallbacks@0.4.0-alpha.1` (dev-time-only) still peers `^0.1.2-alpha.3`, and bun pins a prerelease range to the exact published version, so the three fallbacks-only peer-resident packages (`@deepseek-ai/dsh-api-session-controller`, `dsh-util-time`, `dsh-util-workspace-path`) are declared as `@mstar-harness/dsh` peers at `^0.1.2-alpha.4` — all three are published at that tag and carry zero mstar imports, keeping the resolved graph on one line (the `peer-deps.spec.ts` single-line guard).
- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.2-alpha.5` and refresh the lock against the `0.1.2-alpha.5` line (badge `0.1.2-alpha.5`). Alpha.3 already removed the optional SQLite session persistence upstream — nothing to migrate, and no `dsh-session-persistence-sqlite` / `dsh-client-runtime` pin is added (neither is published at `0.1.2-alpha.5`). Remote / `dsh-api-remotes` stays; `host-apiproxy` stays out of the client-bundle INLINE_SAFE allowlist; `SessionEvent.ignorable` usage is kept.
- Lock converges to a single `0.1.2-alpha.5` dsh line. `dsh-llm-fallbacks@0.4.0-alpha.1` (dev-time-only) still peers `^0.1.2-alpha.3`, and bun pins a prerelease range to the exact published version, so the three fallbacks-only peer-resident packages (`@deepseek-ai/dsh-api-session-controller`, `dsh-util-time`, `dsh-util-workspace-path`) are declared as `@mstar-harness/dsh` peers at `^0.1.2-alpha.5` — all three are published at that tag and carry zero mstar imports, keeping the resolved graph on one line (the `peer-deps.spec.ts` single-line guard).

- Version alignment with harness **3.6.0-alpha.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0-alpha.4**.

## [3.6.0-alpha.3] - 2026-08-31

### Changed

- Version alignment with harness **3.6.0-alpha.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0-alpha.3**.

## [3.6.0-alpha.2] - 2026-08-31

### Changed

- Version alignment with harness **3.6.0-alpha.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0-alpha.2**.

## [3.6.0-alpha.1] - 2026-08-31

### dsh

- Bump `@deepseek-ai/dsh-*` host peers to `^0.1.2-alpha.2` and migrate the client half off the removed `dsh-client-runtime` onto `dsh-client-store` / `dsh-client-ui-conversation` / `dsh-client-ui-renderer` / `dsh-client-ui-chat` (alpha.2 Remote/store seams). Drop `host-apiproxy` from the client-bundle INLINE_SAFE allowlist. Badge `0.1.2-alpha.2`.
- Bump `dsh-llm-fallbacks` to `^0.4.0-alpha.1`: its 25 peers re-anchor to `^0.1.2-alpha.2` (and `dsh-client-runtime` is dropped upstream), so the lock collapses to a single `0.1.2-alpha.2` dsh line.
- Demote `dsh-llm-fallbacks` to a dev-time-only dependency: dsh `0.1.2-alpha.2` natively covers subagent customization, so the fallbacks capability is strictly optional. `src/` carries zero imports of the package (runtime and type — the consumed surface is mirrored by local structural types kept in sync by the probe's exact-keys gate), `package.json` keeps it only under `devDependencies`, and `dist/` carries no import and no type reference. The activation contract is unchanged (separate second-command install).
- Refresh `@deepseek-ai/cordis` to `4.0.2` in the lock (host peers `^4.0.2`; the stale `4.0.1` pin predated the alpha.2 graph).
- Deliver role persona through dsh's NATIVE subagent persona channel: a role-matched start — the one-shot `start` AND the opt-in continuable `startContinuable` (`backgroundMode: 'continuable'`) — now merges the persona into `SubagentStartRequest.persona` (intercepted via the cordis `internal/get` service-read waterfall — the runtime object is never mutated), so dsh composes it as the scoped `deployment:persona` section that SHADOWS the deployment persona for role-matched children — the child embodies the role persona instead of coexisting with it — and persists + reapplies it on resume. The additive `mstar:role-persona` system-prompt section is removed. Capability-gated per surface: one-shot starts for providers without the native `persona` capability (out-of-process) skip the persona with one contained debug log; continuable starts gate on the native `prepareContinuable` contract instead; the start is never failed. Fallbacks stays enhancement-only (seeds + advisory); persona delivery is fallbacks-independent.

- Version alignment with harness **3.6.0-alpha.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0-alpha.1**.

### Changed

- **Catalog state plans/leases join cap**: the `<mstar_engine_status>` catalog state section (`renderEngineStatusCatalog`, `packages/dsh/src/gates/catalog.ts`) now caps the `plans:` / `leases:` joined rendering at `CATALOG_STATE_JOIN_LIMIT = 8` (exported from `packages/dsh/src/gates/_shared.ts` and shared by both joins via `joinCapped`), appending a final `+N more` overflow marker when a list is longer. At or under the cap the rendering is byte-identical to the previous unbounded output, and the empty `none registered` / `none active` copy is unchanged. Sparse-lease visibility: plans hidden behind the `plans:` overflow marker may still appear in the `leases:` line when the lease count is at or under the cap.

## [3.5.1] - 2026-08-28

### Changed

- Version alignment with harness **3.5.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.5.1**.

## [3.5.0] - 2026-08-28

### Changed

- Version alignment with harness **3.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.5.0**.

## [3.4.1] - 2026-08-27

### Changed

- **Anti-recursion precheck re-scoped to CALLER semantics (fixes #156)**: `composeDispatchGate` no longer feeds the host role-binding field into `antiRecursionPrecheck` as if it were the dispatching agent — on omp/OpenCode/Cursor that field (`agent` / `subagent` / `subagent_type`) carries the spawn TARGET, and target == `Execute as` is the documented compliant C5 dispatch pattern, so under `Enforcement: hard` every correct dispatch hard-blocked on `dispatch.anti-recursion.self-type`, while omitting the field hard-blocked on `dispatch.anti-recursion.empty-binding` (no spec-compliant binding existed). The composition now takes `caller` (the dispatching agent's OWN role) + `callerRequired`; the precheck runs only when a caller binding exists, and fails closed on an empty one only where the host contract mandates the binding (dsh). The `agent` option is removed — migrate callers to `caller`.
- **omp plugin**: Gate 2 (task dispatch) no longer runs the anti-recursion leg (omp's `tool_call` event carries no caller identity; the NEVER red line stays prompt-level via `mstar-dispatch-gates`), so the documented `agent: "<Execute as role-id>"` pattern passes under hard. The dispatch gate now ALSO honors the repo-level `.mstarc` / compass `enforcement: hard` (previously header-flag-only — a hard compass left Gate 2 unhardened, diverging from Gate 1 and dsh `resolveDispatchHard`), and soft-mode dispatch violations are warn-logged through the extension logger instead of silently dropped (opencode parity; the silent drop is why the #156 pincer stayed latent for five iterations).
- **OpenCode surface**: `validateDispatchAssignment` drops the `subagentType` plumbing (the spawn target is not an anti-recursion signal) and composes the repo-level `.mstarc`/compass hard setting below the Assignment header flag, matching the status-write gate and dsh. Compliant dispatches no longer warn `self-type` / `empty-binding`; a hard repo now escalates flag-less dispatch violations to error-level + `hardBlocked`.
- **dsh surface**: `dispatchGateCore` passes `caller: config.dispatchBinding ?? ''` with `callerRequired: true` — behavior unchanged (self-recursion critical; unset binding fails closed under hard). `mstar_dispatch_validate`'s `agent` param is now `caller` (the DISPATCHING agent's own role; omit when unknown).
- **Docs**: `mstar-dispatch-gates` records the caller-vs-target engine scope; `mstar-host/references/omp.md` gains the Gate 2 anti-recursion scope note; stale dsh `dispatchBinding` "precheck skipped" rows corrected to the fail-closed contract.

- Version alignment with harness **3.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.4.1**.

## [3.4.0] - 2026-08-27

### Changed

- Version alignment with harness **3.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.4.0**.

## [3.3.0] - 2026-08-25

### Harness

- `mstar-roles` role references are now **identity-first**: mission, scope, and NEVER rules lead each leaf role file; topic `mstar-*` skills moved from top-of-file "Required Skill Dependencies" into a trailing **Skill Preset (PM-Activated)** section. Skills are presets the PM controls via a new canonical Assignment `Skill presets:` field — omitted on an implementation / QC / QA round defaults to the role's `standard` preset; explicit `none` (or a trivial route) runs identity-only without topic skills. QC/QA role-owned procedure files (`references/qc-specialist/*`, `acceptance-gate.md`) are never preset-gated. `project-manager` keeps its required-reading list unchanged as core orchestrator.
- **dsh plugin**: the fallbacks seed mandatory-load line now matches the preset model — `Load mstar-roles (references/<role-id>.md) first — identity comes before skills; load topic skills only when the Assignment activates them via its Skill presets field.` (mirrored in `tests/fallbacks-seeds.spec.ts` and both READMEs; pairing hashes re-recorded).

- Version alignment with harness **3.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.3.0**.

## [3.2.6] - 2026-08-24

### Changed

- Version alignment with harness **3.2.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.6**.

## [3.2.5] - 2026-08-24

### Changed

- Version alignment with harness **3.2.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.5**.

## [3.2.4] - 2026-08-24

### Changed

- Version alignment with harness **3.2.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.4**.

## [3.2.3] - 2026-08-24

### Changed

- Version alignment with harness **3.2.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.3**.

## [3.2.2] - 2026-08-24

### Changed

- Version alignment with harness **3.2.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.2**.

## [3.2.1] - 2026-08-24

### Changed

- Version alignment with harness **3.2.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.1**.

## [3.2.0] - 2026-08-23

### Harness

- Renamed `mstar-plan-conventions` → **`mstar-conventions`** and `mstar-plan-artifacts` → **`mstar-artifacts`**: the two skills are general harness conventions (paths, artifacts), not plan-specific, so the `plan-` prefix was dropped. All live surfaces swept (`skills/**` load orders, index rows and cross-cites, `commands/**`, `AGENTS.md`, `README.md` + `README_CN.md` skill tables, `docs/cli.md`, `.cursor/` routing-eval fixtures + local validation, `scripts/` guards, engine/dsh/cli source comments and path literals, dsh test expectations). Historical changelogs and engine test-fixture prose are untouched — old names there are correct as historical record.

- Version alignment with harness **3.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.0**.

## [3.1.3] - 2026-08-23

### Harness

- **dsh plugin**: `@deepseek-ai/dsh-*` peers upgraded to the `0.1.1-rc.2` line (`^0.1.1-rc.2`; `@deepseek-ai/cordis` stays `^4.0.1`; `dsh-llm-fallbacks` stays `^0.3.0` — its 0.3.3 peers are `^0.1.1-rc.1`, satisfied by the rc.2 line). Verified against the `0.1.1-rc.1 → 0.1.1-rc.2` diff (deepseek-harness @ `b150a55`): the change is the unified image/Files request pipeline plus the permission-preset copy-and-default revert — the plugin consumes none of those surfaces (no image region reads, no attachment request payloads, no permission-preset default-copy helpers; the only `preset`/`permission` references are the `dsh-llm-fallbacks` role-seed registry and a dsh-core `/permission` command precedent), so zero adapter-code changes. Lock re-resolved to a single `0.1.1-rc.2` line — zero `0.1.1-rc.1` (and older) copies anywhere, no `dsh-client-web-react` holdover.
- **Engine public surface**: `redactSecrets` is no longer re-exported from the `@mstar-harness/engine` barrel (breaking for downstream imports of the bare package); the audit-module utility is now reachable via the new `@mstar-harness/engine/src/audit` subpath, and the `RedactResult` / `SecretFinding` types stay in the barrel. Barrel importers must migrate to the subpath.
- **dsh**: the audit seam (`packages/dsh/src/gates/seams.ts`) now imports `redactSecrets` from the `./src/audit` subpath instead of the barrel.

- Version alignment with harness **3.1.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.3**.

## [3.1.2] - 2026-08-21

### Harness

- **Anti-recursion fails closed on an empty host binding**: `dispatch.antiRecursionPrecheck` now returns a **critical** `dispatch.anti-recursion.empty-binding` violation when the host role-binding field (`omp task entry agent` / opencode `subagent` / cursor `subagent_type` / dsh `dispatchBinding`) is empty, omitted, or whitespace-only — the host cannot prove the dispatching agent is not recursing, so the dispatch must not proceed as if the NEVER red line held. `composeDispatchGate` no longer skips the precheck for empty bindings (the `if (agent !== "")` skip is removed); the precheck is the single decision point and runs for every Assignment-shaped text, including read-only (scout/explore) Assignments (no carve-out). A set binding equal to `Execute as` keeps the existing critical `dispatch.anti-recursion.self-type`; a set binding with an empty `Execute as` stays ok on the anti-recursion leg (field presence remains `validateAssignmentFields`' job).
- **OpenCode surface**: `validateDispatchAssignment` (via `composeDispatchGate`) now warns `dispatch.anti-recursion.empty-binding` at critical severity when the task tool carries no `subagent` / `subagent_type` key; under the Assignment's own `**Enforcement**: hard` the empty binding hard-blocks (`hardBlocked: true`). No `src` change — the hook already flows the default `""` binding through the engine composition.
- **dsh surface**: `dispatchGateCore` passes `config.dispatchBinding ?? ''` into the engine composition, so an unset binding now emits `dispatch.anti-recursion.empty-binding` (critical) on every Assignment-shaped dispatch — advisory in warn mode, `PreToolDecision { kind: 'deny' }` under hard. The boot-time warn string no longer claims the precheck is "skipped": an unset `dispatchBinding` under hard enforcement now fails closed until the binding is set. The Zod `dispatchBinding` schema is untouched.
- **dsh plugin**: `@deepseek-ai/dsh-*` peers upgraded to the `0.1.1-rc.1` line (`^0.1.1-rc.1`; `@deepseek-ai/cordis` stays `^4.0.1`; `dsh-llm-fallbacks` re-aligned `^0.2.0` → `^0.3.0` so its peers land on `^0.1.1-rc.1`). Verified against the `0.1.0-rc.8 → 0.1.1-rc.1` diff (deepseek-harness @ `528c682e06`): every consumed server-side package changed docs/package.json only, client-side consumed surface changed additively, and the `__ModuleLoader__` handoff survives — zero adapter-code changes. No checklist seam (credentials records, pi-ai auth, index-inject, session-projection) is consumed. Lock re-resolved to a single `0.1.1-rc.1` line — zero `0.1.0-rc.8` copies anywhere, and the `dsh-client-web-react` rc.7 holdover is eliminated (fallbacks 0.3.3 dropped that peer); `@oh-my-pi/*` / `@bufbuild/protobuf` resolutions are unchanged from the previous lock. No previously blocked mstar-dsh goals were unblocked by this line.

- Version alignment with harness **3.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.2**.

## [3.1.1] - 2026-08-20

### Harness

- **Slim `mstar:engine-status` digest**: the GLOBAL runtime-context digest (`engineStatusSummary` in `packages/dsh/src/gates/system-prompt.ts`) now injects the version watermark alone — `mstar engine status: v<version>` — plus, only when the session's workspace has an **active** workflow (`state.selection.kind === 'active'`), one compact `workflow <id> (<type>) <status> | plans: <id>(<status>) …` line. Idle sessions (no harness dir, empty/absent `workflows[]`, or a terminal/error selection) render the version line exactly; the catalog's terminal-mtime history fallback is structurally unreachable from this surface. The plans join is the selected snapshot's non-`Done` rows in catalog order, capped at 8 with a `+N more` overflow marker (`plans: none` when empty). Harness dir / enforcement / residuals / leases / direction / iteration-gate detail are dropped from this context — harness dir and enforcement remain in `mstar:harness-rules`, the rest in the pre-step catalog row.
- **`workflowType` / `workflowStatus` state fields**: `MstarHarnessState` gains two ALWAYS-present nullable fields carrying the selected snapshot's top-level `type` / `status` (populated from the snapshot the engine-status source already reads; `null` on selection error). The digest trusts `workflows[]` membership and renders the snapshot's **own** status word — a stale-but-registered terminal entry honestly shows e.g. `completed` — and a missing/unreadable snapshot degrades to the version-only line without throwing.
- **Lease-cap retirement**: `DIGEST_LEASE_CAP` and the leases join are removed from the digest (the leases `→` glyph leaves with them); `DIGEST_PLAN_CAP` is retained. The sibling `<mstar_engine_status>` pre-step catalog row (`renderEngineStatusCatalog`) is unchanged and stays uncapped.

- Version alignment with harness **3.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.1**.

## [3.1.0] - 2026-08-20

### Harness

- **Engine-status digest join caps**: the `mstar:engine-status` runtime-context digest (`engineStatusSummary` in `packages/dsh/src/gates/system-prompt.ts`) now renders at most 8 plan rows and 4 lease rows in catalog-array order, appending a final `+N more` overflow marker when the list is longer — the digest stays a bounded snapshot and truncation stays visible. At-or-under-cap output and the empty `none` / `none active` copy are unchanged; per-item `stripInterpolationHazard` screening and the compact residuals counts are untouched. The caps are module-level constants, deliberately not re-exported. The sibling `<mstar_engine_status>` pre-step catalog row (`renderEngineStatusCatalog`, `packages/dsh/src/gates/catalog.ts:288` plans join / `:300` leases join) stays uncapped by design: sharing the constants would close a `system-prompt.ts ↔ catalog.ts` import cycle, and duplicating them would fork the values — the sibling follow-up is registered on the v3.1.0 roadmap.
- **Agent-flow ledger tail read**: `readAgentFlow` now reads large ledgers (above the 64 KiB read gate) as a bounded latest-first tail — seek from EOF, align the window start to a line boundary, and double the window backward until it holds `limit` complete lines — so the catalog pays O(window) at the byte layer instead of parsing every historical line. Small ledgers keep the existing full-read path verbatim; both paths feed the same parse funnel, so tail/full parity is structural. Write path (append + 500-line truncation under the per-workflow lock) is untouched.

- Version alignment with harness **3.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.0**.

## [3.0.1] - 2026-08-20

### Harness

- **CI runs dsh test + typecheck again**: the link-farm era `dsh:link` call and the source-tree availability gate (`DSH_SOURCE_DIR` / `~/.dsh/source/current`) are gone — the rc.8 seam packages resolve from the public npm registry, so the dsh suite runs unconditionally in CI. The install e2e specs keep their self-skip when no `dsh` bin is on PATH. Test fixtures updated for the v3.0.0 `MstarHarnessState.project` field (5 sites across 4 specs), which had left `typecheck:tests` red on main.

- Version alignment with harness **3.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.0.1**.

## [3.0.0] - 2026-08-20

### Harness

- **dsh plugin**: `@deepseek-ai/dsh-*` peers upgraded to the `0.1.0-rc.8` line (`^0.1.0-rc.8`; `@deepseek-ai/cordis` stays `^4.0.1`). Local rc.7→rc.8 source review of consumed seams found no adapter-code break: the only consumed-surface change is `dsh-commands` `CommandRuntime.execute` gaining a required `images` argument (plugin registrations unaffected; test call sites updated) and an additive `CommandInvocation.attachments` field. Lock freshly resolved to a single rc.8 hoist (`dsh-client-web-react` stays at rc.7 — the latest published); `dsh-llm-fallbacks` moved 0.2.0 → 0.2.2 with the 9-key service-surface drift STOP gate updated in kind.
- Harness dir is uniformly `.mstar/` across the repo: maintenance docs moved under `.mstar/docs/`, the legacy maintenance root is gone, and probe/override docs no longer reference a legacy root name. `harnessDir` / `MSTAR_HARNESS_DIR` semantics unchanged — explicit override wins; probe order stays `.mstar/` → `.agents/` → `.plans/`/`plans/`.
- `drift-lint` roadmap-citation exemption now recognizes `.mstar/`-prefixed citations (gitignored roadmap/ADR docs); engine/dsh/opencode source citations updated to the new path.
- `.mstarc` now supports every harness directory symbol under `[config]`: `plan_dir`, `sdd_dir` (per-plan base), `iteration_dir`, `knowledge_dir`, `specs_dir` (authoritative — skips the candidate chain) alongside `harness_dir`. The engine resolvers (`resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir`) honor them from the nearest `.mstarc` at the harness dir or its parent; `mstar_path_resolve` reports the knowledge dir too.
- `.mstarc` `[config] enforcement=hard|soft` declares the repo hard-gate policy (invalid values ignored). Precedence: explicit Config > Assignment `Enforcement: hard` header flag (dispatch only) > `.mstarc` > iteration compass > warn-only — `.mstarc` `soft` is a local rollback against a hard compass, `hard` hardens flag-less dispatches and gates. New engine `resolveMstarcEnforcement` / `resolveRepoEnforcement`; dsh gates, opencode hook and omp hook now compose the repo policy.
- New gitignored repo-local config **`.mstarc`** (`[config] harness_dir=<dir>`) lets repos with a non-default harness root declare it programmatically — `resolveHarnessDir` honors it above probing (explicit `opts.harnessDir` / `MSTAR_HARNESS_DIR` still win), `sddWorkspace` follows, and the canonical `.gitignore` snippets (engine / CLI init fence / plan-conventions) ignore `.mstarc` by default. Resolution order SSOT updated in `mstar-plan-conventions` § {HARNESS_DIR} 解析顺序.
- Tracked `*.ts` / `*.md` files no longer cite gitignored harness artifacts (paths under `.mstar/` — status.json, plans/, sdd/, iterations/, knowledge/, references/, archived/, docs/): engine/host/test comments and docs now reference `{HARNESS_DIR}` / the consumer default or drop the local path; the drift-lint `.mstar/`-citation exemption is removed (the guard now enforces the rule), and AGENTS.md codifies it.

- Version alignment with harness **3.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.0.0**.

## [2.4.1] - 2026-08-17

### Harness

- **dsh plugin**: `@deepseek-ai/dsh-*` peers upgraded to the `0.1.0-rc.7` line (`^0.1.0-rc.7`; `@deepseek-ai/cordis` stays `^4.0.1`). Local rc.6→rc.7 source review of consumed seams found no adapter-code break (`createUserMessage` / `ToolExecution` / `PreToolDecision` / `PreStepDecision` / `FsWriteIntent` / dump-config `disabled: true` unchanged; `apps/cli/src` version-only). Lock purged every entry below `0.1.0-rc.7` — 62 unique `@deepseek-ai/dsh-*` packages, single hoisted copy each, 0 nested copies. Root `dependencies` stays engine-only.

- Version alignment with harness **2.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.4.1**.

## [2.4.0] - 2026-08-17

### Changed

- **dsh full support (docs)**: the `packages/dsh` README triple's Install section now documents the one-command CLI entry (`init --target dsh` — the two `dsh plugin --profile web add` installs, orchestrated) and what a user gets zero-config once both rows are installed: the 13 `mode: subagent` mstar role seeds with mirror-default personas (revertible in settings; runtime advisory reports overrides), plus a fresh-publish `minimumReleaseAge` window note (re-run init or pin the version). The installed-deployment e2e closes the loop: a real CLI install into a temp `DSH_HOME`, booted from the installed artifacts, asserts all 13 roles seeded with non-empty personas. Root README pair adds the dsh full-support one-liner.

- Version alignment with harness **2.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.4.0**.

## [2.3.0] - 2026-08-16

### Harness

- **dsh plugin**: pinned `dsh-llm-fallbacks` to `^0.2.0` (seed methods + the TUI client surface available at install; the 0.1.7→0.2.0 delta touches only the upstream TUI client — service/seeds/presets surface verified unchanged) and **zero-config mstar role seeds** — on fallbacks mount, the plugin declares the 13 `mode: subagent` mstar role seeds into the fallbacks seed registry (persona = the `harness-agents/` mirror `description` + one mandatory-load guide line; `{{...}}` interpolation-hazard personas skipped + warned, never declared). The declaration merge-preserves the currently-seeded non-mstar ids from the readback (e.g. the upstream bundled preset roles) — upstream `declare` replaces the whole registry, so preservation keeps preset ids seeded; it re-fires idempotently per fallbacks (re-)apply (HMR/fiber swap), never from a one-shot latch. The 7 preset ids and the mirror-derived 13 mstar ids are **test-enforced disjoint** (the coexistence suite asserts `Set(union).size === 20`) — both boot orders converge to the same 20-id fully-seeded registry.
- **dsh plugin**: the fallbacks adoption advisory is now **seeds-aware** — with the service present, the decision point first awaits the idempotent re-declare (closing the boot race) then reads the EFFECTIVE state and reports per mstar id: missing row (warn), seeded at default (silent, one debug), persona-overridden (warn + the revert entry: the `fallbacks/revert-seed` gateway / the settings-card rollback button); empty-persona warns fire only for non-seeded or overridden-empty rows; declare skips/conflicts (upstream code `persona-source`) merge into one warn. The structural `roles.list` read is preserved on the loader-fallback path (no service). Logger `mstar/fallbacks-advisory`. **Entry-surface note**: `runFallbacksAdvisory` (re-exported from the package entry) is now **async** — it returns `Promise<boolean>` instead of `boolean` (the service-present path awaits the idempotent re-declare before the effective-state readback); external consumers must await it.
- **dsh plugin**: `dsh-llm-fallbacks` registry dependency re-anchored to `^0.1.3` (was `^0.1.0-alpha.4`); the fallbacks-probe version-gate test re-anchored to the resolved `0.1.3` (the exact 6-key `FallbacksService` surface assertion is unchanged and remains the executable drift STOP gate). Dist keeps the type-only import — zero runtime imports of the package.
- **dsh plugin**: role-based subagent configuration via the optional `dsh-llm-fallbacks` plugin — two-command install contract (`dsh plugin --profile web add @mstar-harness/dsh` + `add dsh-llm-fallbacks`; fold-into-patch explicitly rejected — duplicate loader entry id boot failure / dual plugin instance). A role-matched `subagent/start` registers the configured `rolePersonas[executeAs]` persona as the child's agent-scoped `mstar:role-persona` system-prompt section; fallbacks unmounted degrades to the same Config-sourced injection with one debug log; `roleMap` is documented as a taxonomy bridge (logging + future rule-driven interop only). `subagent_fork` joins the default gated dispatch tools (`['subagent', 'subagent_fork']`) with settle pairing. `dsh-llm-fallbacks@^0.1.0-alpha.4` is a registry dependency with type-only imports — `dist/` carries no bundled runtime import (`--external` stays the guard). Persona values containing `{{...}}` are rejected at config validation (dsh strict interpolation hazard). Role→model override deferred to upstream `fallbacks-explicit-role-tool` / N-B1.
- **dsh plugin**: session-start harness context without copy-paste — a GLOBAL `mstar:harness-rules` system-prompt pointer section (order 2: after the deployment persona 0 / child role persona 1, before `plan:policy` 50) carrying presence / enforcement word / resolved `{HARNESS_DIR}` / one "read `skill://mstar-harness-core` first" directive, plus an `mstar:engine-status` runtime-context snapshot (watermark + iteration gate + one compact state line — a bounded projection over the catalog source, never the full status.json). Both register on the GLOBAL prompt layer (root session AND every dispatched child), resolve `{HARNESS_DIR}` **per assembly from the session workspace** (the zero-config default — no explicit `harnessDir` needed), carry zero complete `{{...}}` groups (every operator-controlled value is `{{…}}`-screened before embedding, STRICT interpolation safe even against hostile plan/iteration ids or compass prose), and the child-scoped `mstar:role-persona` section stays byte-stable (regression-loc…
- **dsh plugin**: the section's enforcement word is **live per assembly** — the section text is a provider that re-reads the compass (`resolveCompassEnforcement`, the same existing read the gates and the catalog use; no new config key), so a mid-session compass `soft`/`hard` flip appears in the next prompt assembly without re-registration — in zero-config and explicit-config deployments alike. The registrations' exact disposers are collected on the injection child, so an HMR re-apply disposes the old registrations before registering fresh ones (no duplicate-name throw, no stale closure). Injection degrades contained (service absent → one debug log; registration failure → warn; boot never affected).
- **dsh plugin**: new **goal bridge** (one-way mirror) — during an active iteration (steering compass `status: active|locked`), the root session goal now carries the COMPLETE flow objective (iteration id + `iteration-start → per-plan cycles → iteration-close → PR delivery → merge-ready` + the exit definition; never a sub-stage goal), so an operator driving autonomous Phase 2 sees the full exit contract in the goal UI. `maxGoalRounds` (flat Config key; absent → 256, aligned with the GoalService and ralph defaults; invalid values warn and fall back to 256) bounds the autonomous loop. The mirror is idempotent (get-first create; on objective drift the goal is REPLACED with a fresh one for the new iteration — a completed goal is `create`d directly, a live goal is `complete`d first then `create`d, so each iteration starts with a clean round budget — with a single stale re-read retry), root-filtered (`session.header.parentSession === undefined`; conversation forks conservatively excluded), and unidirectional: it only reads harness state and writes the goal — `{HARNESS_DIR}` / `status.json` stay SSOT. The goals service is an optional seam (`ctx.get('goals')` structural read — no new peer dependency): absent → boot unaffected + one debug log.
- **dsh plugin**: **blocked-goal advisory** — a `session/event` firehose consumer (workflow-ledger precedent) structurally filters the durable `goal/change` events (wire version 1; unknown versions silently skipped) and, when the goal is blocked (`operation: 'block'` or `goal.phase === 'blocked'`), logs ONE `mstar/goal-bridge` warn with the `blockedReason.code`, a bounded objective summary, and the `{HARNESS_DIR}/status.json` residual pointer (`residual_findings`) — the operator acts without reverse-engineering the host. Advisory-only: ZERO harness writes (the one-way mirror holds; status.json remains SSOT).
- **dsh plugin**: **planMode bridge** (one-way mirror) — during a Prepare window (an active steering iteration `status: active|locked` AND ≥1 plan row `Todo` in `{HARNESS_DIR}/status.json` — a registered plan not yet started), the root session is switched into plan mode (`ctx.get('planMode')` structural view — no peer dependency; `set` idempotent, `'noop'` when already in target — repeated evaluation at the `agent/session-start` + `subagent/start` decision points never churns `plan/mode` events); no active iteration or no Prepare window → plan mode OFF (the host default). Root-filtered (`session.header.parentSession === undefined`; conversation forks conservatively excluded), one-way: reads harness state, writes host session state only — `{HARNESS_DIR}` / `status.json` stay SSOT. A user's manual plan-mode selection (e.g. a host `/plan` toggle) is NOT special-cased — the bridge overrides it at the next evaluation point when it disagrees with the harness state (`'noop'` only avoids churn when the target already matches). The planMode service absent → boot unaffected + ONE debug log.
- **dsh plugin**: zero-config role personas — `subagent/start` decoration now falls back to the bundled `harness-agents/` mirror for role shells without a configured `rolePersonas` entry (shell file stem = role id; frontmatter `description` block scalar; `mode: primary` shells like project-manager excluded; interpolation-hazard defaults warned + skipped). Mirror shipped in the published tarball (`files` += `harness-agents`), cached per (path, mtime) with decision-point reads. Interop-log version assertion re-anchored version-agnostic (was hardcoded `0.1.0-alpha.4`).
- **dsh plugin**: warn-only fallbacks adoption advisory — when the optional `dsh-llm-fallbacks` capability is mounted, ONE bounded pass per apply reads the deployment's fallbacks row config (loader entry `options.config`, never the fallbacks plugin's module internals) and warns on taxonomy gaps: mstar roles missing from `roles.list` (id set mirror-derived, not hardcoded), declared roles with an empty persona, and legacy keys (`detectLegacyKeys` semantics via the applied service; skipped on the loader-fallback path). Unreadable row config → skip + one debug; never writes the fallbacks config; unmounted → not invoked. Logger `mstar/fallbacks-advisory`.
- **dsh plugin**: `/codebase-audit` now advertises the `simplify` input hint — the command frontmatter `input:` is `[simplify]` (was `[no args]`), so the dsh web client's claim UX invites the follow-up arg as ghost text instead of executing bare; docs/cli.md documents the variant (usage line + keyword table + examples).
- **dsh plugin**: the skill-lint gate now flags ephemeral citations — `lintSkillDoc` runs the engine `findEphemeralCitations` and reports each hit as a `skill.ephemeral.task-artifact` / `skill.ephemeral.sdd-deeplink` violation (severity `medium`) with the existing warn/hard gate semantics (advisory under warn, veto under hard); placeholder forms pass and the current `skills/` corpus stays zero-hit.
- **dsh plugin**: new **workflow / ralph gate** — a `tools/pre-execute` branch (before the subagent prompt branch, fixed `workflow`/`ralph` tool names) gates the remaining model-reachable fan-out that carries no Assignment text. Four-tier Config mode `workflowGate: off | warn | ask | hard` (default `warn` — advisory-only, never a surprise hard-block): P-a name allowlist (`workflowNames`; empty/absent ⇒ **every** name unknown, never "allow all"), P-b lease attribution (an `InProgress` plan without `execution_lease` coverage in the calling workspace is a workspace red line that preempts P-a/P-c and applies to ralph too — deny under `hard`, advisory under `warn`/`ask`), P-c first-seen ask (unknown name under `ask` → `{kind:'ask'}` through dsh's approval waterfall, fail-closed upstream; the cached allow/deny decision is reused, never a re-ask for a resolved name). The mode is the gate's OWN knob — the cross-cutting `Enforcement: hard` resolution does NOT escalate `workflowGate`. Fail-open edges are documented and never crash a compliant call: malformed args (workflow without `meta.name`, ralph without `objective`) → pass + ONE warn under every mode, no verdict row; unreadable `status.json` → P-b degraded + ONE warn, P-a/P-c still run.
- **dsh plugin**: every gated workflow/ralph call records ONE durable `workflow-verdict` ledger row (verdict vocabulary extended with `ask`: `ok` / `advisory` / `denied` / `ask` — "one ledger row per gated call"; `tool`, `workflow`/`objective`, `mode`, violation `code` never guessed). The P-c answer-observation seam: the gate cannot observe the ask outcome, so the workflow-ledger consumer's run-start observation IS the answer — an ALLOWED ask runs, the durable `tool-workflow/run-start` lands, and the consumer records the W-B2 `workflow-run` row AND caches `allow` for the run name; a DENIED answer produces no run → the next same-name call re-asks (fail-closed, no grant evidence, never an invented allow). Cache keys are the normalized (ASCII control chars stripped) UNCAPPED name at BOTH seams through one shared `normalizeWorkflowName` — a control-char name (`au<NUL>dit`) can never wedge the cache (asks once, observes under the same key), and >1024-char names still key on the full name (the ledger row display name is capped separately). Cache is apply-scoped (dies with the fiber / HMR reload).
- **dsh plugin**: workflow / ralph fan-out runs now land in the agent-flow ledger — a session-event consumer (logger `mstar/workflow-ledger`, registered at apply) maps the durable `tool-workflow/run-start|agent-start|run-end` session events into three new ledger kinds (`workflow-run` / `workflow-agent` / `workflow-run-end`; `childId` preserved, run name + member count + stopReason surfaced in the Event Log tab). Source of record is the session log (cold scan at apply + live `session/event` firehose, one delta cursor per session id — one row per `(runId, kind, seq)`), NOT the in-memory `workflow/*` emits. Observe-only (zero gating): a failing ledger write never crashes or alters a run; the `sessions` service absent (dsh-session mounting after the mstar row, or missing) degrades silently to one debug log with the consumer disabled. On `agent-start`, a once-per-run depth advisory warns when the child session's `delegationDepth` is ≥ 2 — observe-time only, never a refusal path.
- Internal `@mstar-harness/engine` devDependencies in cli/opencode/dsh now use the `workspace:*` protocol; the release-prep engine-spec sync step was removed.

- Version alignment with harness **2.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.3.0**.

## [2.2.0] - 2026-08-13

### Changed

- **dsh public release prep**: removed the `prepare` script from `@mstar-harness/dsh` (fresh-checkout `bun install` no longer fails on the gitignored engine `dist/`; the monorepo builds packages explicitly, matching cli/opencode), wired dsh into the release pipeline (`release-surfaces.ts` version surface + changelog, `release.yml` build/publish), and made the READMEs public — the private dsh-provider block and the private-mirror repo-URL install (`dsh-external/mstar-workflow`) are gone, replaced by the registry form `dsh plugin --profile web add @mstar-harness/dsh` (plus local-checkout dev install). Dropped a stray committed `.pnpm-store/` (gitignored now).

- Version alignment with harness **2.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.2.0**.


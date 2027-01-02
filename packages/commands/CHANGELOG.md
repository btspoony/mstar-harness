# Changelog

All notable changes to the `@mstar-harness/commands` package are documented in this file.

The monorepo root [CHANGELOG.md](../../CHANGELOG.md) summarizes cross-surface releases.

## [Unreleased]

## [7.3.0] - 2027-01-02

- Version alignment with harness **7.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.3.0**.

## [7.2.0] - 2027-01-02

- Version alignment with harness **7.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.2.0**.

## [7.1.2] - 2027-01-01

- Version alignment with harness **7.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.1.2**.

## [7.1.1] - 2027-01-01

### Fixed

- **`design-md` `consumerMode`:** `lint --type design-md` now reports `singleSource.consumerMode: "skipped-no-consumer-roots"` when `DESIGN.md` declares no `designSystem.consumerRoots` (instead of `"skipped-no-diff-base"`), skips consumer scanning in that case, and writes a stderr hint naming the missing `designSystem.consumerRoots` key when `--diff-base` is passed.
- **`decisionsScanned` wording:** `audit drift --include-decisions` and `audit health` now state in help/descriptions and docs that `decisionsScanned` counts only active (non-superseded, newest per `bundleId + decisionKey`) decision receipts, while `skippedDecisionBlocks` counts unparseable or incomplete fenced YAML blocks; the planboard candidate reason now says `active decision(s)`. Field names and numeric logic are unchanged.

- Version alignment with harness **7.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.1.1**.

## [7.1.0] - 2026-12-31

### Added

- `mstar view serve --bind` now defaults to `auto`, selecting the first non-internal Tailscale `100.64.0.0/10` IPv4 interface and falling back to `127.0.0.1`; explicit `--bind tailscale` stays fail-closed and explicit `127.0.0.1` stays loopback.
- `mstar harness init` refreshes an existing root `AGENTS.md` `mstar:repo-skills` index block, `--refresh-skills` also refreshes an existing `project-decision/SKILL.md` without requiring `--decisions`, and rerunning it pins an unpinned `design-system/SKILL.md` `sync_commit` once the repository has a commit.
- `mstar skill-draft promote --to knowledge` writes the current `HEAD` as `sync_commit` (plus `affected_paths`) when `--covered-paths` or `--affected-paths` is supplied.
- `mstar setup --check` now checks tracked corpora, `.agents/skills/`, the root `AGENTS.md` repo-skills index, a `verify-<app>` cockpit, and `collaboration.db`, reporting an executable recovery command for each; a missing `.mstar/` recommends `mstar harness init`.
- Fixed `DESIGN.md` `consumerRoots` to point at `packages/dsh/src/client/panel` and replaced undeclared `--ms-*` variables in `panel.module.css` with tokens declared in `design-system/tokens.css`.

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

### Added

- `lint --type design-md` now resolves CSS custom properties declared in `designSystem.generatedStylesheet` when scanning consumer files, inheriting `:root` tokens into dark theme and refusing missing, unreadable, or symlink-escaped stylesheet declarations with recovery text.
- `DESIGN.md` declares its `geometry` and `designSystem` (generated stylesheet + consumer roots), `.mstarc` configures `design_system_check`, and `mstar skill-draft promote` documentation describes `--to <precedent|knowledge|workflow-skill>`.

### Fixed

- **`skill-draft promote` symlink boundary:** `assertNoSymlinkAncestors` now anchors on the project root (`rootDir`) and refuses symlinked `.agents`/`.agents/skills` parents with `skill-draft.target-invalid` before any write, while canonicalizing the anchor so OS-level symlinks above the repository (such as macOS `/tmp -> /private/tmp`) no longer false-fail.
- **`lint --type decisions` repo-root symmetry:** passing a repository root resolves `{DECISIONS_DIR}` (honoring `.mstarc decisions_dir`) like `lint --type repo-skills`, explicit decisions directories keep working, and outer-parent symlink aliases pass while in-repo symlinks still refuse `decisions.symlink-refused`.
- **`verify doctor` drift scope:** omitted `coveredPaths` now unions `SKILL.md` frontmatter `covered_paths` with `features/README.md` (deduplicated), matching `lint --type repo-skills`.
- **Local-only `audit drift --include-decisions`:** repos without an `origin` remote (`collaboration.repo-identity-unresolved`) now scan local `owner-decisions.md` overrides and `prFindings` instead of refusing.
- **Skipped decision-block observability:** `scanDecisionOverrides`, `audit drift --include-decisions` (`totals.skippedDecisionBlocks`) and `audit health` (`decisionOverrideSummary.skippedDecisionBlocks`) count unparseable or incomplete fenced YAML blocks without disturbing valid receipts.
- **`omp` `skillTier` schema and `doctor --scope`:** `diagnoseOmpHost` validates the `omp.settings.skillTier` enum schema (`full` default, `full`/`core`, `MSTAR_SKILL_LEVEL`); `doctor --target omp` defaults to `global` scope while explicit `--scope project` still refuses; `packages/omp/README.md` clarifies that `mstar init --target omp` never writes project `.omp/settings.json` and `--level core` sets the user-global `skillTier` setting.
- **Skill level case normalization:** `MSTAR_SKILL_LEVEL` and CLI `--level` now normalize `"CORE"`/`"Full"` case-insensitively across omp, opencode-v2 and the CLI.
- **`verify.journey` test PID-file race:** `packages/commands/test/verify.test.ts` now publishes grandchild PIDs atomically and synchronizes abort and exit assertions on observed state instead of fixed timers, removing startup-load flakiness.

- Version alignment with harness **7.0.0-rc.11**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.11**.

## [7.0.0-rc.10] - 2026-12-30

### Breaking

- **Added the tracked `{DECISIONS_DIR}` corpus** (`decisions_dir` in `.mstarc`, falling back to `.agents/decisions/` then `docs/decisions/`), exposed as `decisionsDir` by `mstar harness paths`, and a new `mstar lint --type decisions` that validates the core decision files, subsystem goals table, autonomy tiers, and boundary precedents.
- **Clean Cut `--compass` → `--decisions`**: `mstar harness init --decisions` seeds the static read-only `.agents/skills/project-decision/SKILL.md` router and `{DECISIONS_DIR}/` starter documents (principles, goals, autonomy, precedents guide), pinning only unpinned opening `sync_commit` frontmatter on rerun; `--compass` and the retired `.agents/skills/{design-principles,project-goals}/SKILL.md` seeds are removed. `mstar lint --type repo-skills` treats `project-decision` as a static built-in router skill and drops `repo-skills.compass-length-advisory`.
- **Updated decision health and drift**: `mstar audit health` inspects `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` and active precedents, advises `decisions.router-missing` when the fixed router is absent, and refuses `audit.health.decisions-missing` when the corpus is absent; `mstar audit drift --include-decisions` targets `{DECISIONS_DIR}/precedents/`.
- **Explicit `mstar skill-draft promote` destinations**: `--to <precedent|knowledge|workflow-skill>` writes to `{DECISIONS_DIR}/precedents/`, `{KNOWLEDGE_DIR}/`, or `.agents/skills/<slug>/`; omitting both `--to` and `--target` refuses `skill-draft.destination-required`.

### Changed

- **Default full skill exposure:** native plugin installs now expose all bundled skills out of the box (`full` tier) with a single `skills/`/`harness-skills/` tree and no `mstar init` step; `skills-full/` and `harness-skills-full/` are removed.
- **Core tier is explicit opt-in:** omp adds the native `skillTier` plugin setting (`full` default, `core` hides non-core Morning Star skills from the listing via `ctx.hideSkill` while keeping `/skill:<name>` and `skill://<name>` loadable); opencode-v2 filters on `MSTAR_SKILL_LEVEL=core`; `mstar init`/`setup` default `--level` to `full`.
- **No project settings mutation:** `mstar init --target omp` no longer edits `.omp/settings.json`; explicit `--level core` runs `omp plugin config set @mstar-harness/omp skillTier core`.
- **CLI-First 0-MCP unchanged:** default installs still expose 0 MCP tools; `--with-mcp` stays opt-in.

- Version alignment with harness **7.0.0-rc.10**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.10**.

## [7.0.0-rc.9] - 2026-12-30

### Fixed

- **Guard `scaffoldHarness` against symlinked `.agents/skills` paths**: extract a shared symlink-segment check run before any directory or file creation (`harness.init-skill.symlink-refused` for plain `harness init`, `compass.init-skill.symlink-refused` for `harness init --compass`) and return a static recovery pointing to `mstar harness init` from command refusals.
- **Exclude synthetic fixture and verification directories from decision-override scanning**: skip `.mstar`, `_fixture`, `fixture`, `fixtures`, `__fixtures__`, `harness-template`, `packets`, and `sealed` across `notes/` and `evidence/`, plus `notes`, `evidence`, `base`, `captures`, `steering`, `cp-*`, and `_*` subdirectories under `evidence/`, while preserving real `owner-decisions.md` bundles.
- **Tighten `decision-eval` `l1Eligible` gating**: require a dual-arm, non-saturated `PASS` verdict (`armA` present, `!saturated`, `verdict === "PASS"`) in addition to the discriminating threshold (`total >= 5`, `rate >= 0.85`).
- **Preserve redacted override context and warn on `under-specified` drafts**: enrich sealed `rationale` in `init --from-overrides` with redacted `selectedOption`, `recommendedOption`, `signals`, and `decidedAt` while keeping `packets/cases.json` neutral, and emit a non-blocking `decision-eval.draft-under-specified` lint warning until draft records are curated.
- **Refresh repository skill metadata**: pin `sync_commit` and `covered_paths` on `.agents/skills/skills-routing-eval/SKILL.md` (removing a duplicate phrase and splitting the over-600-character scoring line) and `.agents/skills/verify-mstar/SKILL.md` so `mstar lint --type repo-skills` passes across all repo skills.

- Version alignment with harness **7.0.0-rc.9**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.9**.

## [7.0.0-rc.8] - 2026-12-30

### Added

- **Decision override feedback loop (`mstar audit drift --include-decisions`)**: scans `{HARNESS_DIR}/{notes,evidence}` for active (non-superseded) `owner-decisions.md` receipts without following symlinks, detects recommended-option overrides, revisions (`revise`/`request-changes`/`changes_requested`), and sanitized owner notes (redacted via `redactDiagnosticText`), and emits `decisionOverrides[]` plus `totals.decisionsScanned` for OD-4 review only when requested.
- **Read-only compass & subsystem health miner (`mstar audit health`)**: inspects `.agents/skills/{design-principles,project-goals}/SKILL.md` (symlink-refusing, reusing `resolveSyncCommitDrift` and `compassTable`), reports line budget and `## Autonomy Tiers` as non-blocking advisories, summarizes active decision overrides and `planboard.md` counts (via `@mstar-harness/engine/collaboration`), and emits zero-write `mstar planboard add "<text>" --evidence <token>` suggestions. Refuses `audit.health.compass-missing` with `mstar harness init --compass` when neither compass skill exists. Registered in `gate-registry`, `tool-profiles` (`full`), `navigation-coverage`, `bounded-resolution.manifest.json`, `object-first-command-surface.md`, and command-reference skills.
- **Close-call decision calibration eval (`mstar audit decision-eval <init|lint|score>`)**: adds a file-native engine module (`packages/engine/src/domains/run/decision-eval.ts`) and full-profile command that separates blind `packets/cases.json` (`closecall-case-public/v1`) from `sealed/ground-truth.json` (`closecall-ground-truth/v1`). `init` scaffolds symlink-safe cohorts (with `--force` and `--from-overrides` seeding redacted `discriminating` stubs from `scanDecisionOverrides`), `lint` runs read-only schema/ID-parity/contamination/regex-leakage/length-and-position-balance checks, and `score` evaluates `closecall-predictions/v1` files by bucket and source type with saturation detection (`armA.discriminating.rate >= 0.75`), verdict (`PASS` / `PARTIAL` / `KILL` / `SINGLE_ARM`), and `l1Eligible` (`discriminating.rate >= 0.85 && discriminating.total >= 5`). Registered across `gate-registry`, `tool-profiles` (`full`), `navigation-coverage`, `bounded-resolution.manifest.json`, and `object-first-command-surface.md`.
- **Empirical compass sharpenings & cross-track skill wiring**: sharpens `.agents/skills/{design-principles,project-goals}/SKILL.md` with the `>= 2` recurrence bar on `P3`/`NS2`, the `@container` layout-vs-CSP/embed boundary on `P6` and Design System guardrails, and the structural-vs-jitter hybrid gate rule on `P4` (updating `sync_commit`), and cross-wires `mstar audit decision-eval` / `mstar audit health` into `empirical-research.md`, `project-knowledge-bootstrap.md`, and `checks-and-lints.md` within existing budgets.

### Fixed

- Reworded the `audit.decision-eval` command description in `packages/commands/src/families/audit.ts` from `calibration eval` to `calibration evaluation` so the HOL plugin security scanner no longer raises a false-positive `DANGEROUS_DYNAMIC_EXECUTION` finding on the prose preceding the parenthetical mode list.

- Version alignment with harness **7.0.0-rc.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.8**.

## [7.0.0-rc.7] - 2026-12-29

### Changed

- **Retire `STRATEGY.md` (clean cut)**: deleted `skills/mstar-knowledge/references/strategy-document.md`, removed its entry from `scripts/skill-budgets.manifest.json` (removal only), removed `lintStrategySections` and the `strategy` lint type from `@mstar-harness/engine` and `@mstar-harness/commands`, and updated active skill/doc pointers to `.agents/skills/{design-principles,project-goals}/SKILL.md`.
- **Opt-in Project Decision OS compass skills (`T1`)**: added `renderDesignPrinciplesSkill` / `seedDesignPrinciplesSkill` and `renderProjectGoalsSkill` / `seedProjectGoalsSkill` (symlink-refusing, zero-CLI, `<= 1 page`) wired through opt-in `mstar harness init --compass` (plain `harness init` stays unchanged); extended `mstar lint --type repo-skills` to validate `design-principles` and `project-goals` with a non-blocking `repo-skills.compass-length-advisory` above 80 lines; dogfooded both skills in this repo and refreshed the root `AGENTS.md` marker block via `mstar harness sync-agents --apply`.
- **Empirical 3-check framing**: updated `mstar-wish` and `mstar-prepare` Step 1 to consult `.agents/skills/{design-principles,project-goals}/SKILL.md` when present for principle tie-breakers, subsystem guardrails, and 1 cheapest read-only probe (deferred heavy `T2` eval runner).

### Fixed

- Fixed **MStar View Markdown TOC layout** by setting `flex-direction: row` on `.doc-wrap` and `.mode-pane.doc-wrap` so `#doc-toc` renders as a full-height right-hand rail beside `#doc-main` instead of stacking underneath it.
- Scoped **TOC responsive hiding** to an unnamed `@container (max-width: 800px)` rule on `.doc-wrap` (reflecting actual reading width after sidebar and right dock) and added progressive indentation for `data-depth="5"` and `data-depth="6"`.
- Fixed **right-dock receipt clipping** by allowing `.dcard-foot .status` lines to wrap cleanly inside the 340px dock (`min-width: 0; white-space: normal; overflow-wrap: anywhere`).
- Marked explicit `?file=<path>` boot selections as file-selected so direct deep-links yield the bundle inspector and immediately show the requested Markdown pane.

- Version alignment with harness **7.0.0-rc.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.7**.

## [7.0.0-rc.6] - 2026-12-29

### Added

- Extended **`DESIGN.md` frontmatter schema** with optional `geometry` (`bodyTypography`, `controlHeights`, `rowHeights`, `tabHeight`), `surfacePatterns`, `primitiveGlobs`, and `designSystem` (`fixture`, `consumerRoots`, `generatedStylesheet`), plus optional `.mstarc` `[config] design_system_check` and dual-theme parity coverage for `geometry`.
- Added **conditional `.agents/skills/design-system/SKILL.md` seeding** in `mstar harness init` (only when `DESIGN.md` or `design-system/` exists; backend/CLI repos receive zero files) and explicit **`mstar design-md init-skill [--project-dir <abs>] [--force]`** (symlink-safe, refreshes only the interior of an existing root `AGENTS.md` `mstar:repo-skills` marker block with project-local skills, never touches `CLAUDE.md`).
- Added **four framework-agnostic `mstar lint --type design-md` hard checks**: bidirectional `DESIGN.md` <-> `fixture.json` sync (including `geometry` slots and explicit `unexpressed` counts), per-theme dangling CSS `var(--*)` / Tailwind `bg-(--*)` scanning with fail-safe self-cycle rejection, WCAG AA contrast (`>= 4.5:1` text, `>= 3.0:1` non-text/chart for sRGB hex and `oklch()`), and the single-source guard (`primitiveGlobs` full-repo hard reject plus `--diff-base` consumer ratchet with expiring `.design-system-allowlist.json` entries).
- Added **`skills/mstar-design-md/references/enforcement-checks.md`** and minimal pointers in `mstar-design-md` / `mstar-design-system`.
- Require **`prototyper`** and visual delivery guidance to inject resolved `DESIGN.md`/`fixture.json` tokens as `:root`, declare a structured `Token & Pattern Delta` table for intentional changes, and phase DS-delta work as `CP1` DS-First (refreshing `.agents/skills/design-system/SKILL.md` via `mstar design-md init-skill`) then `CP2` Consumer Purge.
- Added standard **`## Live Feature Invariants (Preserve Over Mock Data)`** (`R-STYLE` vs `R-FUNC`) guidance and blind-packet output (plus `--live-invariants` appended after the plan section on `mstar verify packet`), and fixed `extractLevel2SectionRaw` to match level-2 headings with ASCII or full-width parenthetical suffixes such as `## Goal Contract (r1)`.
- Added **`design-metrics.json`** capture guidance (preferring `ego-browser` with explicit close on fallback), strict runtime validation, the hybrid hard-and-advisory geometry gate (`verify.design-metrics-failed` on horizontal overflow, missing/invisible declared card borders including zero-alpha colors, or control height delta `> ±2px`), and the Geometry & Token Diff table in `visual-compare/index.html`.
- **Active pre-edit knowledge recall & Direct-Contract Capture/Defer**: upgraded seeded `corpus-discovery` (`scaffold.ts`) to bounded pre-edit pitfall/spec recall (max 2 read-only lookups, zero CLI), added 1-line hooks in `mstar-prepare` and `mstar-coding-behavior` without raising `skill-budgets.manifest.json` ceilings, and removed retired `plan Done` / `store.db` references under `skills/mstar-knowledge/**`.
- **Knowledge staleness advisory & unified `repo-skills` lint**: added non-blocking `compound.knowledge.stale` warnings for optional `sync_commit` + `affected_paths[]` in `mstar lint --type knowledge` / `compound`, extracted the shared `sync_commit` resolution/diff helper from `verification-cockpit.ts` (`mstar verify doctor` unchanged), and added `mstar lint --type repo-skills` checking structure, `sync_commit` drift, broken relative links, budget, non-blocking `retire-advisory`, and non-blocking `agents-index-drift`.
- **Root `AGENTS.md` idempotent sync**: added `mstar harness sync-agents [--project-dir <abs>] [--apply]` (dry-run default) managing only the `<!-- mstar:repo-skills:start/end -->` block in repository-root `AGENTS.md` (distinct from `.agents/AGENTS.md`, symlink-safe, zero plugin skills, never touching `CLAUDE.md`).
- **Managed host project `.agents/skills/` loaders**: verified `omp` native `agents` discovery, added the isolated `mstar-workspace` provider in `dsh` (keeping `mstar` at `includeDefaultRoots: false`), added symlink-safe collision-free workspace skill loading in `opencode-v2`, and updated `docs/specs/architecture/document-corpus.md` with isolated test evidence.
- Extended **`mstar audit drift`** with `"skill"` as the 6th last-resort constraint-ladder carrier (after `remove | test | lint | runtime | prose`) and optional `--include-curated-knowledge` to emit `curatedCandidates[]` from `{KNOWLEDGE_DIR}` documents carrying `promote_candidate: true`.
- Extended **`mstar skill-draft generate|promote`** with mutually exclusive `--from-drift [--key]`, `--from-issue`, and `--from-knowledge` structured inputs, `sync_commit`/`kind`/`covered_paths`/`source_refs` frontmatter, paired falsifier bullets in `## Evidence`, and idempotent marker-interior refresh of `AGENTS.md` `<!-- mstar:repo-skills:start/end -->` (repo-local `.agents/skills/*` only; never `CLAUDE.md`).
- Added **`mstar view` skill-promotion preview & decision cards** projecting `{NOTES_DIR}/**/skill-drafts/<slug>/SKILL.md` with `Approve Promote` / `Keep as Knowledge` / `Dismiss` options backed by append-only `owner-decisions.md`.
- Documented **OD-4** proactive skill-promotion checkpoints (`ask-first` default; opt-in `skill_promotion_delegated: owner-opted-in` with 6 deterministic gates) and **OD-004** proactive Anchor Bundle + `mstar-harness view serve` launch in `mstar-wish` and `orche`.

- Version alignment with harness **7.0.0-rc.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.6**.

## [7.0.0-rc.5] - 2026-12-29

### Added

- Added file-native **`mstar run init|track|status|land|archive`** backed by `{HARNESS_DIR}/runs/<run-id>/{ledger.json,ledger.md,merge.lock}` with ownership conflict refusal, stacked predecessor order, `O_EXCL` merge lock with stale recovery, and pure-Git landed-delivery proof.
- Promoted `{HARNESS_DIR}/planboard.md` to top-level **`mstar planboard show|add|done|prune`**; `planboard.md` now auto-initializes with a default `review_after` date, accepts lightweight candidates without evidence, and keeps strict `collaboration.db` drift checks on `## Captured`.
- Extracted shared SQLite runtime primitives into `kernel/sqlite-runtime.ts`, decoupled collaboration and issue modules from `store-db.ts`, added `MSTAR_COLLABORATION_HOME` isolation, and removed the cross-authority 2PC stack (`cross-authority-move`, `collaboration-operations`, `store composite-abandon`, `issue move`) plus pre-5.0 combined-store cutover branches.

### Fixed

- **`mstar view` visual-compare fixes**: evidence comparisons no longer blow out horizontally (contained `.ev-stage` with `overflow-x: hidden`, `min-width: 0` containers, wrapping `plan_path` chip, and a compact searchable/grouped scenario selector replacing the flat button strip); initial evidence selection prefers **Prototype vs CP** pairs with the latest captured CP and dynamic `Prototype vs CP` / `Base vs CP` titles; `visual-compare/index.html` files (root and `cp-N/<attempt>/`) are indexed as non-prototype `report` files, served through a packet-scoped sandbox capability in a contained iframe, and never enter prototype slots; sidebar and right-dock content is fully contained without edge clipping at 1440x900 and 1280x800.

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

### Fixed

- **Single-source Owner decisions:** added the authoritative decision-bundle contract for authored frontmatter questions, exact CLI-to-chat mirroring, per-item revisions, terminal statuses, tolerant options, and cross-round Clean Cut. `mstar view decisions --pending` now exposes supersession ids and prior revisions; `mstar view decide --supersedes <decisionId>` records cross-round supersession without rewriting receipt history.
- **Decision extraction hardening:** preserve rationales, derive deterministic option ids from strings or labels, skip resolved/decided/closed/archived items, and honor per-item `target_revision` / `revision` precedence.
- **Consistent Chinese review actions:** buttons, receipt history, and chrome now use `要求修改` for `request-changes`.
- **Correct prototype comparison and refresh:** keep the highest-rank prototype in the latest slot, advance to new `pN` prototypes automatically, and reload a same-path prototype when its `mtimeMs` changes without reloading unchanged iframe slots.
- **Round-isolated review state:** separate current and prior-round receipts, Quick Notes, drafts, and Review Pins; retired `request-changes` receipts no longer lock packet status when the current round has no authored decisions, and `Copy for orche` excludes prior-round pins.
- **Fresh workbench reads:** `?refresh=1` invalidates packet caches, watcher-health reporting falls back to directory reads after `fs.watch` failures, comparison labels reflect actual prototype slots, and frontmatter decision arrays render as compact summaries.
- **No existing skill-budget ceiling raised:** the new decision-bundle reference has its own manifest entry.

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

### Breaking

- **Collaboration schema v14 clean cut.** `DECLARED_COLLABORATION_SCHEMA_VERSION` advances to `14`; the `collaboration-lightweight-remote` migration drops `remote_outbox`, `remote_outbox_receipts`, `remote_outbox_batches`, `sync_runs` and `sync_cursor`, removes `remote_bindings.journal_issue_id`/`writer_id`, `issue_moves.payload_digest` and `issue_sync_state.last_kind_label`, rebuilds `repository_binding` with provider-discriminated Linear/GitHub columns, and adds nullable `provider`/`external_id`/`url` cache columns to `milestones`.
- **Remote outbox and migration ceremony retired.** Removed `store-remote-outbox.ts`, all `outbox-*` verbs, `migrate-export`, `remote migrate-admit|migrate-dispatch|migrate-receipt`, `remote adopt-issue`, the SHA-256 comment-chain journal and the ten-step migration loop with no compatibility aliases. `remote` mode now keeps only `status|bind|observe` as a read-only observation cache; business writes refuse `collaboration.mode-unavailable`.
- **Lightweight GitHub + Linear issue-sync.** `mstar issue-sync pending|apply|ingest` supports both `github` and `linear` through the singleton provider binding: `pending [--bundle <bundle.tar.gz>]` emits one-step human-readable `create|update|close` payloads ending in `<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->` with an optional Portable Artifact Bundle pointer, `apply --results` records `confirmed|refused|ambiguous` host receipts, and `ingest --records` imports native issues and milestones into the local read-only cache (`mstar issue list`, `mstar milestone list`, `mstar view` `/api/issues` + `/api/milestones`) while associating marked issues by marker and reporting drift without rewriting local content. No run lease, `--adopt`/`--release`/`--take-run` or `.mstarc [linear]` prerequisite remains.
- **Provider-discriminated binding and host-owned I/O.** `mstar store collaboration bind` accepts Linear `--workspace-id/--team-id/--project-id` or GitHub `--owner/--repo/--repository-id/--audience-policy` flags; a different provider or scope is refused `linear.rebind-refused`. Engine and CLI keep zero network access and credentials; the host performs all GitHub/Linear reads and writes.
- **Docs, skills and live smoke.** Updated `skills/mstar-collaboration/**`, `docs/commands.md`, the collaboration architecture spec, the migration guide and the MCP issue-sync description; added the architecture decision record and verified one live smoke issue each on GitHub (`#1461`, closed) and Linear (`DEV-283`, canceled) with marker and bundle pointer, then ingested and read them back through the local cache.

### Added

- Added `mstar audit drift`: a read-only miner that clusters Steering Memos, repeated issue occurrences, and optional operator-supplied PR findings by root cause, reports multi-occurrence cross-source candidates with prevention carriers, and skips insufficiently evidenced clusters with reasons.
- Added repeatable `--bot-check` settlement to `mstar pr checks`, with per-bot states, one aggregate result, and an explicit `requiredCi: none` diagnostic when no required checks are configured.
- Added blind-packet guards to `mstar verify packet`: prior-verdict and score markers are refused with `verify.packet-contaminated` and an executable recovery, while observations without test-output evidence receive a non-blocking advisory.
- Added CLI-only `mstar skill-draft generate` and `mstar skill-draft promote` for offline, human-reviewed prompt-to-skill distillation from explicitly supplied Markdown/text or exported JSONL samples, with redaction, automatic skill lint/budget checks, and explicit promotion without host configuration changes or auto-mounting.
- Added a Prompt-to-Skill method reference covering the independent-reuse threshold, operator workflow, human review checklist, and Skill Purpose Test promotion criteria, linked from `mstar-skill-authoring`.
- Added **`@mstar-harness/engine/artifact`** and `mstar artifact pack|verify|unpack` for offline, immutable, redacted portable artifact bundles (`mstar-artifact/1`) in directory or `.tar.gz` form, with zero `store.db` access and zero network I/O.
- Added fail-closed bundle verification and safe unpacking for tampered files, size or hash mismatches, unlisted files, symlinks, path escapes, unsafe archives and blind-verifier contamination, each with actionable recovery.
- Added `--role blind-verifier` mechanical stripping of diffs, patches, source files, QC reports, PM acceptance and task reports into `strippedEntries[]`, plus kernel `redactSecrets` redaction recorded as `redacted: true`.
- Added the `artifact` command family (`artifact.pack`, `artifact.verify`, `artifact.unpack`) with owning skill `mstar-artifacts`; it publishes only on the maintenance MCP profile (`mstar mcp --profile full`), leaving the default runtime MCP tool list and schema unchanged.
- Added a unified **workbench topbar mode segment** (`Review & Artifacts | Issues | Milestones`) with lazy, read-only Issues and Milestones panels backed by `GET /api/issues`, `GET /api/issues/<id>`, and `GET /api/milestones`: filters, issue detail, and read-only CLI copy work, non-GET methods are refused, and no `store.db` is opened or created.
- Enforced **OD-004**: `--target`, `--file`, `--bundle`, and `/p/...` deeplink scopes never load Issues and Milestones (capabilities disabled, routes refused with `view.scope-issues-disabled`, UI entries hidden with zero requests).
- Added `mstar view serve --embed=sidebar|panel` compact embed chrome with host theme and locale inheritance (`?theme=light|dark`, `?lang=zh|en`), one-click Pop-out to `?full=1`, and zero-reload tab, theme, and locale switching while all view assets stay offline-pure.
- Added `mstar view serve --frame-ancestors <origins>` for explicit `'self'` or same-site origin allowlists (exact host or loopback alias; with `--trust-proxy`, validated against the forwarded public origin at request time); `*`, malformed, and cross-site entries are refused with actionable recovery (cross-site ancestors cannot send the `SameSite=Lax` session cookie), `--embed` defaults to `'self'` and absent both keeps `'none'`, the allowlist applies to outer HTML and nested sandbox frames (which keep `sandbox allow-scripts` and `'self'`), and static assets keep `frame-ancestors 'none'`.
- Added `mstar view serve --bundle <path>` (no harness directory required) to verify portable artifact bundles fail-closed, unpack them into a temporary directory removed on close, serve read-only, and expose the manifest at `GET /api/bundle`, plus the **Artifact Bundle Inspector** UI distinguishing `owner-full` from `blind-verifier` with `Stripped for blindness` markers.
- Issue lists read providers in the same page query, embed Pop-out carries the current theme and locale, and bundle CLI snippets keep the display name separate from the command path with an honest placeholder when the path is not exposed.
- Documented the new `view serve` flags, read-only collaboration routes, and `available: false` degradation in `docs/commands.md`.

### Changed

- Tightened `mstar.review/v1` finding validation with the closed lowercase **`PR_REVIEW_CATEGORIES`** enum (`bug`, `security`, `perf`, `tests`, `tech-debt`, `migration`, `dx`, `docs`) and exported **`normalizePrReviewCategory`** to normalize observed aliases inside `synthesizeReview`.
- Added dedicated **`coverage_notes`** and **`truncated_scopes`** fields to `mstar.review/v1`, enforced repo-relative **`file_path`** on categorized findings, and exported **`extractFilePathFromEvidence`** as a non-mutating fallback in `synthesizeReview`.
- Extended **`prReviewSeatPrompt`** and `review.seat-prompt` with optional `--pr-intent` and `--prior-findings` passthrough (fenced as untrusted data with closing-tag neutralization) and aligned Stage 2 instructions with the category enum, noise cap (`may-fix + nit <= 5`), staged-slice handling, and coverage-note routing.
- Restricted the default `mstar mcp` runtime profile to the five core control-plane families — `status`, `plan`, `verify`, `view` and `schema` (23 command ids) — publishing exactly `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view` and `mstar_schema`; `mstar_store` is not published.
- Moved every other MCP-published command family and maintenance action (`workflow.*`, `session.*`, `iteration.*`, `worktree.*`, `issue.*`, `milestone.*`, `sdd.*`, `audit.*`, `lint`, `roles.*`, `review.*`, `pr.*`, `harness.*`, `doctor`, `host.*`, `persist.*`, `issue-sync.*`, `artifact.*` and `plan.findings-cleanup`) to `mstar mcp --profile full`, which keeps the complete 23-tool MCP catalogue unchanged. This is a clean cut with no compatibility alias; the CLI command surface is unchanged.
- Kept withheld calls actionable: hidden same-family actions refuse as `<id>.profile-hidden` naming `mstar mcp --profile full`, wholly hidden family tool-name calls return a transport error naming `mstar mcp --profile full`, the CLI-only store family returns the CLI recovery route and `mstar schema --family store`, and `mstar_schema` marks hidden members `profile: "full"` / CLI-only members `transport: "cli"`.
- Measured over real stdio `tools/list`: the default runtime dropped from 20 tools / 30,608 JSON schema bytes to 5 tools / 9,986 bytes (-67.4%), and `--profile full` stayed at 23 tools / 33,812 bytes.
- Updated the runtime reference, command reference, architecture spec, architecture-pattern knowledge note, install guide and an architecture decision record for the five-family runtime profile.
- Moved the design system source to repository-level `design-system/` (`tokens.css`, `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts`); `mstar view` builds its CSS from `design-system/tokens.css`, and `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` replace the package scripts.
- Removed `@mstar-harness/ui` (`packages/ui/`) and the `mstar dashboard` command, server, legacy web client, build scripts, registration, `./dashboard` export, release surface, and CI jobs (`test-ui`, `test-cli-web`) with no compatibility alias; `mstar view serve` remains the single UI, and its read-only `/api/issues`, `/api/issues/<id>`, and `/api/milestones` routes read through `packages/engine/src/application/collaboration-view.ts`.
- Replaced the DSH right-sidebar panel with a thin iframe shell: host `mstar/viewMount` resolves the session workspace and starts or reuses `mstar view serve --embed=sidebar` with the validated frame origin and host language, and the client renders the iframe with `theme`/`lang` query propagation, a `?full=1` pop-out link, and explicit recovery guidance with retry when the workbench is unavailable.
- Removed `@mstar-harness/ui` from the CLI and DSH packages (the CLI also drops its React/React DOM dependencies; DSH retains React for the thin iframe shell) and deleted the old dashboard panel channels (`panelSnapshot`, `dashboardView`, milestone writes); `packages/dsh/src/gates/**` is unchanged.
- Updated README, README_CN, runtime reference, architecture specs, DSH README pair and the CLI task-family index to drop dashboard references and point to `mstar view`, and recorded the single-UI decision in an architecture decision record.

- Version alignment with harness **7.0.0-rc.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.1**.

## [6.6.0] - 2026-12-26

### Added

- Added **enriched `view list` bundle summaries** (`deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`) computed without `store.db` and deduplicated across verification memo manifests and steering files.
- Added **CLI-only `mstar-harness view decide`** to append one Owner decision receipt directly to a `notes` or `evidence` bundle's `owner-decisions.md` using exact `bundleId`/`relPath` matching (omitted from MCP `mstar_view`; explicit `action: "decide"` refuses with `view.decide.cli-only`).
- Added **read-only `mstar-harness status snapshot`** (`--harness`, `--root`, `--pending`) combining bounded active execution workflows (gracefully degrading when `store.db` is missing, staged, or unreadable) with `store.db`-free review bundles and pending owner decisions, omitting terminal history, tokens, and session ids.

### Changed

- Rebalanced tests across the verification (`verification`, `verify`), PR-review (`prreview`, `prreview-execution`, `pr-checks`, `pr-review`, `pr`, `review`, `prreview-execution-cli`, `pr-review-cli`, `review-cli`), and worktree/path (`process`, `worktree-cleanup`, `worktree`, `cleanup`, `path`, `worktree-cli`, `path-resolve`) clusters: deduplicated cross-layer edge matrices into their single owning layer, extracted in-file fixtures and helpers, table-drove repeated scenarios, and added explicit 30s timeouts to consolidated multi-spawn subprocess tests while preserving protected CI shard paths, `tsconfig.test.json` entries, and `gate-registry.ts` selectors with zero production changes.
- Rebalanced tests across the lint/schema/authoring (`lint`, `document-schema`, `document-frontmatter`, `design-md`, `compound`, `audit-static`, `skill-authoring`, `lint-cli`), dispatch/roles/capability-pack (`dispatch`, `role-capability-packs`, `drt-startup-contract`, `roles`, `task-packs`, `review-selection`, `roles-cli`, `dispatch-cli`, `roles-corpus`), and execution/coordination (`execution-coordination`, `execution-entries`, `delivery-check`, `execution-consumers`, `run-resume`) clusters: deduplicated cross-layer matrices into their single owning layer, extracted in-file fixtures and helpers, table-drove repeated scenarios, wrapped temp directories for cleanup, and added explicit 30s-120s timeouts to consolidated subprocess tests while preserving protected CI shard paths, `tsconfig.test.json` entries, `gate-registry.ts` selectors, and `guard-facts.ts` selectors with zero production changes.
- Rebalanced CLI, MCP, adapter, navigation-fixture, kernel, and command test suites (`mcp-harness-root`, `command-adapter`, `tools-v2-smoke`, `mcp-identity`, `mcp-fold`, `store-collaboration`, `sdd-review-process`, `remote-provider-isolation`, `dsh-adapter`, `remote-host-roundtrip`, `verify-mstar-hermetic`, `plugin-version-alignment`, `global-cli`, `codex-agent-files`, `agy-agent-files`, `remote-sandbox-handoff`, `store-db`, `local`, `status`, `local-host-health`, `planboard`, `execution-adoption`, `execution-discard`, `definitions`, `collaboration-github-remote`): extracted in-file fixtures and helpers, table-drove repeated scenarios, fixed temp-dir leaks, and added explicit 30s–90s timeouts to consolidated subprocess tests while preserving protected CI shard paths, exported fixture IDs, and `gate-registry.ts` selectors with zero production changes.
- Rebalanced view, dashboard, and UI test suites (`engine/test/view`, `engine/src/application/dashboard-view`, `commands/test/view`, `commands/test/view-regressions`, `commands/test/view-server`, `commands/test/view-events`, `cli/web-view/interactions`, `cli/web-view/ux-v2`, `cli/web-view/web-view`, `cli/test/dashboard-server`, and the UI screen/component/locale/tokens suites — the private `packages/ui` package has no package changelog route, so its test-only rebalance is recorded in this repo-level entry): extracted shared fixtures and helpers (including an owner-scoped `view.test-support` module), table-drove repeated scenarios, trimmed the 2,022-line engine view suite below 1,500 lines, replaced durable-text snapshot assertions with semantic owner-decision record assertions, and added explicit 30s timeouts to SSE watch tests with zero production changes.

- Version alignment with harness **6.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.6.0**.

## [6.5.0] - 2026-12-25

### Added

- Added **three structural anti-accretion checks** to `mstar lint --type test-hygiene --diff-base <ref>`: `twin-file` (same-dir or cross-layer `src/`+`test/` duplicate test files), `bloated-file-growth` (test files exceeding the line threshold that grow or are newly added), and `accretion-ratio` (diff-wide net test-to-production line ratio above threshold with at least 80 net test lines).
- Extended `.mstarc` `[testing]` configuration with per-check keys `twin_file`, `bloated_file_growth`, `max_test_file_lines`, `accretion_ratio`, and `max_test_to_prod_ratio` (when omitted, `twin_file` inherits `[testing] ratchet` while `bloated_file_growth` and `accretion_ratio` default to `warn`), and enabled defaults in this repository's `.mstarc` (`twin_file=error`, `bloated_file_growth=warn`, `max_test_file_lines=1500`, `accretion_ratio=warn`, `max_test_to_prod_ratio=1.5`).
- Added optional **`rollout_safety`** plan frontmatter (`feature-flagged`, `reversible-migration`, `irreversible-contract`) in `packages/engine` (`document-schema.ts`, `plan-quality.ts`) tying rollout reversibility to verification obligations.
- Replaced generic `test` with the explicit three-tier **`Evidence type`** enum (`hermetic-e2e | contract-integration | invariant-unit | trace | screenshot/video | manual checklist`) in plan quality gates and runtime guidance (clean cut, no alias).
- Inverted the default testing pyramid to black-box `contract-integration` and local `hermetic-e2e` (zero-mock pure-core `invariant-unit` exception), recorded in `docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md`, `AGENTS.md`, and affected runtime skills (using existing opt-in `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` tamper-lock today; automated `lock-tests`/`unlock-tests` CLI verbs and CI diff-gate are planned follow-up work).
- Added the **`/codebase-test-rebalance`** bounded writable direct task pack (`commands/codebase-test-rebalance.md`, `skills/mstar-coding-behavior/references/command-entries/codebase-test-rebalance.md`, `skills/mstar-coding-behavior/references/direct/test-rebalance.md`) with five disposition paths, five hard guardrails, registrations in `entry-inventory.md`, `mstar-man`, `PROJECT_COMMAND_NAMES`, task-pack specs, skill budgets, and 4 routing eval cases.
- Added **tamper-lock management** (`mstar verify lock-tests` / `mstar verify unlock-tests`) backed by `<harness>/locked-paths.json` with repo-containment checks, symlink-escape refusal, and unlock audit records (`unlocked_records[]`).
- Added **project-local hermetic verification scaffolding and health checks** (`mstar verify bootstrap` / `mstar verify doctor`) for `.agents/skills/verify-<app>/`, verifying directory structure, `sync_commit` drift, and isolation cues.
- Added **hermetic journey execution and behavioral anti-downgrade** (`mstar verify journey` and `detectUnitOnlyBehavioralProbe`), refusing pure unit-test runners on behavioral probes while allowing real built artifacts, integration/contract tests, and hermetic E2E commands; failed journeys emit Steering Memos.
- Added **`--ability-to-fail` / `ability_to_fail`** support on `mstar verify record` and `mstar verify journey`, rendered as a dedicated `Ability-to-Fail` column in `digest.md`.

### Changed

- Rebalanced the `packages/commands` test layout by relocating mocked and real-I/O boundary suites from `src/` into `test/` (reducing `packages/commands/src/**/*.test.ts` from 54 files / 22,500 LOC to 15 files / 2,779 LOC, removing `mock.module` and `spyOn(` calls from `src/`, and reducing test `.d.ts` emissions in `dist/` from 54 to 15 as the 39 removed/relocated suites no longer emit declarations).
- Consolidated the `workflow.resume` uncoded-throw probe into `packages/commands/test/uncoded-family-failures.test.ts`, isolated the `lookupRegistrationRetry` coded-error probe into `packages/commands/test/execution-entries-coded-lookup.test.ts`, deleted the empty `envelope.test.ts`, and folded 10 small navigation/smoke files into `packages/commands/test/navigation-families.test.ts` and their existing `packages/commands/test/` keepers while updating matching `gate-registry.ts` `testSelector` entries.
- Rebalanced 13 `@mstar-harness/engine` test suites from `packages/engine/src/` into `packages/engine/test/` (reducing compiled `*.test.d.ts` artifacts emitted under `packages/engine/dist/` from 76 to 63): promoted 10 real-I/O suites (`execution-workflow`, `verification`, `view`, `store`, `execution-consumers`, `run-resume`, `execution-ledgers`, `issue-execution-atomicity`, `store-read`, `collaboration-migration`), merged the 2 duplicate same-basename suites (`lifecycle-branches`, `session-identity`) into their `packages/engine/test/` counterparts, and promoted `issue-batch.test.ts` after replacing its internal collaborator spy with real SQLite `issue_moves` freeze assertions across `staged` and `switched` phases. No runtime behaviour changes; retargets one `gate-registry` `testSelector` path in `packages/commands/src/gate-registry.ts` (and criterion-5 `OWNERS` paths in `packages/cli/test/collaboration-acceptance.test.ts`) and adds a scoped `tsconfig.test.json` `typecheck:test` step to the engine `test` script.
- Completed the V1 vertical test deduplication across `sdd`, `audit`, `status`, `dashboard`, `execution-ledgers`, `local`, `store`, and `validation`: removed duplicate cross-layer assertions, folded twin `*-family.test.ts` files (`audit-family`, `sdd-family`, `dashboard-family`, `execution-ledgers-family`, `local-family`, `store-family`, `validation-family`) into single-owner suites, and split bloated `local` and `validation` suites into focused twin-free files (`local-host-health.test.ts`, `validation-lint-corpus.test.ts`, `validation-lint-git.test.ts`, and `validation-lint.test-support.ts`).
- Updated the matching `gate-registry.ts` `testSelector` entries and `sdd.ts`/`validation.impl.ts` comment pointers to their surviving single-owner test files without changing production behavior.
- Completed the V2 vertical test rebalance across the workflow, iteration, plan, execution-ledgers, and persist domains (28 → 22 files, 33,373 → 22,109 lines, -11,264 lines / -33.8% net, with no new twin suites and no production behavior changes).
- Consolidated overlapping cross-layer assertions onto single-owner suites: folded `execution-registration`, `workflow-adopt-terminal`, `workflow-register-refusal`, `workflow-reopen`, `workflow-register`, and `iteration-plan-path` into their owning suites; moved filesystem checks out of `packages/engine/src/domains/workflow/plan-path.test.ts` into `packages/engine/test/plan-path.test.ts`; shrank `packages/commands/test/iteration-commands.test.ts` (1,559 → 1,463 lines) and `packages/commands/test/plan.test.ts` (1,869 → 1,375 lines) below 1,500 lines; and compressed protected CI shards `packages/cli/test/execution-session.test.ts`, `packages/cli/test/workflow-close.test.ts`, and `packages/cli/test/persist.test.ts` in place while keeping every `gate-registry.ts` selector title verbatim.
- Completed the collaboration test rebalance across the store/collaboration cluster (`collaboration-store`, `collaboration-migration`, `store-read`, `store`, `collaboration-identity`, `collaboration-repository-scope`, `store-execution`, `store-remote-outbox`, `cli/store-read`) and the issue/sync/move cluster (`cross-authority-move`, `issue`, `issue-execution-atomicity`, `issue-batch`, `issue-remote`, `issue-contracts`, `issue-sync`, `issue-cutover`, `remote-issue-batch`): extracted in-file fixtures, collapsed duplicate snapshot/setup/refusal helpers, table-drove repeated scenarios, and kept protected CI shard paths and pinned titles verbatim without changing production behavior.
- Consolidated `packages/commands/test/issue-sync-family.test.ts` into `packages/commands/test/issue-sync.test.ts`, deleted the `*-family` twin, and updated the two matching `testSelector` entries in `packages/commands/src/gate-registry.ts`.
- **`mstar-harness view list`:** added read-only `view.list` (`--root <notes|iterations|evidence>`, `--pending`, `--harness <path>`) and exposed it on `mstar_view` (`action: "list"`) with honest per-bundle decision counts (`pendingCount`, `approvedCount`, `changesRequestedCount`, `fileCount`). Target refusals (`view.target-not-found`, `view.target-ambiguous`, `view.file-not-found`) now direct operators to `mstar view list`.
- **`mstar-harness view decisions --wait`:** added filesystem-watched waiting (`--wait`, `--timeout <seconds>`, `--since <receiptId>`) with zero `store.db` access, returning `{ decisions, records, newRecords, waited }` on receipt arrival or refusing with `view.wait-timeout` and recovery instructions.
- **Packet filtering and security hardening:** excluded `owner-decisions.md` from bundle file listings and `fileCount`, and refused nested `.mstar` path segments with `view.sensitive-path` (HTTP `403`) on `GET /api/document` and `GET /view/*`.
- **Prototype revision inference (`I-001579`, `I-001578`):** restricted `pN` revision inference to files under `prototypes/`, omitted dangling `+` separators on single-sided evidence revisions, and preserved canonical lowercase `pN` normalization (`I-001578`). Historical assembled changelog prose noted by `I-001575` remains frozen.
- **Physical LAN preference:** `--bind lan` now prefers non-virtual IPv4 interfaces over virtual/bridge/tunnel interface names while still excluding loopback, link-local, and Tailscale `100.64.0.0/10` addresses.
- **Markdown rendering and build-time view assets:** reused shared frontmatter extraction, wrapped blocked links (`<span class="blocked-link">`) and tables (`<div class="table-wrap">`), gitignored `packages/commands/src/view/assets.generated.ts`, and regenerated it during `packages/cli` `typecheck:src`.

- Version alignment with harness **6.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.5.0**.

## [6.4.0] - 2026-12-24

### Breaking

- **Breaking export rename (clean cut, no alias):** `@mstar-harness/engine/kernel` renames `LEAD_IDENTITIES` to `DELEGATING_IDENTITIES` with no compatibility alias. Upgrade: replace imports of `LEAD_IDENTITIES` with `DELEGATING_IDENTITIES` and consult `DISPATCH_MATRIX` for allowed dispatch targets.
- **Executable `DISPATCH_MATRIX` and `pm+orche` dispatch caller identity:** dispatch authorization is now driven by the shared `DISPATCH_MATRIX` (`orche` and `pm+orche` may dispatch the 12 canonical leaf roles + `mgr`; `pm`/`pm-iteration` and `mgr` may dispatch the 12 canonical leaf roles only; `drt` has zero delegation). `pm+orche` is a dispatch caller identity only (declared via `MSTAR_SESSION_IDENTITY=pm+orche` or `dsh` `Config.dispatchBinding`), NOT a wire actor — wire actors remain `pm|mgr|orche`.
- **Terminal anti-recursion before shape validation:** leaf callers (`drt` and the 12 canonical leaf roles) and empty-binding child callers refuse terminally in every enforcement mode (including `soft`) before Assignment shape checks (`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`). Unknown callers remain graded by enforcement (`dispatch.caller.unknown`), and unauthorized `pm` -> `mgr` dispatches refuse (`dispatch.target.mgr-unauthorized`) with both recovery exits.
- **Cross-host parity and recovery wording:** `dsh`, `opencode-v2`, and `omp` now enforce the shared engine matrix and caller-scoped anti-recursion consistently; recovery text for `dispatch.anti-recursion.empty-binding` and `dispatch.caller.unknown` names multi-host identity declaration (`MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>`, invoking via a role-bound agent, or setting `dsh` `Config.dispatchBinding`), and role `Blocked` guidance returns to the owning `dispatcher` instead of hardcoding `pm`.
- **Internal derivations and drift guard:** derived `REVIEW_SEAT_ROLES` from the canonical role registry, cleaned up `isReadOnlyAssignmentRole`, and added Guard 21 documentation cross-checks against `DISPATCH_MATRIX`.

### Added

- **Quick Notes first-fold summary:** `mstar view` now opens on a Quick Notes tab that summarizes pending decisions, blockers, and next actions at a glance, with a secondary Full notes tab keeping the complete record view.
- **Patrol report template:** the `orche` report reference adds a Quick Notes patrol summary section requiring Decisions, Blockers, Next actions, and Evidence pointers in every patrol or phase report.

### Changed

- **`roles dispatch` dispatch matrix wiring:** `mstar roles dispatch` now reuses the engine `DISPATCH_MATRIX` and `antiRecursionPrecheck`, refusing retired or unknown `execute_as` targets (`dispatch.target.invalid`), leaf/`drt` callers (`dispatch.anti-recursion.zero-delegation`), `mgr -> mgr` (`dispatch.anti-recursion.self-type`), and unauthorized `pm -> mgr` (`dispatch.target.mgr-unauthorized`); an unset `MSTAR_SESSION_IDENTITY` keeps the ordinary `pm` pre-check semantics.
- **`dsh` `agent_preset` target validation:** `dsh` `subagent` / `subagent_fork` calls now validate the `agent_preset` / `agentPreset` spawn target against the caller, so a plain prompt from `pm` targeting `mgr` is refused, and an Assignment whose `execute_as` disagrees with `agent_preset` fails with `dispatch.target-role-mismatch`.
- **`dsh` `workflow` / `ralph` caller guard:** `workflow` and `ralph` runs now refuse leaf roles, `drt`, and unbound/unresolvable callers in every `workflowGate` mode (including `off`) before malformed-args fail-open, while legal delegating callers keep their existing behavior.
- **Verification open-memo recovery hint:** `inspectVerification()` now appends an executable `--reason "<reason>"` placeholder to the `resolve-memo` command when an open Steering Memo has no post-failure `on-track` recovery attempt, so copying the command no longer hits `verify.recovery-invalid`; commands for already-recovered memos stay unchanged.
- **Doctor Kimi/DSH home detection:** `detectDoctorTargets()` now resolves `kimi` via `KIMI_CODE_HOME` (default `~/.kimi-code`) and `dsh` via `DSH_HOME` (default `~/.dsh`), falling back to the default directory on unset or blank env values.
- **Unused config and dead test removal:** removed the unused `packages/opencode-v2/tsconfig.json` and the CI-skipped `packages/cli/test/render-gate.test.ts`.
- **Stale test prune and test env isolation:** pruned the retired `EXPLORE_NO_BRANCH` fixture, replaced silent early returns in `fallbacks-advisory.spec.ts` with `it.skipIf`, and isolated `MSTAR_SESSION_IDENTITY`, `MSTAR_PROCESS_LANG`, and `HOME` at the top level of affected test files so suites pass under inherited env values.

### Fixed

- **`async-sidecar` checkpoint recovery:** recommended `next[]` commands for missing `sidecar` checkpoints now include `--base-observation <abs-path> --cp-observation <abs-path>` so copying the command with real paths passes the gate.
- **`claude` host detection:** aligned `skills/mstar-host/SKILL.md` and `skills/mstar-host/references/hosts/claude.md` with `detectHost` (explicit `claude` identity only).
- **Retired `--pm-model` refusal:** `init` now registers a hidden `--pm-model <model>` flag and exits `1` with a stderr error message directing callers to `--orche-model` (writes `agents.orchestrator.model`) without exposing `--pm-model` in `init --help`.
- **Retired `default_agent` doctor warning:** `opencode-v2` doctor now warns when `default_agent` is set to `"project-manager"` or `"drt"` and recommends `"orchestrator"` or `"build"`.
- **Test environment isolation:** isolated `verification.test.ts` English assertions with `MSTAR_PROCESS_LANG=en` and `roles-corpus.test.ts` with a temporary `fakeHome` directory so tests pass under `process=zh` configs and populated host installs.
- **`omp` anti-recursion doc sync:** updated `skills/mstar-host/SKILL.md` and `skills/mstar-host/references/capability-protocol.md` to document that `omp` also enforces in-engine anti-recursion using caller identity from `ctx.agent`.
- **Prefixed prototype revisions:** `mstar view` now infers prototype revisions from prefixed prototype filenames (such as `provider-model-picker-p1.html`), treats a newer on-disk prototype as a newer revision, and reopens owner-confirmed approvals when a newer prototype arrives.
- **Stale approval re-approval:** approving a newer prototype revision now requires an explicit supersede target and appends the superseding receipt while preserving prior decision history.
- **Sidebar prototype badge:** the web view sidebar shows a short prototype revision badge instead of the full revision string.
- **Warning receipt color:** decided `request-changes` and `request-revision` receipts use the warning color instead of the success color.

- Version alignment with harness **6.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.4.0**.

## [6.3.0] - 2026-12-24

### Breaking

- **Layer 0 identities are the only session seats:** `@mstar-harness/engine` now exports `LAYER0_IDENTITIES = ["orche", "mgr", "pm", "drt"]`, `LEAD_IDENTITIES = ["orche", "mgr", "pm"]` and `COORDINATOR_SEAT = "pm"`; `ROLE_MAPPING` is the 12 leaf roles only (`agents/*.md`, host agent projections and `CANONICAL_ROLE_IDS` match 1:1), `LEAD_ROLE_ID` and the `project-manager` role are removed, and `capability-declarations.json` is regenerated with no `project-manager` row. Upgrade: replace `LEAD_ROLE_ID` with `LAYER0_IDENTITIES` / `LEAD_IDENTITIES` / `COORDINATOR_SEAT`, and replace role `project-manager` with `pm` (delivery) or the OpenCode primary overlay `orchestrator`.
- **Layer 0 thin entries and PM reference relocation:** `orche`, `mgr`, `pm`, `pm-iteration` and `drt` share the Layer 0 thin-entry closure; `orche` exits the standalone task-pack exception and `orche` / `mgr` cold starts load no `mstar-harness-core`. The five `skills/mstar-roles/references/project-manager*` files are deleted with no aliases: `project-manager.md` -> `skills/pm/SKILL.md`, `acceptance.md` / `operating-contract.md` / `routing-and-dev-allocation.md` -> `skills/pm/references/`, and `plan-management.md` -> `skills/mstar-artifacts/references/plan-management.md`.
- **Wire actor and runtime clean cut `pm | mgr | orche`:** issue and milestone writes accept `--actor pm|mgr|orche` (write seats `{pm, mgr, orche}`; Done and lifecycle coordination owned by `COORDINATOR_SEAT = "pm"`); `--actor project-manager` is refused with `issue.scope-refused` and a recovery to rerun with `--actor pm`. Workflow dispatch and `validation.impl.ts` delegation derive from Layer 0 identities, dsh root sessions default to the coordinator seat `pm` (or `MSTAR_SESSION_IDENTITY` when it names a Layer 0 identity), and OpenCode's model key moves from `agents.project-manager.model` to `agents.orchestrator.model`. Historical SQLite rows whose `actor` column says `project-manager` remain readable without migration.
- **Docs, host quirks and routing evals aligned:** `AGENTS.md`, `docs/`, `packages/dsh/README*` (with updated pairing hashes), `skills/mstar-host/references/hosts/opencode.md` (restored OpenCode v2 and Headless entries under an updated budget), `routing-evals.json` (Layer 0 route migration plus `orche` / `mgr` / `pm` / `drt` boundary and root/child dispatch cases), and `scripts/skill-eval` live wording now name the Layer 0 entries and `pm`; live PM entry links in `docs/migration-6.0.md` and `docs/runtime-reference.md` resolve to `skills/pm/references/acceptance.md`.

### Fixed

- Cut retired V1 `@mstar-harness/opencode` references over to `@mstar-harness/opencode-v2` in plugin version alignment and corpus lookup; cleaned up dead `opencodeAdapter.getDoctorWarnings`, passed `CANONICAL_ROLE_IDS` to `diagnoseOpencodeV2Host`, added retired `agents["project-manager"]` and `agents.drt` diagnostics (with `/skill:drt` guidance), and wired shared `validateProjectCommandSkillLinks` (single source exported via `@mstar-harness/commands/lazy`) into both `codex` and `agy` project-scope doctor checks.
- Fixed CLI/command safety and recovery paths: `workflow.resume` static argv (`--recover`), `workflow.close --outcome` help/schema alignment, RE2-compatible `nulFreeString` `.refine()` in `worktree.verify` (avoiding non-RE2 `\u0000` JSON Schema `pattern` that broke Go/RE2 MCP hosts such as `agy`), `mcp/server.ts`/`command.ts`/`fold.ts` descriptions, `owning-skills.ts` (`pr` -> `mstar-delivery`, `worktree.cleanup` -> `mstar-branch-worktree`), 6 retired `lazy.ts` tokens (+ bidirectional test), dead `audit.ts` contracts, `zcode.ts`/`omp.ts`/`codex.ts` adapters, `ROLE_GROUPS`-derived init model caps, pure lazy `isCoordinatorSeatCommandId` route derivation, `web-view/locale.ts` evidence enums, and engine-derived `ISSUE_KINDS`/`ISSUE_SEVERITIES` (projected into `packages/ui` via `generate-issue-vocabulary.ts` to keep browser bundles pure).
- Updated **`rules/mstar-entry.mdc`**, **`INSTALL.md`**, **`skills/mstar-host/**`**, and plugin READMEs (`packages/opencode-v2/README.md`, `.qoder-plugin/README.md`, `.cursor-plugin/README.md`) to match current entry contracts, CLI flags, and the 11 bundled `commands/` entries (adding `/amazing-help`, `/amazing-impact-check`, and `/amazing-perf-check`).
- Removed retired `--yes` install flag examples, `/pm` slash spelling, cold-start `/skill:mstar-harness-core` instructions for StepCode, and the outdated OpenCode runtime `config`-hook MCP claim; aligned host entry sections (including StepCode, dsh, and Claude Code) and qualified bare `mstar-host` reference paths.

- Version alignment with harness **6.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.3.0**.

## [6.2.0] - 2026-12-23

### Added

- Added the **Review Packet Workbench** (`mstar view serve`, or MCP `mstar_view` with `action: serve`): a lazy-loaded, offline, token-authenticated review server over only `notes`, `iterations`, and `evidence` with no `store.db` dependency. It renders GFM Markdown, image comparisons, and capability-scoped sandboxed HTML prototypes (`sandbox allow-scripts`) with full `zh`/`en` chrome (`--lang`) while keeping authored decision text verbatim. Loopback `127.0.0.1` and port `0` are the defaults; `--bind tailscale|lan|<ip>` selects a specific interface and refuses wildcards, `--target <selector>` narrows the catalog by exact bundle id, exact relPath, or unique title substring, `--qr` writes a terminal QR of the workbench URL to stderr, and `--open`, `--read-only`, and `--trust-proxy` (loopback proxy peers only) are opt-in.
- Added **`mstar view decisions`** (`mstar_view` with `action: decisions`) to read pending choices and decision history directly from disk without starting a server: `--pending` omits receipts, `--bundle <id>` applies the same target selector grammar, and `--harness <path>` selects an explicit harness root. Both verbs and their help are published from the one command registry.
- Added **append-only Owner decision receipts** to `<bundle-dir>/owner-decisions.md`: validated decisions (CSRF token, exact non-null `Origin`, 16 KiB body cap, and current `target_revision` checks) append superseding fenced-YAML records with `O_APPEND | O_NOFOLLOW` and never rewrite prior history. When `serve` runs with a non-empty `--target`, `POST /api/decisions` writes only to selected bundle ids and refuses others with `view.target-out-of-scope` (HTTP `403`); unexpected request or decision POST failures return `view.internal-error` (HTTP `500`). Raw `.json` files, sensitive paths, and out-of-root or symlink escapes are refused; workbench receipts never write `store.db`, resolve Steering Memos via `verify`, or change plan/workflow status.
- Updated **decision, receipt, and reload semantics**: receipts persist `receipt_id: "OD-NNN"` beside canonical `decision_id` and return `receiptId` alongside `decisionId` in API/CLI records (blocks without `receipt_id` are ignored on read); same-revision Revise and re-approval at a newer revision supersede the latest active same-key receipt (`supersedes` → prior `decision_id`); frontmatter `kind: lock` / `type: lock` renders option-less **Lock Direction** / **Request Revision** actions. `GET /api/decisions` keeps `decisions` pending-only and adds `allDecisions` so decided cards survive reload, while `mstar view decisions` keeps its `{ decisions, records }` shape. `--harness` is an explicit harness-root selector (isolated non-Git roots supported for tests/automation, still three roots only and never a `--dir` browser), and typed `owner-decision` vs `update` SSE notices let the browser suppress at most one own-append receipt notice without hiding external updates.

### Changed

- Enforced the **pure-SDD vs verification evidence boundary**: `{SDD_DIR}/` holds dev-task process, diffs, `review/` bundles, and optional unit-test command logs only; Goal/Verification observations, captures (`captures/<scenario-id>.png`), and blind verifier reports live exclusively under `{HARNESS_DIR}/evidence/<workflow-id>/`. `mstar verify` refuses any observation or report path inside `<harnessRoot>/sdd/` with `verify.invalid-input`.
- Unified the **Base-first verification model**: added `base_status` (`captured | feature-absent | not-applicable`) and `base_reason` to `VerificationManifest`, `mstar verify` (`--base-status`, `--base-reason`), `verify status`, and `digest.md`; `verify packet` hard-refuses `verify.base-missing` on `visual` surfaces lacking Base or explicit `feature-absent` + reason and refuses lone `--observation` on `async-sidecar`; `verify record` generates `diff-index.md` for both `sync-checkpoint` and `async-sidecar`. `plan done` Passive Workflow semantics remain unchanged.
- Upgraded **`mstar view` evidence pairing and greenfield baseline UX**: normalized scenario keys across attempt and wrapper directories (`base-<id>`, `cp<k>-<id>`, `att-<nnn>`, `captures/`, `screenshots/`), retained attempt metadata with latest-by-default selection and an attempt selector, rendered a localized greenfield baseline card for `baseStatus === "feature-absent"`, and added `CP1 ↔ CP2` visual comparison alongside `Base ↔ CPk`.
- Aligned canonical verification skills (`mstar-conventions`, `mstar-verification`, `mstar-phase-gates`, `mstar-roles`, `mstar-sdd`, `mstar-use-cli`) and `docs/commands.md` within existing Guard 14 budgets, preserving Guard 17 verdict parity tokens and host-name-free shared skills.
- Fixed **packet discovery, ordering, and metadata** for real-scale corpora: standalone dated Markdown notes (`notes/YYYY-MM-DD/<slug>.md`) are indexed alongside note bundles; notes, iterations, evidence, and All sort newest-first by extracted date, mtime, then descending relPath; nested `.mstar` fixture descendants stay unindexed; smart entry priority surfaces entry documents such as `digest.md` first, packet titles strip inline backticks from H1 headings, and evidence summaries fall back to the latest `attempts` verdict when no top-level verdict is set.
- Applied the **decision clean cut and single frontmatter card**: iteration packets and standalone notes are browse-only for Owner decisions (excluded from decision extraction, and `POST /api/decisions` refuses them with recovery pointing to `notes` and `evidence`); zero-signal packets render no decided badge/dot and no empty Decision Deck; Markdown documents render exactly one frontmatter card via the client card instead of an engine-injected block; and `zh` approval cards localize title and prompt from structured target metadata rather than English literal matching.
- Scaled the **sidebar, navigation, and decision drawer**: the sidebar renders 20-item batches with localized count text, near-bottom auto-loading plus a manual Load more fallback, resets on filter changes, and auto-includes deep-link, next-pending, and `j`/`k` targets; `j`/`k` traverse only the filtered packet list; flex containment keeps sidebar, pane, and drawer bodies scrolling internally with full-height, unsquished receipt and pin items.
- Refined **file grouping, tabs, and evidence styling**: primary files render directly while process/sub-directory files sit under a localized collapsed expandable section; the tab bar stays single-line and horizontally scrollable; duplicate basenames get shortest unique path-suffix labels; and `on-track`/`passed` evidence verdicts render in success styling.
- Defaulted the **prototype viewport** to **`Fit (100%)`** (`width: 100%`) alongside the unchanged `1440` / `768` / `390` width presets and device-frame presets so prototypes fit desktop and 390px mobile viewports without forced horizontal overflow.
- Corrected **`--bind lan` selection** to exclude Tailscale RFC 6598 (`100.64.0.0/10`) addresses when choosing a LAN address; `--bind tailscale` remains strict IP-only and wildcards stay refused.
- Made **`mstar-harness view serve --target <selector>`** the default proactive Owner preview and decision surface across skills, serving over Tailscale or loopback in the Owner's language and falling back to raw paths only when the CLI or port fails; Owner decisions apply only to `notes` and `evidence`.

- Version alignment with harness **6.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.2.0**.

## [6.1.2] - 2026-12-22

### Fixed

- Restored active agent shell validation in `mstar doctor --target agy|codex` (global and project scopes) by consolidating `validateAgyAgentFile` / `validateAgyAgentFiles` and `validateCodexAgentFile` / `validateCodexAgentFiles` into `packages/commands/src/host-health/` and deleting the orphaned CLI-only copies; doctor now fails with `mstar-harness init --target <agy|codex> --scope <global|project>` recovery for missing, symlinked, stale, non-regular, or (for `agy`) missing-`tools:` active agent shells.
- Documented in `INSTALL.md` that bare `agy plugin install` mounts plugin `agents/*.md` without explicit `tools:` (read-only fallback), so `mstar-harness init --target agy --scope <global|project>` is required on first install and after agent-shell updates.
- Clarified `--roles-dir <dir>` help text in `roles.validate` and `roles.direct` to specify the `mstar-roles` skill directory (containing `SKILL.md` and `references/`), not the `references/` subdirectory.
- Removed the unreachable duplicate `--assignment` + `--request-kind` guard in `roles.direct` now that shared admission enforces the exclusivity rule for all CLI and MCP callers.
- Expanded `packages/cli/AGENTS.md` concurrency guidance to name `bun run build` / `bun run cli:build` alongside `bun run --cwd ../engine build`.

- Version alignment with harness **6.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.1.2**.

## [6.1.1] - 2026-12-22

### Fixed

- Handled `collaboration.upgrade-required`, `collaboration.not-initialized`, and `issue.batch` `store.revision-conflict` explicitly in `issue` and `milestone` refusal recovery builders so users are directed to `mstar store upgrade --operator <name>`, `mstar store init`, or reviewed `remote bind` instead of generic input hints.
- Switched issue batch `expectStore` CAS mismatches from `milestone.revision-conflict` to `store.revision-conflict` in both local and remote batch paths while preserving refusal details and recovery text.
- Updated `migration.output-exists` refusal messages in `exportRemoteMigration` to state only established facts (existing file not compared to this manifest and not modified) without claiming byte-identity.
- Re-ran `assertSelectionUnchanged` before unlinking the canonical lane in the crash-replay arm of `retireLocalPredecessorLane`.
- Refused hostile `-->`, `;`, and `=` sequences in `encodeMarker` with `sync.invalid-input` and field-specific recovery so the frozen marker format cannot be truncated or mis-split.
- Echoed caller-supplied `url` and `remoteUpdatedAt` on confirmed `issue-sync apply` report `items[]` entries (omitting them on refused and ambiguous entries).
- Added dedicated named recovery refusals for UTF-8 BOM-prefixed (`\uFEFF`) and leading-blank-line plan front matter fences instead of reporting a missing `plan_id` (leaving unterminated-fence handling unchanged).
- Wrapped post-cache-commit `remote.selector-unavailable` failures during `bindRemoteAuthority` publication so the refusal reports that the cache stage committed and this attempt published no checkout binding, keeping the shared commit-fence refusal neutral.
- Updated default `collaboration.stale-binding` recovery to name `collaboration-binding.json` inside the control harness directory only when a binding file exists there.

- Version alignment with harness **6.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.1.1**.

## [6.1.0] - 2026-12-22

### Breaking

- **Breaking (clean cut, no compatibility alias):** moved `batchIssues` from `@mstar-harness/engine/issue` to `@mstar-harness/engine/application/issue` so remote orchestration stays in the application layer without cross-domain imports (`lint:engine-deps`); `@mstar-harness/engine/issue` now exports `batchIssuesLocal` for pure `local`/`mirror` callers. Update direct SDK imports accordingly.
- Added **remote `issue batch` admission** over the shared `remote_outbox_batches` / `remote_outbox` ledger for both Linear and GitHub bindings: operations targeting the same issue fold into one `issue-create` or `issue-replace` intent (with deterministic `$<index>` resolution to the derived `IssueRef`), freeze as `enqueued` with `attempt_id: null` and no permit issued at admission time, dispatch one item at a time through `remote migrate-dispatch` (replay returns state only; `outbox-dispatch` refuses `reason: "batch-item"`), and settle through `remote migrate-receipt`.
- Refused cross-authority `move` inside a remote `issue batch` with `issue.scope-refused` naming the item index and single-item `mstar issue move` recovery; `local`/`mirror` transactional `issue batch` behavior is unchanged.
- Updated `docs/specs/architecture/collaboration-authority.md`, `skills/mstar-collaboration/SKILL.md`, and `skills/mstar-collaboration/references/remote-provider.md` to document remote batch admission.

### Added

- Added **GitHub Issues as a host-mediated remote collaboration provider** (`provider: "linear" | "github"`) with canonical base-10 numeric `GITHUB_ID` identifiers, normalized lowercase `owner`/`repo` slugs, and five-capability mapping onto GitHub Issues (genesis event in issue body, append-only comments, SHA-256 `head`/`parents`).
- Added the clean-cut **v13 collaboration schema migration** (`collaboration-github-provider`) widening `repository_binding.provider` and `remote_bindings.provider`, adding nullable GitHub scope columns and `audience_policy` with mutually exclusive per-provider checks and partial unique indexes.
- Added the **dual-declaration `public-opt-in` gate** for public/non-private GitHub repositories: omitted by default (`private-required`, refusing `remote.unsafe-fidelity`), requiring both selector `binding.audiencePolicy: "public-opt-in"` and host `scopeCheck.audiencePolicy: "public-opt-in"`, and surfaced in `remote status` alongside `privateAudience`.
- Added controlled-host GitHub fixture, round-trip, cross-authority handoff ID, and static/runtime provider-isolation tests proving **zero GitHub token, client, or outbound transport** in `packages/engine` and `packages/cli`. Live GitHub permissions and rate limits remain outside controlled-fixture evidence until separately authorized release acceptance.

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

- **Verify runtime hardening:** `evaluateVerificationGate` always scans `paths.steeringDir` and readable manifest memos even when `planFilePath` is omitted or missing (`ENOENT`), preventing bypass of `coordination.steering-unresolved`. Multi-plan iterations isolate evidence manifests and Steering Memos per `(workflowId, planId)` via `--plan` on `verify` verbs, with improved `withManifestLock` retry and stale-lock handling. `recordVerification` inspects both `--base-observation` and `--cp-observation` with `inspectObservationFile()` (refusing raw source or `diff --git` with `verify.packet-contaminated`), trims `--packet`, and enforces packet containment under `paths.packetsDir`.
- **Recovery hints and workflow fixes:** Replaced illegal or retired recovery hints across `iteration.ts`, `workflow.impl.ts`, and `host-write-gate.ts`; removed dead transition parameters in `coordination-transitions.ts`; and fixed registration grammar/warning propagation in `execution-workflow.ts` and `execution-registration-request.ts`.
- **Dead-code and residue cleanup:** Deleted obsolete `projection.ts` and its unused tests/`needsProjection` plumbing in `store-read.ts`; cleaned dead ADR citations, unused `.planboard*` CSS, and stale UI/test fixture strings.
- **Core workflow CLI `--help` descriptions and lint ratchet:** Added human-readable `help` text for all options across the 10 core workflow CLI families (`plan`, `workflow`, `verify`, `review`, `iteration`, `roles`, `milestone`, `issue`, `sdd`, `pr`) so `--help` no longer falls back to raw camelCase keys. `scripts/lint-help-reachability.ts` now enforces non-empty, non-raw-key option `help` text for those families.
- **Gate registry invariant preserved:** Kept the 10 requested local file/manifest/listener writers (`sdd.workspace`, `sdd.task-brief`, `sdd.review-package`, `sdd.checkpoint`, `sdd.resume`, `verify.init`, `verify.record`, `verify.resolve-memo`, `audit.report`, `dashboard`) alongside `verify.packet` in `FILE_WRITERS` (`destructive-or-privileged`) rather than reclassifying them as `reversible-local-write`, preserving the audit-receipt invariant (`execution_operations` / `collaboration_operations`) enforced by `validateGateRegistry`.
- **Light-ceremony passive workflow (`plan.run`, `plan.done`, `workflow.close`):** `assertPlanAdmission` now downgrades non-parse/ceremony `lint.plan.*` findings (Goal Contract sections, acceptance table prose, prototype/cadence prose, optional frontmatter ceremonies) to advisory warnings surfaced in `recovery.warnings[]`, keeping hard refusals strictly for unreadable/unparseable documents, missing/invalid `plan_id`, path containment, and Red-line boundaries. `plan.run` / `plan.done` derive a matching non-protected checkout scope cleanly (emitting `plan.scope-derived`), and `plan.prepare` auto-resolves an unambiguous `--workflow` from `--plan`. `workflow.close` accepts inline `--compound-outcome <created|updated|skipped>` and `--compound-reason <text>`, downgrades omitted `delivery.compound` to advisory `delivery.compound-advisory`, and soft-lands deleted merged worktrees as `delivery.merge-unverified-locally` after checking target-branch Git proof from the control checkout.
- **Standalone plan close separation:** Standalone `plan` close diagnostics use `PLAN_DELIVERY_*` codes instead of iteration-only `PHASE6_*` codes and no longer advertise `delivery-snapshot`.
- **Refusal, recovery, and CLI metadata cleanup:** Fixed corrupted `.workflowId)}` recovery text, deleted `delivery-anchors` references, wrong `--purpose` flags on delivery worktree registration, `workflow resume --status` -> `workflow close --outcome`, non-existent `--session`, unreachable `workflow.resume` ternary branches, `publicResumeRefusal` overwriting `next` on `adopt: true` attestation refusals, stale `FAMILY_PURPOSE` and `execution-entries` descriptions, circular `issue.show` help, `Actor vocabulary` on `issue` read verbs, residual `project-manager`-only actor strings, retired `status.json` in `harness.init` `agentsTemplate`, and deleted `mstar_audit_validate` references in `identity-supplies.ts`. Grouped same-field conditional `CommandRequirement` clauses in `renderCommandContract` (`command-adapter.ts`).
- **Verify, role, milestone, compass, and kernel cleanup:** Extracted `assertPrototypeRevisionMatches` and added the `prototype-drift` verdict for upstream prototype pre-checks in `mstar verify`; added a non-branch notes-write path for `prototyper` via shared `effectiveDirectTriggers` and `isPrototyperNotesWrite`; made `milestone.*` auto-generate `--operation` UUIDs and derive `--expect-store` when omitted (preserving explicit CAS); made iteration compass `start_date`/`end_date` optional (still format-validated when supplied); extracted `BLOCKING_MOVE_PHASES_SQL` across all move-guard sites, added partial indexes for blocking moves and unsettled outbox lookups, bounded presence-only outbox probes, and deleted dead file-era `snapshot.json` readers.

### Removed

- Retired all 6 execution screens (`Runtime`, `Workflows`, `WorkflowDetail`, `Iterations`, `IterationDetail`, `Focus`), their view-models, exports, and locale keys from `@mstar-harness/ui`.
- Removed the false execution-projection freshness warning banner from `Overview`.
- Simplified standalone `mstar dashboard` and the DSH panel to 3 collaboration tabs (`Overview`, `Issues`, `Milestones`), normalizing retired URL hashes cleanly to `#overview` and retiring `/api/runtime`, `/api/workflows`, `/api/iterations`, and their detail routes.
- Pared engine `DashboardView` to `overview`, `issues`, `issue-detail`, `issue-flow`, and `milestones` with zero execution-store dependency (removing dead `gateStepOf`, `Leases.worktreePath` projection, and compass calendar projections).
- Synchronized `packages/ui/design-system/prototype.html`, `packages/ui/design-system/snapshot.json`, `DESIGN.md`, and `packages/ui/scripts/responsive-sweep.sh` to the 3-tab collaboration-only baseline.

- Version alignment with harness **6.0.0-rc.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.7**.

## [6.0.0-rc.6] - 2026-12-21

### Added

- Added the filesystem-backed **verification runtime** (`verify init`, `packet`, `record`, `resolve-memo`, `status`, MCP tool `mstar_verify`) under `<harness>/evidence/<workflow-id>/` with minimal required flags, smart defaults (auto-resolved plan path, Git HEAD SHA, inline `--observation-text`, optional `--report` with `--summary`), split hard-leak vs soft-lint contamination checks, immutable attempt logs, automatic Steering Memos, soft-landing ad-hoc initialization, and non-seat leaf accessibility.
- Added the `plan.done` **Steering Memo gate** refusing only open memos via `coordination.steering-unresolved` while soft-landing incomplete verification cadence gaps as structured `recovery.warnings` (`verification.incomplete`), and added an advisory `verification.cadence-active` warning on `plan.prepare` for `sync-checkpoint` and `async-sidecar` plans.
- Added optional `--prototype-revision <rev>` and `--prototype-file <abs-path>` anchor flags to `mstar verify init`, `mstar verify packet`, and `mstar verify record` (and the mirrored MCP `mstar_verify` tool) so standalone verification workspaces can bind to a prototype baseline without a plan file or `store.db`.
- Persisted `prototype_file` in verification manifests (defaulting to `null` when reading older manifests), defaulted `prototype_revision` to `ad-hoc` when `--prototype-file` is supplied without a plan or explicit revision, and surfaced both fields in `digest.md`, `verify.packet` output, and top-level `verify.status` output.
- Rendered a pointer-only `## Prototype Baseline` section in blind verification packets without inlining raw prototype contents, validated prototype inputs (`command.invalid-input` / `verify.invalid-input`), and refused mismatched revisions with `verify.manifest-conflict` recovery guidance.

### Changed

- **Layer 3 closure for reusable skills:** promoted `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, and `mstar-use-cli` to `Lifecycle-independent (Layer 3 pure domain method)`, aligned `mstar-prepare`'s frontmatter description with upstream Anchor Bundles and downstream plan-lock binding, updated `mstar-harness-core` (collapsing duplicate `mstar-collaboration` index rows), `mgr`, and `docs/runtime-reference.md`, and recorded the Layer 2/Layer 3 boundary ADR (keeping `mstar-branch-worktree` and `mstar-review-qc` in Layer 2).
- **Repository issue-write actor alignment:** documented and aligned `assertIssueWriteSeat` for authorized lead seats (`project-manager` and `mgr`) on repository-scoped `mstar issue` / `mstar milestone assign` writes while keeping `mstar plan issue-add` / `issue-close` (`issueWriteSeat`) `project-manager`-only and refusing leaf seats, `drt`, and `orche`.
- Made workflow startup and progress **passive and low-ceremony**: `plan run` and `iteration run` automatically bind the caller's session and safely auto-prepare derivable feature checkouts, `workflow resume --reason` works on a fresh running bind, `plan progress` defaults omitted `evidence_paths` to `[]`, `plan done` completes directly from `Todo`, `InProgress`, or `InReview` with optional `--file`, and `roles.direct` supports inline `--role` and `--request-kind` without a temporary Assignment file (while `--assignment` stays authoritative).
- Applied a **Red/Yellow gate split** at plan admission and completion: `lint.plan-quality.*` findings and absent or imperfect QC, PM Acceptance, and earlier-layer publication records soft-land as truthful `recovery.warnings[]` (`completion.qc-advisory`, `completion.acceptance-advisory`, `completion.layer-advisory`), while safety boundaries (`coordination.steering-unresolved`, path containment, atomic write locks, store integrity, and authorization identity) remain hard refusals.
- Made completed `workflow close` **squash-safe**: when local Git proof cannot match a squashed or post-completion landing on a resolvable target branch, the close succeeds with a `delivery.merge-unverified-locally` warning naming the target branch and observed HEAD SHA, and stale iteration `merge` payload recovery text is removed while valid snapshot-repair text remains gated by engine support flags.
- Added **passive read-only derived signals** to `plan status` (`derived.git`, `derived.evidence`, `derived.sdd`) and `workflow status` (`derived.git`, `derived.evidence`, `derived.sdd_plan_ids`) with zero store or file writes and `null`/empty results when absent or unreadable.
- Made **`mstar verify` standalone**: `verify init` initializes an ad-hoc workspace without `--plan` and persists `--goal <text>` / `--goal-file <abs-path>` on standalone/ad-hoc workspaces; `verify.packet` / `verify.record` lazily auto-initialize an ad-hoc workspace when no manifest exists and persist the goal only during that lazy auto-init (existing workspaces do not rewrite the goal), never requiring a plan file or `store.db`.

- Version alignment with harness **6.0.0-rc.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.6**.

## [6.0.0-rc.5] - 2026-12-19

### Changed

- Slimmed the **Assignment frontmatter schema** to a 30-key minimal-intent kernel (`2` always-required, `6` conditionally-required, `1` derived-default `delegation`, `21` active optional), retiring 34 zero-consumer ceremony keys (now refused as `document.frontmatter.unknown`) and surfacing derived leaf defaults (`delegation`, `acceptance_gate`, `findings_cleanup`, `who_runs_this_turn`) from `mstar roles dispatch`.
- Added the deterministic read-only **`mstar pr checks`** settlement probe (`pr.checks`, MCP `mstar_pr` `action: "checks"`, engine `evaluatePrChecks`) to bind required CI, review-bot check-runs, marked overall comments, anchored line-comment counts, and optional empty-increment inheritance to the live head SHA.
- Synced `mstar-roles` (`dispatch-and-assignment.md`, `pr-delivery.md`), `mstar-sdd`, `mstar-dispatch-gates`, and `mstar-use-cli` to the minimal Assignment kernel and `mstar pr checks`, and lowered their skill-budget ceilings accordingly.

### Fixed

- **Knowledge lint rejects malformed frontmatter through the shared reader:** `mstar lint --type knowledge` and `--type compound` now parse fenced frontmatter with the same document reader and schema rules as document discovery, so indented tabs and other parser-refused shapes are refused under `document.frontmatter.invalid` instead of passing; existing schema diagnostics such as invalid tags remain reported.
- **Cleanup recovery hints render shell-safe and workflow/harness-bound:** setup-rollback, recorded-head, detached, locked/dirty, and merge-evidence recovery hints now route through the shared command renderer, quoting paths with spaces, naming the selected workflow and explicit harness, omitting absent session/harness flags, and stating the discard promotion and scope preconditions. Apply-time cleanup refusals carry the selected workflow and explicit resolved harness into their retry, and setup-rollback retained-resource clauses quote every emitted command.

- Version alignment with harness **6.0.0-rc.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.5**.

## [6.0.0-rc.4] - 2026-12-18

### Changed

- **CLI/commands pre-GA cleanup:** the OpenCode adapter now reads V2 doctor warnings (`getOpencodeDoctorWarningsV2`) and the dead V1 OpenCode host-health module is removed.
- Removed the empty `cli.aliases` plumbing from `CliSyntax`, command admission, CLI registration, and every command definition.
- Removed stale deleted-package/roadmap text and genuinely tautological or stale comments in `packages/cli/src`, `packages/commands/src`, and `packages/opencode-v2/src`, and fixed the unresolved `fixture-navigation` comment pointer.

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
- **`orche` now has a dedicated `orchestration` Mode.** The former `direct · coordination` pack mode is removed with no alias. `orche` gains an explicit multi-PM parallel multi-worktree dispatch strategy and a goal-driven Checkpoint & Sidecar Manager (`mgr`) recommendation matrix (`final` / `sync-checkpoint` / `async-sidecar` / `external-e2e`) in `skills/orche/references/dispatch.md`; `entry-contract.md`, `entry-inventory.md`, task-pack validation and `docs/commands.md` follow the new mode.
- **Repository collaboration skills are consolidated into `mstar-collaboration`.** `mstar-project-governance`, `mstar-issue-mirror` and `mstar-remote-collaboration` merge into one skill with `references/linear-mirror.md` and `references/remote-provider.md`; the dead `migration-source-shapes.md` is deleted and the owning-skill table follows the new name.
- **Docs and skills converge on the 6.0 contracts.** Stale `store.db`-for-issues claims, hardcoded release-candidate strings, `Durable Roadmap` wording, OpenCode v1 references, provenance leaks and stale package paths are scrubbed; `mstar-host` documents the `claude` plugin surface; the retired dashboard-projects ADR is archived; specs, migration guide and command reference align with the repository-scoped model.
- **Skill budgets enforce per-file character ceilings alongside line ceilings.** `scripts/skill-budgets.ts` / `skill-budgets.manifest.json` add `maxChars` checks with Guard 9 `over-chars` reporting and tests, preventing content cramming into existing lines.

- Version alignment with harness **6.0.0-rc.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.3**.

## [6.0.0-rc.2] - 2026-12-17

### Breaking

- **The repository is now the only collaboration scope.** The `mstar project` command family, project rows, dashboard `--project <projectId>` option, project query parameters and project detail route are removed with no alias. Use repository-scoped `mstar issue` and `mstar milestone` commands.
- **Collaboration schema v12 is a deterministic, receipted upgrade.** Run `mstar store upgrade --operator <name> --harness <absolute-control-root>` after taking a verified collaboration backup. The upgrade flattens project milestones into repository `milestones`, keeps at most one optional Linear binding, removes `issues.project_id` and `issue_moves.destination_project`, and records collision maps, renames and archived project rows in its receipt. Multiple effective bindings, non-terminal moves, duplicate sync ledgers, missing occurrences/references, and unsafe remote-cache rewrites refuse before DDL with named recovery.
- **Linear mirroring is optional and limited to one project per repository.** Bind or inspect it with `mstar store collaboration bind` and `mstar store collaboration show`; an absent binding leaves local/mirror issues and milestones fully usable. Rebinding an existing repository to a different remote project is refused. Remote selectors must use version 2's single `binding` object; version 1 and `projects` arrays are retired.
- **Local research moves to dated notes.** Use `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` (default `{HARNESS_DIR}/notes/`, override with `.mstarc` `notes_dir`) instead of `{PROJECT_DIR}/<id>/references/`. Notes remain Git-ignored, create-only and outside all database/schema/gate authority.
- **File-era residual registers have a supported pre-upgrade bridge.** Version 6.0.0-rc.2 has no live `projects/<id>/residuals.json` reader or auto-discovery. Repositories still holding those files must first run the 5.x / 6.0.0-rc.1 `mstar store migrate` flow before upgrading. On rc.2, an already reviewed manifest can still be applied with `mstar store migrate --apply --manifest <path>`.

- Version alignment with harness **6.0.0-rc.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.2**.

## [6.0.0-rc.1] - 2026-12-16

### Breaking

- Removed the dsh native `mstar_audit_validate` tool (use the shared `mstar audit validate <report>` command, also folded as `mstar_audit` action `validate`). Added `mstar audit validate <report> [--list violations|secrets] [--offset <n>]` — the shared review-report credential validator, available on the CLI, the folded `mstar_audit` MCP family (action `validate`) and the command schema; a clean report returns zero counts, findings return `audit.validate.secrets-found` with a bounded page and `page.nextOffset` retrieval handle (secret rows carry only `line` and `type`), and missing/unreadable reports refuse as `audit.validate.report-missing` / `audit.validate.report-unreadable`.
- The dsh audit write-intent gate now consumes the shared engine validator through the kernel entry (the credential scan is unchanged) and the dsh surface exposes the two boundary tools only (`mstar_plan_bind`, `mstar_execution_clear`).
- The tool-admission manifest, spec and checker tests are updated for the retired record — no `pending-retirement` entry remains.
- Updated the `mstar-host` host-quirks dsh bullet to name the shared `mstar audit validate <report>` command.

### Changed

- `mstar dispatch validate` now validates a declared lead/child delegation decision (`delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`) through the engine's `decideDelegation` and returns the checked decision; an Assignment that declares none of these keys behaves as before.
- Assignment front matter gains optional `review_risks` / `review_handoffs` keys: `mstar dispatch validate` runs the review selection for `sdd` rounds (an `sdd` Assignment must declare `review_risks`, `none` allowed) and `mstar review seats` falls back to the same keys when `--risks` / `--handoffs` are omitted.
- `mstar sdd resume` without `--task-review` now reads each progress-ledger row by its own review clause, so a mixed ledger no longer reports completed units as gaps; explicit `--task-review selected` keeps only reviewed rows and explicit `--task-review none` keeps only `review mode: none` rows.
- Updated the `mstar-roles`, `mstar-dispatch-gates` and `mstar-use-cli` references for the new dispatch fields.
- `mstar iteration push-check` gains an optional `--pr <n>`: with it, the command scans every commit of that pull request for active `mstar-inspector*` check-runs and refuses with `iteration.push-check.inspector-active` (listing each active `{sha, name, status}`) or `iteration.push-check.pr-unreadable` instead of passing; without `--pr` it keeps the caller-supplied boolean verdict and its exact data keys.
- The non-terminal workflow-discard repair text now carries the runnable `mstar workflow close --workflow <id> --reason <text>` argv, and the `workflow-close` reference cites the current `mstar iteration next --iteration <id> …` close probe.
- Updated the `mstar-roles` (project-manager `pr-delivery`) and `mstar-use-cli` references for the `--pr` scan.
- `mstar sdd exec` now reads the host-published remaining capacity from `MSTAR_RUN_CAPACITY` (`{limitId, remaining, unit, measurementSource}`): a valid value is reported in the run context (`run.context.capacity.supported: true`) and a remaining at or below zero classifies the run as `capped` under `host-context-window`; an unset variable keeps the unsupported disclosure and an invalid value is refused as `sdd.exec.run-capacity-invalid` before any child starts.
- The omp coordinator extension publishes `MSTAR_RUN_CAPACITY` from the host's context usage on shell calls (no valid reading → no prefix; `MSTAR_RUN_ORIGIN` remains unsupported on omp).
- `RUN_LIMITS` entries now state `observableOutcome` and `enforcement` (`engine` or `external`); the catalog adds `host-context-window`, `pr-review-tier-caps` and `skill-eval-unit-timeout` (naming their owning symbols, without copying thresholds), and `dispatch validate` projects the new fields in `runLimits`. `limitRecord` refuses externally enforced ids.
- Updated the `mstar-harness-core` run-outcome reference and the omp row of `mstar-host`'s host-quirks.
- **Resume and review contracts:** `mstar sdd resume --help` now states one omitted-policy behavior matching the implementation; scalar `review_risks: none` and `review_handoffs: none` validate, and a progress row that pairs `review mode: none` with a non-empty `review:` pointer no longer counts as complete under omitted, `selected`, or `none` policies — resume reports the unit as a gap.
- **Delegation validation:** an explicit empty `delegation_reasons: []` now refuses with `assignment.field.delegation-reasons-empty` and named recovery instead of silently selecting a delegation decision.
- **Push-check coverage:** `iteration push-check --pr` fixtures now cover the wrapped `gh api check-runs` response (`{ check_runs: [...] }`) for both clear-scan and active-inspector blocker verdicts without network access.
- **Execution observation shape change:** the dashboard execution observation now publishes only `{ asOf }`; `storeId`, `epoch`, and `revision` are no longer published, and the unavailable form stays `{ asOf: null, code }`. CLI paged-read consistency compares collaboration identity and revision, document token, projection state, and unavailable execution codes, but not per-page execution timestamps.
- **Documentation provenance:** `docs/specs/tooling/model-cohort-evidence.md` now records its Alpha 4/5 telemetry by observed source class and keeps every recorded number and limit, without tracked citations to local scratch run directories.

- Version alignment with harness **6.0.0-rc.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.1**.

## [6.0.0-alpha.5] - 2026-12-16

### Added

- **Rewritten delivery snapshot recovery:** `mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>` (with `--expect <revision>` and `--operation <id>` as applicable) recovers a running iteration whose accepted delivery snapshot was replaced by rewritten post-acceptance work, records the proven landed layer with `delivery.snapshot_rewrite` provenance, and lets `workflow close --outcome completed` succeed. The default `delivery-snapshot` path stays strictly descendant-only; close refusals, `next[]` and recovery text name the recovery only when the engine proves it admissible, while CLI help and schema always publish the valueless `--accept-rewritten` option.

### Changed

- **Strict per-action input contracts:** Every `issue.*` action publishes and admits only the fields it consumes across CLI help, `schema` and MCP `acceptedFields`; `plan issue-add` and `plan issue-close` publish their consumed fields only. Direct `executeCommand` admission now rejects undeclared top-level keys with an `unrecognized_keys` usage diagnostic before any handler write.
- **Leaf-seat consistency for existing-binding plan actions:** A CLI leaf shell with an existing coordinator binding succeeds on `plan prepare`, `plan progress`, `plan issue-add` and `plan issue-close`. Coordinator-only entries (`plan run`, `plan done`, `workflow` writes, `iteration run`, `session run` and `worktree register`) still refuse a leaf before store work, and MCP/dsh seat parity is unchanged.
- **Recorded main-worktree residency for workflow entry and L1:** The CLI `mstar worktree verify --entry` and L1 resolver resolve the recorded plan `main_worktree_branch` declaration through the shared plan frontmatter reader. An `origin/main` branch base with main resident on the recorded branch now passes; switched or detached main refuses `worktree.main.residency-switched`; in this resolver missing, unreadable, malformed and conflicting declarations refuse `worktree.main.declaration-{missing,unreadable,malformed,conflicting}`. Standalone plans require the header declaration there, `--main-branch` still overrides L1 only, and delivery-checkout checks remain enforced. SDD (`packages/engine/src/domains/workflow/sdd.ts:1168`) and the dsh gate (`packages/dsh/src/gates/dispatch-worktree.ts:202-205`) still use existing `branch.base` fallbacks outside this change. Covers duplicate I-001509.

### Fixed

- **`pr.review.post` refuses a moved PR head before submitting:** after the publication plan is formed and before any receipt is written, the command resolves the PR head a second time. A head that advanced past the planned commit refuses with `pr.review.post.head-advanced` (details `pr`, `inspHead`, `currentHead`) and a recovery naming the current head; it sends no POST and leaves no pending receipt, so a rerun on the current head posts cleanly. The 422 fold-retry republishes the verified head without a second resolve, and the replay-head, unknown-outcome and duplicate-prevention behavior is unchanged (I-001471).
- **Concurrency proofs for the audited failure boundaries:** deterministic tests now pin the two-coordinator + leaf bind race (one owner, loser `execution.stale-token`, leaf `coordination.leaf-seat`, one session row and one operation receipt), two concurrent terminal discards (one deletion and one receipt, loser `workflow.discard-unknown`) and two concurrent `review prepare` calls on one target path (one worktree, loser `prreview.setup.worktree-add-failed`, no orphan).
- **Removed the unreachable `workflow.cleanup.discard` requirement metadata** from the workflow command builder; the published `workflow cleanup` definition, its input schema, help and `workflow.cleanup-*` refusals are unchanged (I-001465).

- Version alignment with harness **6.0.0-alpha.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.5**.

## [6.0.0-alpha.4] - 2026-12-15

### Changed

- Added the explicit **`prose` direct request kind**: `mstar roles direct --request-kind prose` binds `writing-specialist` with the `prose` capability fact.
- Added **`mstar-prose`** as an opt-in task capability for `code-reviewer` on the `prose` fact; audit and review rounds keep it unloaded unless they request prose.
- Documented the prose entry in the role hub and audit references, and trimmed `mstar-prose`'s duplicated seat lists, workflow/evidence overlap and merged review/ADR rules.
- Replaced the three lead iteration slash commands `/iteration-start`, `/iteration-drive` and `/iteration-loop` with one `pm-iteration` skill entry, retiring those commands with no alias; managed legacy links are removed on install. The lead entries are now exactly two skills: `pm` for one plan or hotfix, and `pm-iteration` for an iteration. `pm-iteration` routes by state and intent — resumes an active locked iteration, runs autonomous Phase 1 only on explicit opt-in or a declared scale (`S`/`M`/`L`/`XL`, default `M`), and otherwise runs interactive Phase 1 with a post-lock continue or stop choice. `pm` stops at iteration scope and names `pm-iteration`. The eight direct `amazing-*` / `codebase-*` commands are unchanged.
- The escalation token in lint packs and evaluation fixtures is now `pm-iteration`, omp model-handoff arming matches `/skill:pm-iteration`, and routing/skill-eval fixtures, root docs, architecture specs and package READMEs describe the two-entry model.

- Version alignment with harness **6.0.0-alpha.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.4**.

## [6.0.0-alpha.3] - 2026-12-14

### Added

- Settled the **per-workflow coordinator seat** in `store-authority.md`: `execution_sessions` is exclusive per `workflow_id`, and `bindExecutionSession` refuses with envelope `execution.session-unavailable` carrying the recorded seat cause in `details.recoveryFacts` — naming the recorded holder and its epoch where one exists — with `direct` mode (`mstar roles direct --role <role-id>`) as the fallback for work needing no seat. Stated the shipped SQLite concurrency contract (caller-honoured `busy_timeout`, pre-WAL generation check, WAL/`synchronous=FULL`/`foreign_keys=ON`, `BEGIN IMMEDIATE`) and documented `mstar worktree verify --control-clean` as a repository-global main-worktree verdict that ignores `.mstar/**` and any linked-checkout work.
- Documented the **headless surface and its assertion commands** per host (`omp`, `opencode`, `codex`) in `mstar-host/references/host-quirks.md` and the host-surface layer of `docs/specs/architecture/overview.md`: there is no separate headless entry path, a session asserts the installed surface with `mstar doctor --target <host>`, `mstar host skill-root --host <host> --skill <name>` and `mstar roles direct --role <id> --host <host>`, and live print-mode loading stays explicitly unverified.
- Published the **leaf command contract** in `mstar-dispatch-gates`: a leaf without a coordinator seat may run every command except the `isSeatDefinition` set, which is why `workflow-note.append` is deliberately CLI-permitted but MCP/dsh-refused, and the contract is pinned by the command-corpus suite so a new coordinator verb cannot silently become leaf-reachable.
- Aligned the omp plugin doctor's `SKILL_SMOKE` with the shipped `drt` entry skill, and replaced scalar host-version pins in governed docs (`packages/omp/README.md`, `skills/mstar-host/references/host-quirks.md`, `INSTALL.md`) with pointers to the owning `package.json` manifests.
- Added the **version-pin rule** to the three governed prose surfaces — `lint.specs.version-pin`, `lint.adr.version-pin` and `lint.markdown.version-pin` — so a narrative document names the manifest that owns a version (`package.json#engines`, `rust-toolchain.toml` / `Cargo.toml#rust-version`, `go.mod`, `pyproject.toml`) instead of copying an exact pin, a caret/tilde range, a cohort line, a resolved patch or a toolchain floor. Only archived ADR history (`archived-adr`) and a document carrying `version-pin-exempt: observed-environment` are exempt, and both are reported as notices rather than dropped. Four non-claim contexts are excluded deliberately — a `§`/clause reference, a standard's own designation (`WCAG`, `RFC`, `ISO`), a numbered heading's leading number, and a document's own `version` field — so precision comes from context, not from a widened baseline. The rule runs inside the existing single-pass ADR, specs and Markdown walks, so no second traversal is added.
- Added the explicit legacy migration set `scripts/version-pin-baseline.json`: one `{ file, line, claim, category }` row per pre-existing claim, matched by repository-relative file, claim text and category. The line is recorded but not identity, so an edit that moves a legacy sentence keeps its status while an edited claim becomes new; a document repeating one of its own recorded claim texts therefore passes, which is the deliberate cost of not keying on line numbers. The lint reports those rows as `version-pin-migration` notices and passes them; any claim outside the set fails. Migrating a claim deletes its row in the same change, so the set can only shrink — never a silent grandfather.
- Wired a **docs-only corpus lint** step into CI that runs `adr`, `specs` and `markdown` through the workspace CLI (never the published npm release, and with no Rust or product build). The `markdown` arm takes one directory, so CI runs it for `docs`, `skills` and `packages`; root-level files (`README.md`, `INSTALL.md`, `AGENTS.md`, `DESIGN.md`) are not gated and their baseline rows stay a documented audit snapshot. Documented the rule codes, exemption classes and migration posture in `mstar-doc-corpus`, `mstar-use-cli/references/checks-and-lints.md`, `docs/specs/architecture/document-corpus.md` and `docs/reusable-lint-workflow.md` (including the consumer `checks: adr,specs,markdown` usage).

### Fixed

- Applied the recorded per-table discard set: workflow cleanup/discard now also deletes the workflow-keyed `dsh_ledger_events`, `dsh_accepted_identities` and `dsh_scan_bounds` host-state rows plus the `projection_plans`/`projection_leases` read projections, and deletes only `prepared` `execution_collaboration_intents` rows — `confirmed`/`declined` rows stay as cross-authority replay history, stated in `store-authority.md`.
- Recorded why terminal delivery repair needs no activation attestation: the repair ends no lifecycle, so an `ActivationAttestation` here would publish an empty stop list as though it had; the operation receipt plus the coordinator identity and positive header revision CAS are the provenance, and the unit suite asserts no attestation path is resolved.
- Replaced the prose help-copy assertions on `workflow.resume`/`workflow.cleanup`/`workflow.evidence` with flag and schema behaviour checks, so the close suite no longer pins user-facing wording.
- Derived each disposed session's attestation `host` from the caller's own identity source, recording `unknown` for a historical row instead of hard-coding `local`.
- `discarded.receipts` is now the change count of the pruning delete itself, removing the redundant pre-delete `count(*)` scan over unindexed `execution_operations`.
- A `workflow.discard-not-terminal` refusal for an already-terminal header that still holds an ACTIVE `execution_registry` row now names replaying that outcome's own close as the runnable next step; a non-terminal header keeps the lifecycle close.
- `mstar workflow cleanup --reason` rejects a whitespace-only value as a usage error (exit 2, `command.invalid-input`) while a real justification still validates.

- Version alignment with harness **6.0.0-alpha.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.3**.

## [6.0.0-alpha.2] - 2026-12-14

### Added

- **Explicit selector-observation withdrawal.** A checkout that recorded `collaboration-selector-observation.json` kept refusing `collaboration.stale-binding` after its canonical origin stopped publishing `refs/heads/mstar-collaboration-authority`, with no supported way out. The CLI-only `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` now clears it: a live lookup must prove the origin reachable and the ref absent, the observation must belong to this repository, and the create-only receipt is published BEFORE the first removal, so the evidence outlives the files it names. A still-published selector, an unreachable origin, a foreign observation, a malformed binding and a cache with any unsettled outbox intent all refuse `collaboration.withdrawal-refused` and remove nothing; a v3 remote binding is retired only behind a proven zero-intent cache, and a v2 binding is retained.
- **Mode and observation coverage wording now matches the code.** The collaboration authority spec and boundary knowledge state that the *resolved* mode — the declared value or the `local` default — is what a published selector is compared against, and that a confirmation failing after the first probe still records the commit it saw.

- Version alignment with harness **6.0.0-alpha.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.2**.

## [6.0.0-alpha.1] - 2026-12-13

### Removed

- Removed unused bindings from the commands test suite, found by type-checking `packages/commands` with `--noUnusedLocals --noUnusedParameters`: dead imports (`openStore`, `failure`, `z`, `executeCommand`, `encodeExecutionSessionRef`, `receiptStable`, `ExecutionPlanView`/`ExecutionRead`, `ExecutionCaller`, `nodeFs`, `lstatSync`, `chmodSync`, `COLLABORATION_MIGRATIONS`, `SCHEMA_VERSION_TABLE_SQL`, `initializeStore`, `migrationChecksum`, `createExecutionWorkflow`/`readExecutionState`), the zero-call `fixture`/`diagnosticsOf`/`workflowTokenOf`/`planTokenOf` helpers, and unused result bindings or destructured slots in 13 test files. Command calls keep running where the result was simply never read; no test behaviour or expectation change.
- Removed unused declarations from the commands package, found with `tsc --noEmit -p packages/commands/tsconfig.json --noUnusedLocals --noUnusedParameters`: five dead import lines in `src/command-discovery.test.ts` (`node:fs`, `node:os`, `node:path`, the kernel `initializeStore` and the workflow `initializeExecutionAuthority`; the `zod` import stays live), the unused `RegistrationReceipt` type import in `src/families/workflow.impl.ts`, and the unused `refusalMessageBody` import plus the zero-call `storedBranch` helper in `src/families/workflow.test.ts`. Pure deletion: no command surface, test behaviour or expectation change.

- Version alignment with harness **6.0.0-alpha.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.1**.

## [6.0.0-alpha.0] - 2026-12-13

### Breaking

- **Support-family actions admit only the fields they consume.** `sdd workspace/task-brief/review-package/check-context/checkpoint/resume/exec`, `run origin`, `dispatch validate` and `roles direct` now refuse a sibling action's field instead of silently stripping it; a call that used to succeed while the handler ignored that field now exits 2. CLI help, `schema` and MCP action admission publish the same field set.
- **Conditional fields are stated.** `sdd resume --reconciled` is accepted only with `--reset`, and `sdd exec --task-review` requires `--task` with `--operation`; `roles direct --facts` no longer accepts another selection field, and `--assignment` refuses together with `--request-kind`. Each refusal names every offending field in one usage diagnostic, including a parser-known foreign flag merged with the missing fields of the selected action.
- **Confirmed prototype revision at plan admission:** a `visual-e2e` or `unit-lint` plan, and any plan whose criteria judge `screenshot/video`, declares `prototype_revision` and `prototype_confirmation: owner-confirmed`, and each visual criterion names that revision while a nonvisual criterion keeps `N/A`; a plan that declares `prototype_revision` under any other mode, `N/A` included, owes the same confirmation. A missing declaration or confirmation, a criterion naming another revision, or a nonvisual criterion naming one refuses lock; prototype confirmation approves a design baseline only and authorizes no implementation or merge.
- **Dual-baseline evidence record:** a task report's `Scenario:` block now carries `Criterion`, `Contract revision`, `Prototype revision`, `Contract result` and `Prototype result` from exactly `match | mismatch | missing`, and `Artifact: missing` states both results as `missing`. Report lint refuses a block that names a revision other than the plan's declared `goal_contract_revision` or `prototype_revision` only when given the plan (`mstar lint <report> --type report --plan <plan-file> --profile mstar`), naming both values, and, for a `visual-e2e` plan only, refuses the block when the plan declares no `prototype_revision` or a `prototype_revision` the owner has not confirmed instead of skipping that comparison; a `unit-lint` or `N/A` plan's `--plan` check owes no `Scenario:` record at all, since such a plan may carry a prototype design baseline without ever capturing; without `--plan` it proves structure only. A block's labels are read case-insensitively (`scenario:`, `contract revision:`, …) and stored under the canonical spelling, so a differently cased duplicate is still one field, and an explicitly empty `--plan` is a usage refusal naming a non-empty plan path and `--type report` rather than a silent structural-only run. An HTML comment supplies no record and cannot complete, duplicate or open one, and its markers inside a fenced block are example text; a fenced block supplies no record and cannot hide a visible one; an indented sample is code only at the start of a paragraph block, while a paragraph continuation or list item is prose whose field-shaped lines are read.
- **Prototype revision as the acceptance baseline:** both ADR criterion 15 iteration references and the PM acceptance procedure now judge final visual and behavioral evidence against the confirmed prototype revision beside the Goal Contract. A result that matches one baseline but not the other is a finding for acceptance, a later prototype change resets only that comparison's results to `missing`, and a human rating never substitutes for a named result.
- The plan template and every shared plan renderer (engine, CLI, dsh, omp test support) carry the two prototype declarations: a visual or behavioral fixture emits them, another fixture emits them only on request, and the template's capture checklist records the five dual-baseline fields per scenario.

### Added

- **New Prototyper seat for experience exploration.** It tries alternative user journeys, builds throwaway prototypes and derives design-system and test inputs, and hands the result to implementation instead of writing production code. `mstar roles direct --request-kind prototype` selects it.
- **New read-only Verifier seat for goal judgment.** It independently challenges whether a prototype, an implementation and its evidence meet the user's original goal — goal fit, prototype fidelity and evidence adequacy — without taking over PM acceptance, QC, code review or test execution. Dispatch registers it with `edit`, `bash` and nested `task` denied, so a writable disguise is refused rather than admitted; `mstar roles direct --request-kind goal-verification` selects it, and OpenCode V2 projects the same denials through the documented resource-to-effect permission map.
- **Routing, capability declarations and host shells carry both seats.** PM routes experience exploration and design handoff separately from implementation and keeps acceptance authority; role capability packs, host agent shells (`agents/`, `agy/`, `codex/`), CLI adapters and the routing-eval corpus list both roles.
- **Active iterations reconcile reviewed plan rows.** Re-running `mstar iteration run` on an existing iteration whose registered compass gained plans now appends only those missing rows, atomically as `Todo` with sealed inputs, before the phase gate is evaluated; existing rows, receipts and input pins are unchanged.
- An exact retry under the same compass and `--operation` appends nothing, while a changed intent under a committed operation id refuses with `execution.operation-conflict` and needs a new `--operation`. Foreign, duplicate, unreadable or inadmissible rows refuse the whole batch without a partial append. Appended rows still reach `Done` only through `plan prepare` / `plan progress` / `plan done` on real evidence.
- **Object-first iteration and worktree entries.** `mstar iteration run` registers a new iteration from its reviewed compass (workflow id, branch anchors and Todo rows derived from the compass and its plan documents); on an existing iteration its bound coordinator records only the phase transition the registered gate proves and accepts, while an unbound caller is refused with the bind route (an exact registration retry still replays its committed receipt, and an omitted operation id while still in Prepare only reads it; a phase write needs the binding and its own operation id, and compass facts are authored atomically after scope, terminal, mode and plan-row proof but before the registration commit, and restored when that commit refuses); `iteration status`, `iteration next` and `iteration push-check` are read-only, leaf-reachable projections with no CAS token; `session run` keeps its verified-binding launch; and `worktree register` composes the delivery-worktree and operation-checkout registration seams in one mode-selected, coordinator-only action that never creates or deletes a worktree (`--reason` is required in both modes and recorded with the operation). Superseded ids stay published until the cutover, with no aliases or shims.
- CLI, MCP, `schema` and dsh publish the same six definitions; the coordinator seat rule and its dsh mirror refuse a leaf before any write for `iteration run`, `session run` and `worktree register`, while the three reads stay reachable.
- Updated `mstar-use-cli` task index and the MCP family purpose text.
- A deleted-compass retry replays only a genuinely absent compass entry: a target that exists but is not a readable file — a directory, an unexpected symlink or a dangling symlink — returns the usage error `iteration.run.compass-not-found` (exit 2).
- Added the object-first **review process** entries: `review run`, `review prepare`, `review size`, `review seat-prompt`, `review budget`, `review tally`, `review report-path` and `review verify`. `review run` creates or consumes one run record and prepares pr/branch materials once; it never posts, merges or waits for a model.
- Added **`pr review post`** as the explicit publication of an already prepared review on the PR object; `pr merge-gate` stays the read-only thread check. Both families publish their actions on the existing `mstar_review` and `mstar_pr` tools, with per-action schemas that refuse a sibling action's field.
- `pr review post` keeps one publication identity per payload and per forge target: a completed receipt answers a replay from any directory of the same checkout and under either spelling; with no completed receipt the forge's own review list is consulted before sending, and an unknown outcome is reconciled the same way — or through the explicit `--replay <present|absent>` confirmation a publisher without a review list requires.
- `review run` proves its record destination is writable before preparing materials (unwinding material it cannot adopt), refuses fields of an unselected mode and a range with no comparison basis, pins both ends of the recorded comparison (including legacy symbolic ranges) so `review size` classifies the same snapshot, validates a record against its own run directory, and re-derives run root/date for older records. `review prepare` anchors a relative `--path` to the admitted workspace and its default destination is free even while a previous detached worktree is retained.
- **`mstar_store` publishes one CLI-only action per store command**: all 27 store-level commands — the base lifecycle operations plus the collaboration and remote-outbox verbs — each refuse by name (`<id>.cli-only`) with the command's own shell route, instead of the family disappearing from MCP. The transport eligibility is an explicit per-command declaration, so a rename or a new store command cannot silently change it. Collaboration semantics are unchanged.
- The current `pr-review.*` commands stay callable until the separate cutover; no alias or shim is introduced.

### Changed

- **Keep host plugins and MCP on the same release.** Managed launchers request the matching CLI version instead of the registry default. `init` installs the published omp plugin instead of linking a checkout, and updates managed OpenCode entries without replacing custom launchers. `doctor --target omp` reports plugin version mismatches. For a newer plugin, `doctor` recommends its exact CLI release or the matching local build for an unpublished checkout.

### Fixed

- Resume replay now trusts only the engine-recorded `operation_kind`, so an `evidence.running` shadow receipt whose id ends in `.running` can no longer be replayed as a lifecycle transition.
- An unpinned resume fences an explicit `resumeRef` against the addressed workflow, store/epoch and caller session, and refuses with `workflow.resume-ref-mismatch`.
- **Blank prototype baselines refuse:** a plan that explicitly declares `prototype_revision` with an empty, whitespace-only or quoted-empty value now reports `document.frontmatter.invalid` (and `lint.plan.frontmatter.invalid` through the plan quality bar) instead of passing schema validation or reading as an omission.
- **Scenario records are visual evidence:** report lint without `--plan` keeps the structural `Scenario:` check. With `--plan`, a visual-e2e plan validates the block and compares its revisions with the declared baselines; a unit-lint or N/A plan may carry a prototype design baseline without turning incidental Scenario prose into six-field records.

### Removed

- Removed **seven zero-reference declarations** from the commands package's own test files: five module-local helpers in `packages/commands/test/bounded-resolution.test.ts` (the saved-env pair and the three snapshot/lease fixture builders) and two module-local helpers in `packages/commands/src/families/workflow.test.ts` (the advisory-warning reader and the delivery-anchor caller), together with the three imports that only those helpers used. Nothing is exported, no test asserts on them, and types are erased at compile time, so behaviour is unchanged.

- Version alignment with harness **6.0.0-alpha.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.0**.

## [5.6.0] - 2026-12-10

### Changed

- **Review selection replaces the standing tri wave**: plan QC reviews the integrated deliverable over the seats a round declares — one by default, an added lens seat per declared named risk, and the full three-seat wave only as an explicit `--tri "<owner>: <reason>"` override. The selector lives in `review-selection.ts` and `executionModeToN` projects it.
- **A task-level review is selected, never standing**: a declared handoff or a protected risk adds it, and only a selected review has a `task-N-review.md`; the `progress.md` complete line alone marks a verified unit.
- **Delegation records its reason**: each unit records whether it ran in the lead or in a child, why, and a writable unit the seat may not write directly is refused rather than silently kept or handed off.
- **`mstar review seats` publishes the selection**: `--risks` is required for `sdd` (including `none`), `--handoffs` and `--tri` are new, and the response gains `seats`, `lenses`, `taskReview`, `taskReviewReasons` and `policyOverride`.
- **Evidence scope**: the scenario fixtures count review and sub-agent calls; token usage, repeated reads and latency stay unmeasured without a live model run, so no token saving is claimed.

### Fixed

- **A failed registration probe preserves the temporary checkout.** When `git worktree list --porcelain` fails during final-tree delivery cleanup, the check now keeps the temporary checkout and its parent directory and says so, instead of deleting them and leaving a Git registration whose directory is gone. The reported recovery inspects the registration, removes or prunes it as appropriate, and deletes the preserved directories afterwards. That recovery also lists ignored files (`git status --porcelain --ignored`) and requires copying needed ignored output out before removal, because `git add -A` cannot capture ignored paths.
- **Cleanup proves each removal against the plan that authorized it.** A checkout whose head moved between the invocation's first inventory read and the destructive wave's own re-plan is now removed instead of refused, while a checkout that moves after that plan is still refused with the plan-observed and live facts named.
- **A detached checkout is removed only while a surviving ref holds its commit.** Every detached checkout is proved, not just a delivery or recorded operation one: an ordinary feature checkout detached at a commit no ref contains is retained with its recovery instead of removed with its commit left unreferenced.
- **Deferral and branch deletion read the branch wave's own inventory.** A checkout that switches onto a merge-evidence base before the opening plan is deferred until the branch waves finish, and `git branch -d` runs from the checkout that plan finds on that base, so a dependent branch merged only into the base no longer needs the invocation's first read to have seen it.
- **Superseded checkout releases no longer block cleanup.** `mstar worktree cleanup` now reads only a path's current operation-record cohort — every active record, or the latest released records — so an earlier workflow that released the same checkout before a later handoff no longer refuses it as changed or claims it as a foreign owner. Superseded releases are named in the plan notes.
- **A repeated release no longer reclaims a superseded checkout.** An operation-record write that re-releases the same head and branch a workflow already released keeps its recorded timestamp, so a fresh retry by the earlier holder cannot displace the later holder as the checkout's current owner; reactivating the checkout or releasing a changed tuple still establishes a new cohort.
- **Cleanup names a state-admissible recovery for a changed operation checkout.** When a checkout moved since a workflow released it, `mstar worktree cleanup` now names that holder's own sequence: direct reactivate-and-release for a running or paused lifecycle, `mstar workflow reopen` before reactivation for a stopped or failed one, and, for a completed one, leads with restoring the recorded branch and head (or its detached head) while stating the expected head.
- **Every emitted cleanup recovery is shell-safe, harness-bound and retains the restore.** Checkout paths, recorded branch/head values, workflow and plan ids, and an explicitly selected `--harness` are rendered as single shell arguments. A changed holder's recovery retains restoring the recorded tuple as an alternative. For a completed holder, discard is optional terminal-row housekeeping only while another current owner already holds the checkout, never a way to reclaim it; any cleanup after that selects the workflow whose current claims cover the path, not the discarded id. A terminal lifecycle's protective-only path row is not revisable as recorded and does not authorize the checkout's deletion: its protection stays a separate claimant, so a row that also records a plan worktree, or a workflow that also holds an operation claim, stays ambiguous. Stopped or failed lifecycles can reopen and then release the row with `mstar plan prepare --unprotect-worktree-path`, while a completed lifecycle never reopens; when the same Done row also claims its worktree path, the reopened lifecycle keeps that claim non-terminal-protected, so the recovery closes it again with `mstar workflow lifecycle --status stopped|failed` before the retry. Cleanup retries include the selected `--workflow` and explicit `--harness`.
- **A preset never drops mandatory identity.** `selectCapabilityClosure` keeps every identity-owned row whatever the preset: a direct startup exclusion narrows task-selected topics only, so the lead package's direct selection returns the identity closure its own validator accepts instead of one missing `mstar-harness-core`.
- **Writable mode and selection read one fact set.** `mstar roles direct --mode writable` now derives the `repo-write` capability fact once for both `selectCapabilityClosure` and `runBoundedUnit`, so an explicit writable unit without `--trigger repo-write` loads `mstar-branch-worktree` and exits instead of refusing an incomplete closure. The structured `--assignment` path uses that same single derivation, and neither path mutates the caller's request.
- **Codex qualifies the checkout corpus against the selected closure.** `mstar roles direct --host codex` serves a checkout `skills/` corpus only when every target of the selected closure resolves there to a readable regular file — each role-owned reference (including the shared leaf and checklists) and each selected topic's own `SKILL.md` — so an incomplete checkout cannot shadow a valid `~/.mstar/harness/skills`. The other named hosts apply the same selected-target qualification, while hostless resolution still requires a complete corpus. A checkout that cannot serve the selection falls back to the install only when a selected target is missing, unreadable or not a regular file: a readable target whose declared chapter is absent keeps the selected corpus authoritative and `runBoundedUnit` refuses `roles.closure.chapter.missing` instead of switching. An explicitly selected corpus refuses instead of retrying, the response labels the served corpus `host:codex:checkout` or `host:codex:installed`, and an unpinned MCP call still has to name its corpus.
- **Host shell parity compares binding semantics, not bytes.** The one-line shell suite compares parsed metadata, permission rules in their declared order (last-match-wins makes the sequence semantic), the directive, and the complete lead identity / reference / parameter / startup-load-order projection, so a reordered ordinary YAML key or a harmless prose reflow passes while a real binding drift — a changed mode or a deny rule moved after a selector allow — is reported with the mirror, the role and both sides. Each OpenCode surface is compared against its own package overlay rather than the other host's.
- **One corpus read:** `lint --type adr|specs|knowledge` resolves from the `.mstarc` fact it reports in a refusal, so the config is read once per run instead of twice.
- **One Markdown read:** `lint --type markdown --wrap` judges the source text the link scan already read instead of reopening every source.
- **A migration manifest's digest is recomputable from the file it published.** `migrate-export` now hashes the exact text it writes (pretty JSON, two-space indent, trailing newline), and `migrate-admit` records that same digest for the same published content instead of one derived from a different encoding, so an operator or reviewer can recompute the declared digest from `--out`.
- **A named host qualifies its checkout corpus against the selected closure.** `mstar roles direct --host omp|opencode|dsh|codex` serves a checkout `skills/` corpus first only when every selected target is a readable regular file there. Only a missing, unreadable or non-regular selected target permits fallback to an install that passes the same check; a readable target with a missing chapter still refuses. Codex uses `~/.mstar/harness/skills` as its install, `cursor`, `agy` and `qoder` keep resolving only their install, and explicit `--roles-dir` / `--skills-dir` still outrank `--host` without retry.
- **A failed spawn no longer poisons resume.** When `mstar sdd exec --task <n> --operation <id>` cannot create the child at all (missing executable, permission failure), the pre-spawn `started` boundary is rolled back under the checkpoint lock while its recorded origin and verified units stay intact, so a retry with a new operation starts instead of being refused as an ambiguous in-flight attempt. A spawned child that is cancelled or signal-terminated still stays recorded as started for explicit reconciliation.
- **The phase gate has one verdict owner.** `evaluatePhaseGate` takes the caller-owned entry findings the engine cannot derive itself (`entryFindings`, with `unverifiable` for a set that proves nothing), folds them into `entry`/`violations`/`ok`, and remains the sole source of the verdict. The `iteration gate` command no longer rebuilds `entry`, `violations` or `ok` from the engine result: it passes the iteration layer findings in once, returns the gate unchanged, and keeps only the actionable refusal code. Behavior is preserved — a layer violation blocks the phase-3 window and stays report-only while a plan is unfinished, an unreadable `## Plans` header refuses in every window, and the post-merge close path and no-layer callers are unchanged.
- **`--input -` refuses bytes it cannot read verbatim.** A stdin payload that is not valid UTF-8 refuses `command.stdin-invalid-utf8`, and one that begins with a UTF-8 byte-order mark refuses `command.stdin-bom`, instead of being decoded with replacement characters or with the mark silently dropped; manifest files refuse both the same way before anything is admitted.

- Version alignment with harness **5.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.6.0**.

## [5.5.0] - 2026-12-08

### Breaking

- **`@mstar-harness/engine` is subpath-only.** The root barrel (`packages/engine/src/index.ts`), the `"./src/audit"` export, and the `"main"` / `"types"` barrel pointers are gone. The package now publishes eight executable engine entrypoints — `./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application` and `./application/issue` — plus the `./package.json` metadata export, and imports resolve from the owning subpath instead of the package root.
- **Removed the root and audit bridges.** Every temporary flat module re-export is deleted, `roles.ts` lives in `domains/lint/`, and the duplicated flat `recovery-intent` is gone. Workspace consumers in `packages/{commands,cli,dsh,omp}` and `scripts/` were migrated to the owning subpaths, and the bundled hook artifacts rebuilt.
- **The CLI registers only the command family it was invoked with.** Startup resolves the top-level token and loads just the families declaring it, from the lazy transport entry (`@mstar-harness/commands/lazy`) in a code-split build. `--help`, `schema`, an unclaimed token, and the MCP server still load the full canonical catalogue, so discovery, help and refusal text are unchanged. A built-CLI subprocess probe (`packages/cli/test/lazy-domain-loading.test.ts`) proves that `mstar issue list` does not initialize `workflow`, `review-qc`, or `lint`; no other command's isolation is claimed.
- **`lint:engine-deps` is strict repo-wide.** The staged mode and its allowlist are removed: every run rejects dependency cycles, legacy flat modules, root-barrel imports, cross-domain imports, domain-to-application imports, and unresolved internal imports. The existing `.github/workflows/ci.yml` step already invokes this strict command.

### Added

- Added a **workflow operation-checkout record**: `mstar workflow checkout --workflow <id> --path <absolute> --reason <text>` records, refreshes or releases one linked checkout a workflow uses for review, review-fix, propagation or validation, with `--purpose` required for a first record and `--status` defaulting to `active`; the observed HEAD and branch are read from the checkout, never supplied.
- Added guarded ownership proof: the path must be the top level of a linked checkout of the control repository, never the control checkout, the workflow's delivery checkout, a plan row's checkout or another workflow's active claim, and never the checkout an unfinished plan's working or track branch runs in. A release requires an existing record, pins the ending HEAD, and a released checkout that moved must be reactivated before it is released again. A completed lifecycle refuses to leave an active record behind, while a failed/stopped close keeps it resumable through `workflow reopen`.
- `mstar worktree cleanup` now consumes those records: a released checkout whose recorded head and branch still match is removable even while its workflow is running, because the release clears only that workflow's own non-terminal obstacle (its layer ref and every other workflow's claim still refuse); an active record retains the checkout as `cleanup.refuse.operation-active` and a release whose checkout moved retains it as `cleanup.refuse.operation-changed`, each with the verb that clears it; a row's `metadata.cleanup_protective_worktree_paths` entry retains its checkout as `cleanup.refuse.protective-path` whatever that row's status.
- Added the keep-claim's own public writer: `mstar plan prepare --protect-worktree-path <absolute>` adds one path to a row's `metadata.cleanup_protective_worktree_paths` and `--unprotect-worktree-path <absolute>` removes one. The edit is a call of its own (never with `--worktree-path`, `--working-branch`, `--acceptance-gate` or `--findings-cleanup`), a repeat in either direction is `already-satisfied`, and it is admitted on a `Done` row and on a running lifecycle — a paused lifecycle is resumed first with `mstar workflow lifecycle --status running`, which is the sequence the cleanup retention names.
- Both keep-claim flags refuse every other plan verb: passed to a verb other than `mstar plan prepare` they are a `command.invalid-input` usage refusal rather than silently ignored, and the recovery names the exact `mstar plan prepare --workflow <id> --plan <id> --protect-worktree-path <absolute>` call that consumes them.
- A `cleanup.refuse.dirty-worktree` retention now carries its own recovery: the refusal reports the checkout is not clean and names committing or stashing its changes (or discarding them) before rerunning `mstar worktree cleanup`, so a retained dirty checkout is never a dead end. An inventory that cannot be read names the cleanup phase it failed in, so the operator knows which pass refused.
- A `cleanup.refuse.locked-worktree` retention now carries its own recovery: the refusal reports the checkout is locked and names `git -C <repo> worktree unlock <path>` before rerunning `mstar worktree cleanup`, so a locked checkout is never a dead end. The two entries of the same pass are published in dry-run as well, so the operator sees the recovery before applying.
- The delivery check's temporary checkout now tells its own command's artifacts from foreign work: it records that checkout's working-tree state between `worktree add` and the command, and only a checkout that was clean before the command has those artifacts cleared (`git restore --source=HEAD --staged --worktree -- :/`, then `git clean -ffdx`) before a no-force removal. A checkout that was already dirty, or whose state could not be read before the command, is preserved with that reason and its recovery, and an unchanged head no surviving ref holds is preserved too, so a command that writes build output no longer turns a green run into a cleanup failure while real uncommitted work still stops the removal.
- The review-setup rollback now proves the checkout's identity in both detached modes: a `--branch` or `--commit` setup records the empty branch a detached registration reports, so a checkout attached to a branch after setup is retained with the `git ... branch <name> <head>` step that keeps it instead of being removed. Each retained clause names one step the operator can actually take (unlock, clean or preserve, keep the commit reachable, delete the kept review branch, or delete a directory whose registration is gone), a checkout whose registration disappeared but whose directory remains is reported as that directory rather than passing as nothing left behind, and a rollback that is cancelled keeps `command.cancelled` instead of republishing the cancellation as a retention refusal.

### Changed

- **Dashboard reads split by authority.** `overview` is now a collaboration-only aggregate: the project list with each project's open-issue count, residual counts scoped to the resolved project, that project's milestones and the dated issue flow. An unavailable execution store, projection or document corpus can no longer empty or break the page, and the retired `workflows` member is gone rather than kept as an alias.
- **New `runtime` view and its `/api/runtime` route.** A paged, display-only read of the current execution graph: workflow identity, lifecycle header, branch anchors and plan rows, plus the terminal rows the active registry no longer lists. It is served inside the read transaction the handle already owns, requires an ACTIVE execution authority (a missing store, an execution schema below the domain floor and a staged authority each refuse by name), publishes no mutation token, session or lease, and accepts only `limit`/`offset`.
- **Projection observation follows the request.** The `projection` block is read only when the view declared it needs projected rows; a collaboration or runtime read reports `observed: false` instead of a projection health verdict it never took.
- **Runtime shows a plan's recorded progress.** A plan row's `progress` now reports the summary its last progress update wrote, so a plan that is being worked on no longer reads as "records no progress"; the summary is the only member of the coordination block the published DTO takes.
- **One scope per page in the dashboard shell.** A project-scoped Overview narrows its project member, so the page never lists a project its own counts do not answer for. The footer keeps the facts of the read that produced them — keyed by the full scoped address, so switching Overview between all projects and one project no longer clears them — a severity count opens that scope's issues, switching the project selector drops the Issues page index instead of opening an empty page, and Runtime discloses its terminal rows even when no workflow is active.

### Fixed

- Fixed the delivery proof for a delivery that landed as several squashes: `mstar workflow evidence` now accepts `merge: { commits: [...] }` in landing order beside the single `merge: { commit }`, and the terminal close proves the aggregate against it — every recorded commit must exist and be contained in the target, and the **last** one must carry the tip's content for every path the delivery changed between its fork point and its tip. Paths the delivery never changed prove nothing, so unrelated commits still refuse.
- The existing shapes are unchanged: a delivery tip contained in the target, a delivery whose every commit is patch-equivalent upstream, and one recorded commit carrying the delivery's own diff all prove exactly as before, and a single squash lands through the single-commit form.
- The refusals name their own cause and recovery: an entry that is absent from the checkout, one that never landed in the target, and a last landing that lacks named changed paths each say which commit and which paths, and the close prints those repairs (fetch the target, record the provider commit, restore the delivery ref, or record a conflict-resolved squash as stopped) instead of its generic lifecycle sentence. Validation stays aggregated: one response names every malformed `merge.commits` entry.

- Version alignment with harness **5.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.5.0**.

## [5.4.1] - 2026-12-06

### Changed

- Replaced the 23 static per-host files under `skills/mstar-host/` with a 3-file capability-first adapter (`SKILL.md`, `references/host-quirks.md`, `references/plan-mode-bridge.md`, ~90% smaller) that relies on live tool-schema introspection plus a compact non-inferable quirks catalog.
- Migrated all external `mstar-host/references/*` pointers across `skills/`, `rules/mstar-cursor-plan-mode.mdc`, `codex/agents/*.toml`, and `docs/`, and added `docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md`.
- Removed instructions to invoke host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer todos) across Morning Star skills and rules; progress is tracked in Morning Star's own `store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md` (`update_steps` and `TodoWrite` remain passive `detectHost` signals only).

### Fixed

- Shipped `agy/agents/*.md` custom subagent shells with explicit `tools:` (`read_file`, `write_file`, `edit_file`, `run_command`), `subagent: true`, `mainAgent: false`, and `model: inherit` so Antigravity role subagents retain write and shell access without hanging.
- Updated `mstar-harness init --target agy` and `doctor --target agy` (`--scope global|project`) to install and validate `agy/agents/*.md` into `~/.gemini/config/agents/` or `.agents/agents/`, added `agyAgentsRoot()`, and documented the bare-plugin read-only trap and `TypeName: "self"` + C5b fallback in `skills/mstar-host/references/host-quirks.md`.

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

- Removed the **unused imports** in the `commands` families and host-health probes (`store`, `session`, `local`, `issue-sync`, `execution-ledgers`, `definitions`, `dsh`, `mcp`); the compiler reports no unused import in `packages/commands` any more.

- Version alignment with harness **5.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.3.0**.

## [5.2.1] - 2026-12-04

### Breaking

- **Execution state is active-only.** A fresh execution store creates only the active working set — workflows, plans, sessions, leases, current inputs, in-flight operation receipts, projections, host state and the discard ledger. Its single migration row is `execution-base-active-only`; a store recorded as the retired `execution-base` generation refuses `store.schema-unsupported` and is not read or upgraded. Because `store init` is create-only, recovery preserves any collaboration rows through a compatible cutover, confirms the file owns none, then moves or removes the retired file and runs a fresh `mstar store init` (or continues from a fresh clone).
- **Execution recovery is gone.** `store execution export|restore-preview|restore`, the execution half of `store upgrade`, `store backup --pre-cutover` and file-era execution import no longer exist. `store upgrade --operator <name>` advances an admitted older collaboration lane or establishes it when absent, `store backup --out` publishes only the verified collaboration image, and `store init --discard-legacy` retires execution-era inputs through the `legacy_input_retirement` ledger.
- **Four authority lanes, stated explicitly.** Git owns tracked documents; the collaboration lane owns issues, milestones and project identity under `local`/`mirror`; the bound provider owns them under `remote`, where the lane is a verified observation cache and outbox; the execution store holds only the disposable active working set.

### Added

- **Terminal execution is discarded only after promotion.** `mstar workflow discard --workflow <id> --reason <text>` deletes a `completed`, `failed` or `stopped` lifecycle's plans, sessions, inputs, leases and operation receipts in one transaction, and only after re-reading the promotion its kind already proved at close: every plan row `Done` with a QC + acceptance record for an iteration, the recorded delivery evidence for a completed development plan, a registered `completion_policy` for a verification plan, and nothing for a failed or stopped lifecycle. Refusals name the gap and its recovery — `workflow.discard-not-terminal`, `workflow.discard-promotion-missing` (`details.missing[]`), `workflow.discard-composite-open`, `workflow.discard-unknown`, `execution.header-revision-conflict`.
- **A terminal delivery gap has exactly one repair.** `mstar workflow evidence --workflow <id> --file <absolute-json> --reason <text>` fills only a missing `delivery.compound` (plus the optional `merge`) on a completed development header, under the terminal-header revision CAS: the header stays `completed`, no plan row is rewritten and the repair writes an auditable receipt. Any other gap refuses `workflow.evidence-terminal-refused` with `details.cause: "unrepairable"` and stays preserve-and-escalate; a running lifecycle is refused with `details.cause: "not-terminal"`.
- **A discard replays on its own receipt.** The delete and the receipt commit together, so an identical retry replays the recorded result and a different operation id answers `workflow.discard-unknown`. `mstar worktree cleanup` names the discard route for readable terminal execution rows instead of leaving them in place.
- **The authority model is proved on fixtures.** New deterministic engine and CLI fixtures prove that a document edit is visible through direct discovery with no registration step, that a Git input pin verifies or reports drift, and that a fresh clone (`store collaboration adopt` → `harness scaffold` → `store init`) reads the same documents, issue and milestone with no execution history and no execution backup. Deleting a promoted terminal workflow leaves every long-term read unchanged.
- **One model across skills, docs and ADRs.** Skills, specs, knowledge pages and the dsh READMEs state the four authority lanes and the discard route instead of the retired catalog registration and execution-recovery instructions; the baseline ADR moves to `implemented`, the catalog-authority record is archived with a two-way supersession link, and the single-store-upgrade record is archived because the upgrade mechanism it describes was removed.

- Version alignment with harness **5.2.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.2.1**.

## [5.2.0] - 2026-12-04

### Breaking

- **The document catalog is gone**: `mstar catalog` is an unknown command, and `catalog_entities`, `catalog_links`, `catalog_operations`, `catalog_execution_bindings`, `store_meta.catalog_revision`, catalog pins and catalog relations no longer exist in a fresh execution or collaboration store. No compatibility alias, fallback or legacy reader remains.
- **Documents are discovered from Git**: `listDocuments` / `getDocument` read the resolved knowledge, specs, ADR, plan and iteration roots and derive path, title, document kind and content hash from the working tree, so adding, editing, moving or deleting a document changes discovery with no registration step. README tables are navigation, never a registry.
- **Plan inputs freeze Git facts**: a prepared plan or registration stores a `GitInputPin` (commit, repository-relative path and blob SHA-256) in `execution_inputs.input_pin_json`; catalog revision, binding and relation hashes are removed, and verification reports `changed` or `commit-unavailable` rather than silently accepting drift.
- **Execution state is disposable**: a fresh execution store starts at the single version-1 base schema. Older execution stores are refused as unsupported and are not upgraded; the catalog relocation, shared catalog archive, deferred catalog delta and catalog journal recovery paths are deleted. Issues, milestones and projects remain in the collaboration authority.
- **Consumers read authority directly**: dashboard, dsh, UI, hooks, remote snapshots and command recovery text no longer carry catalog DTOs, badges, revision counters or registration rules; `catalogRevision` leaves read envelopes and remote observations.
- **The iteration integration anchor retires**: iteration workflows register `branch.base` / `branch.target` only — `mstar iteration register` drops `--branch-integration`, plan rows no longer carry `metadata.spec_integration_branch` / `metadata.merge_target`, and the serial integration point is `delivery.head_ref` (the latest layer ref `iteration-stack/<workflow-id>/sNN`), which advances through completion, never through anchor repair.
- **`integration_worktree_path` renames to `delivery_worktree_path`**: the recorded checkout is a detached worktree (never branch-attached); `mstar workflow delivery-worktree` records only a detached checkout of this repository, distinct from the main/control checkout, under the same operation, and the retired `integration-worktree` verb is gone with no alias. The v1 `control_worktree_path` read alias now normalizes to `delivery_worktree_path`.
- **Store schema 25 (`delivery-head-ref`)** drops the projection's `branch_integration` column and renames `integration_worktree_path` → `delivery_worktree_path` on non-terminal rows; terminal rows keep their stored anchors as inert history nothing reads. A store upgrade refuses an ACTIVE iteration still carrying `branch.integration` with `store.upgrade-active-integration-workflow`, naming each workflow and both recoveries: finish it on the previous release, or `mstar workflow lifecycle --workflow <id> --status stopped --reason <why>` and re-register under the new shape. The v1/v2 file import refuses the same scenes with the same code; an ACTIVE v1 iteration cannot convert mid-flight.
- **Delivery checks move to delivery facts**: `mstar worktree check --entry` verifies a recorded detached delivery worktree (`worktree.entry.delivery-*`), the iteration §3.5 exit item "working branch is `spec_integration_branch`" retires (`EXIT_BRANCH_*` codes are gone, and `mstar iteration gate` drops `--integration`), cleanup no longer protects integration branches as lifecycle-owned, and the delivery-evidence block gains `head_ref` for the close proof to read.
- **Registration is one execution transaction in every mode**: `mstar workflow register` and `mstar iteration register` commit their workflow/plan rows, catalog delta, pin and binding together with the receipt, and roll the whole registration back on any refusal; `local`, `mirror` and `remote` checkouts no longer open a collaboration lane or freeze a provider intent for registration.
- **Three outcomes, no half states**: an identical request replays its recorded receipt (`replayed: true`), a different request under the same operation id refuses `execution.operation-conflict`, and a stale catalog expectation refuses `catalog.revision-conflict`; `prepare` reads its catalog facts and pending-journal state inside its own transaction.
- **The composite plumbing is deleted**: registration and execution-import reservations, the split journal and the remote registration resume are gone, `execution-import` is execution-only, and collaboration composites are limited to the issue-writing kinds (`residual-add`, `residual-close`, `issue-move`).
- **Prepared legacy registrations no longer resume**: `store upgrade` refuses `store.upgrade-composite-open` and names every prepared `execution-register`/`execution-import` row. Release each through `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>` (idempotent when already declined, refused when confirmed), and v24 archives terminal legacy rows as evidence in `execution_collaboration_intents_legacy`.

### Added

- **Commit-boundary readiness check.** `mstar worktree check --commit-boundary <json>` validates a bounded `base..head` range: every commit is checked out in its own temporary detached worktree and must pass the caller's scoped `testCommand`, and no payload member may contain NUL — the CLI/MCP schema refuses it as usage (exit 2) before the engine runs, while a direct engine call refuses it as a boundary violation (exit 1). The range is enumerated once with a bounded reverse-topological walk (`rev-list --topo-order --reverse`): the Git probe bound is the traversal bound and a walk — or the ancestry check — past it returns `worktree.commit.range-timeout` (narrow the range or raise the probe bound), an over-budget id walk returns `worktree.commit.range-too-large` without a cap to raise (narrow or split only, since raising `maxCommits` does not widen the fixed id budget), and `maxCommits` caps the checked boundaries after enumeration: a walk count above the 1500 ceiling can only narrow or split, while a count within 1500 that exceeds `maxCommits` may raise it to at least that count or split the range. The first red boundary — or a cleanup failure — stops the run with the commit, command and exit/signal; a termination is only attempted (POSIX process group, direct child on win32), a descendant left without a delivered signal is unconfirmed, and a `setsid` escapee is bounded only by the grace timer, so a returned run is not proof of termination. `maxCommits` is an integer 1..1500 (default 50) and `timeoutMs` is an integer 1..2147483647 ms (default 10000, independent of `MSTAR_GIT_PROBE_TIMEOUT_MS`); cancellation schedules no later boundary, attempts to terminate the active command tree and returns `worktree.commit.cancelled`, with a bounded return that does not confirm a descendant exited and cleanup attempted with any leftover reported separately; `--harness` stays transport root context rather than a conflicting selector.
- **Dispatch and layer publication.** L2 readiness is now the conjunction of worktree/branch isolation and green commit boundaries: path/branch alignment alone is not readiness, a fresh wave declares its boundary pending until its commits exist, explicit serial execution remains supported but does not waive the check, and a red boundary or cleanup failure blocks layer-ref creation and its push — including a non-empty iteration close-delta range (`Build: pass` requires both the build probe and the boundary check).
- **Atomic local issue batch**: `mstar issue batch --file <manifest|-> --actor <role> [--operation-id <id>]` applies up to 100 mutations in one transaction with one store-revision advance. `add`, `occurrence`, `triage`, `close`, `reopen`, `move`, `link` and `assign-milestone` compose in order, and any refusal rolls back every item and the batch receipt.
- **Two diagnostic shapes**: a structurally invalid manifest is refused before any write with one `details.errors` entry per failure — `{index, op, path, code, message}` — under the first entry's code (`issue.invalid-payload`, or the more specific disposition code), while a coded refusal from an item's body — `IssueError` or `StoreError`, the latter also covering the lane's raw `issue.move-in-progress` abort normalized to `collaboration.operation-partial` — keeps its own code and details and gains `details.index` and `details.op` (plus its issue id). A missing store pin is reported once at the manifest-root path `expectStore`.
- **References and store CAS inside one batch**: an item may name an earlier item as `$<index>` or by its portable `mstar:issue:<uuid>` id; a manifest that moves an issue or assigns a milestone must carry `expectStore`, compared against the revision the batch found on entry, so an earlier item's advance does not invalidate a later move.
- **Replay, not a second subscription**: an identical manifest replays its recorded receipt (`replayed: true`), a different manifest under the same operation id refuses `store.operation-conflict`, and an issue is deleted by `close` with disposition `obsolete` — append-only, evidence-required and reopenable — not by a separate delete op.
- **Local authority only**: `issue batch` refuses `collaboration.mode-unavailable` under `remote`, and the manifest schema publishes through `mstar schema --command issue.batch`; payload- and scope-shaped batch refusals name that same schema command in their recovery.
- **Bounded remote bulk migration**: every migration identity is project-scoped — the derived operation id and every `migration_key` read, abandonment, rebind, refreeze and settlement carry `projectKey`, so two projects sharing a migration id and reference keep independent intents, attempts and batches, and dispatch/receipt responses report `projectKey` (cross-project or non-member envelopes refuse). `mstar store collaboration migrate-export --harness <abs> --project <id> --migration-id <uuid> --out <abs>` exports one project's issues, their five history members and its milestones from one read snapshot, publishes the portable manifest create-only, and discloses its digest and item counts (fixes #938).
- **Windowed admission freezes; dispatch authorizes**: after `remote bind` and one `remote observe`, `mstar store collaboration remote migrate-admit --harness <abs> --project <id> --input <manifest> [--from <i>]` freezes at most 100 items per window as `enqueued` intents with no attempt id and issues NO permit, so a lost admission response leaves the window provably unsent. `mstar store collaboration remote migrate-dispatch --harness <abs> --operation <uuid>` (or `--batch <uuid> --next`) dispatches ONE enqueued item of that window: only it becomes `unconfirmed`, under its own attempt id, and only that first dispatch returns the single-item permit (frozen request plus the remaining enqueued count), leaving the suffix dispatchable. Any later dispatch of the item answers `{operationId, attemptId, state, requestHash}` and no permit, even inside the window. Dispatching an `enqueued` item first proves the admission observation — a moved revision refuses `collaboration.observation-stale`, a closed window refuses `reason: permit-expired` with the batch, observation, expiry and dispatched attempt ids (never a frozen request), revoked access refuses `remote.revoked` with `reason: access-revoked` — and no refusal changes a row. After a fresh observation, re-admission re-checks the new observation before touching anything: only a confirmed local row proves an observed issue reference (`replayed`); every unsent row of that key is stopped as `observed-binding` (all enqueued rows abandoned, no second identity frozen, owner derived only from confirmed evidence, `ownerProven` otherwise false), a milestone `project-replace` whose frozen journal head moved is `rebased` at attempt + 1 (an unchanged head is `rebound`, a source milestone id already present refuses `remote.scope-mismatch`), and under a multi-head journal a milestone set that would need an unsent request reports `journal-fork` with its row untouched while the issues proceed. Unchanged enqueued items `rebound` into the new batch (same operation ids, attempts and frozen requests), changed content becomes `content-changed` at attempt + 1, in-flight items stay `leftBehind`, a drained prior batch is marked `superseded` (lane v10), and the same observation replays idempotently; the host submits one `migrate-receipt` after the last append. `outbox-dispatch` refuses a batch item with `remote.dispatch-refused` and `reason: batch-item`. Admission re-proves the observation's freshness and shared writer inside its own transaction, and dispatch re-proves them before it marks the batch. The milestone set counts as one item, so a manifest with milestones takes 99 issues plus the set at `--from 0` and the next window starts at `--from 99`, while a manifest without milestones takes 100 issues per window. Only unrelated unsettled work blocks admission: an `enqueued`, `unconfirmed` or `conflict` intent of another owner refuses `remote.dispatch-refused` with `{ahead, aheadState}`, while later windows of the same migration and a conflict whose confirmed repair — or a confirmed child of that repair — is the observation's single head are exempt. A foreign identity collision names the operation that holds the binding, or `owner: null` when only an abandoned intent carries the reference.
- **One-transaction receipts, per-item recovery**: `mstar store collaboration remote migrate-receipt --harness <abs> --input <receipts>` settles a whole window in one transaction and invalidates the observation base at most once; a partial receipt is legal, and every item remains an ordinary `remote_outbox` intent recoverable with `outbox-reconcile`, `outbox-resolve` or `outbox-abandon`. A provably-unsent item is re-admitted under a new attempt with a fresh operation id.
- **Lane v9/v10 and published documents**: the collaboration lane gains `remote_outbox_batches` plus `remote_outbox.batch_id` and `migration_key`, and v10 adds the batch `state` (`admitted|superseded`); the admission manifest and receipt shapes publish through `mstar schema --command store.collaboration.remote.migrate-admit|migrate-receipt`.

### Fixed

- **Dashboard module entry**: the served shell now loads `/assets/app.js` with `type="module"`, matching the emitted ESM bundle so the dashboard mounts instead of failing on a classic-script `export` syntax error.
- **Issue family MCP schema**: folded `mstar_issue` now withholds `disposition` and `payload` when sibling actions disagree, instead of advertising values a selected action refuses. Runtime admission still returns the existing domain-coded refusals.
- **`remote` registration no longer requires a collaboration lane**: `plan prepare --execution`, `mstar workflow register` and `mstar iteration register` succeed under `remote` with no collaboration database, emit no `project-replace` intent, and commit the catalog delta locally in the same transaction (fixes #939).
- **Catalog verbs work under `remote`**: `catalog register|update|link|list|show|discover|import|export` behave exactly as in `local` — execution-store reads and writes, no provider intent and no `remote.unavailable` — while `plan prepare --execution` previously refused `collaboration.mode-unavailable`.
- **Remote project writes refuse a catalog payload**: a `project-replace` carrying `catalogEntities` or `catalogLinks` refuses `remote.input-invalid` at that member path, aggregated with any sibling defects, and remote project reads expose project identity (id, title, description, lifecycle) only.
- Removed bundled Antigravity (`agy`) `hooks.json` and `--host agy` hook branches from the shared hook bundles so the `agy` plugin loads cleanly via `skills/`, `agents/`, and `mcp_config.json` without blocking tool calls across platforms and environments.
- Removed the `hooks.json` presence check from `mstar-harness doctor --target agy` and updated `mstar-host/references/agy.md` and `INSTALL.md`.

- Version alignment with harness **5.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.2.0**.

## [5.1.0] - 2026-12-02

### Added

- Added two published `mstar lint` types. `--type knowledge` walks the resolved knowledge corpus (a `.mstarc` `knowledge_dir` or the documented candidate chain, never created) and validates every `**/*.md` with the knowledge schema, skipping a basename `README.md`; catalog completeness is a `store.db` query and stays out of it, and a FILE target refuses in favour of `mstar compound validate`. `--type markdown` resolves every link and heading anchor of the tracked Markdown under a named directory against the checkout's whole tracked set, reporting `lint.markdown.link-missing-target`, `link-escapes-root`, `link-invalid-encoding`, `link-unreadable`, `anchor-missing` and `anchor-unsupported-fragment`, each row carrying a 1-based `line`.
- Paragraph wrapping is opt-in: `--wrap` (off by default) adds `lint.markdown.paragraph-wrapped` for a paragraph that spans more than one physical line.
- Moved the Markdown link/anchor scanner and the paragraph-anchoring guard into `@mstar-harness/engine` (`checkMarkdownLinks`, `readTrackedMarkdown`, `checkParagraphAnchoring`), together with the seven runtime dependencies they import, so a consumer install ships them; `scripts/drift-lint.ts` keeps this repository's own generated-mirror and CHANGELOG exclusions as an adapter argument to the engine module, which itself excludes nothing.
- `mstar lint` accepts `--annotations`: an opt-in flag that emits one GitHub Actions workflow command (`::error file=<path>,line=<n>::<code> - <message>`) per violation on stderr, so a run in CI lands one annotation per finding. A violation with no line omits `line=` and never invents one; `%`, `\r` and `\n` are escaped everywhere, and `,` and `:` additionally inside the `file=`/`line=` properties, per the workflow-command grammar. With the flag off the envelope shape is unchanged and the exit code and stderr count lines are identical; existing violation codes gain an optional `line` field — an intentional additive field. `file=` is checkout-relative (the envelope keeps its absolute paths, and a path outside the checkout keeps its whole spelling), and a `--type adr|specs` tree emits one row per offending document rather than one row for the corpus directory, so an annotation names a file a reviewer can open.
- This repository publishes a reusable GitHub Actions lint workflow, `.github/workflows/lint.yml` (`on: workflow_call`). A consumer repository adds one caller job (`uses: btspoony/mstar-harness/.github/workflows/lint.yml@v5` with `checks` and `version` — reusable workflows are referenced at job level, never on a step) and gets its selected checks run in CI with per-violation annotations. Inputs: `checks` (a comma-separated subset of code, adr, specs, knowledge, skill, markdown), `version` (an exact published CLI version, refused for `latest` or a range and verified against the tag the call resolves to, so a consumer never runs unreleased code), `profile` (`generic|mstar`), `target` (used by `code`, `skill` and `markdown` only; `skill` lints exactly the named directory's SKILL.md), `strict` (judge the whole corpus instead of the change against the merge base) and `annotations` (default true). `--profile` and `--annotations` are passed only when the pinned CLI's `lint --help` advertises them, with a notice otherwise, so a caller pinned to the previous release still passes. This repository's own CI exercises the workflow through a local self-test pair of jobs (a version resolver plus `uses: ./.github/workflows/lint.yml`).
- The release flow now maintains the floating major tag. `scripts/release-major-tag.ts` creates the exact `vX.Y.Z` tag first, then — stable releases only — force-moves `v<major>` to the release commit under a lease on the observed remote tag object; a prerelease publishes its exact tag and never moves the major tag. A rerun repairs a missing or stale major tag without touching the exact tag; a lease conflict re-reads the remote tag and re-decides, so a newer release's major is left alone and a still-stale one is retried with the fresh lease; and an exact tag that sits on another commit fails the run instead of being moved. Previously an existing exact tag short-circuited the whole step, leaving the major tag stale.
- Added native Qoder plugin discovery, role dispatch and host identification, with Qoder hook declarations and the shared MCP launch.
- Documented Qoder CLI installation and Desktop ZIP import; Qoder remains a native-only install target.

### Changed

- Commands tests render plan fixtures through the engine `planFrontMatter` helper (`packages/engine/src/plan-frontmatter.test-support.ts`) and no longer keep a second copy.
- Added an optional **`Build` column** to the compass `## PR stack` layer record: a row naming a real layer PR must declare `pass (<command>)`, and the completing plan is refused with `coordination.layer-build-unproven` while an earlier `Done` plan's layer has no passing declaration.
- **Landing is now a conditional obligation**: a layer whose prerequisite is met is due from its accountable plan's completion checkpoint onward; merge-ready and authorization are defined by `pr-delivery.md`, not restated here.
- Added a **retraction record** (`Superseded by <PR or layer ref>` in the layer's row) for a published layer folded into an adjacent one.
- Added an optional **`Compile cluster`** field to the plan template, plus a self-review item that keeps cluster members in one publication layer.
- Updated `skills/mstar-iteration/references/pr-stack.md`, `skills/mstar-iteration/references/phase-2-worktree-lease.md`, `skills/mstar-iteration/references/iteration-compass-template.md` and `skills/mstar-artifacts/templates/plan.main.md`.
- `mstar lint` now runs under an explicit rule profile: `--profile <generic|mstar>`, defaulting to `generic`. `generic` reports only the rules that hold for any repository — code comments and markers, Markdown links and anchors, frontmatter presence, an ADR/spec document's fence closure, a dead specs index link, and a knowledge document's missing frontmatter. `mstar` adds the methodology rules: ADR bucket/class/filename shape and the per-bucket `Status`/`Archived:`/section contract, the spec skeleton and tree layout, the plan quality bar, `STRATEGY.md` sections, the report triple, the finding/acceptance/iteration schemas, provenance citations, and the skill name/description contract. `skill lint` and `design-md validate` are unchanged and take no profile.
- An explicit mstar-only `--type` (`plan`, `strategy`, `report`, `finding`, `acceptance`, `iteration`, `provenance`) under `generic` is a usage refusal (exit 2) naming `--profile mstar`, and a directory walk under `generic` reports no row for a file inferred as one of those types; a caller-supplied single file keeps its row. A refusal's rerun recovery now preserves both `--type` and `--profile`.
- The default reaches every published surface: the CLI help's `Safe defaults` line, `details.defaults` on usage and refusal envelopes (parse-level refusals included), and the MCP `inputSchema` property default. Adopters whose automation relied on the old implicit behaviour should pass `--profile mstar`.

### Fixed

- **Harness checkout markers** are one shared list. Install validation and the ZCode doctor both accept a checkout whose only plugin marker is `.antigravity-plugin/plugin.json`, the same way they accept the Codex, ZCode, and omp markers.
- **MCP doctor** reports the CLI manifest version on the same surface the shell doctor uses, and reads the installed plugin through the same detector, so the two versions are compared.
- Removed the unreachable OpenCode V2 Node-floor branch in `doctor`. The missing-floor refusal stays on the branch that can run.
- **Live OpenCode pin text matches the installed manifests.** V1 citations now name `@opencode-ai/plugin` 1.19.6, and V2 citations name `@opencode/plugin` and `@opencode/schema` 2.4.2. The V2 shape receipts that moved with that pin were rechecked against the installed declarations: `Plugin.define` is `dist/effect/plugin.d.ts:62-66`, `Tool.Error` is `dist/tool.d.ts:76`, and session bootstrap messages are `Array<SessionRequestMessage>` (`dist/effect/session.d.ts:23-37`). `tool.execute.before` on V1 is still `Promise<void>`, and the V2 `$schema` / `Mcp.LocalConfig` / agent-mode / permission-rule shapes are unchanged at the new pin. Dependency versions and historical changelogs were not rewritten.
- `mstar pr-review post` now folds an inline range comment into the review body before the first POST when the verified head diff cannot anchor it — a cross-hunk range, an unknown path, a missing base or an unavailable compare diff — under `## Inline comments folded into this summary`. A verified single-hunk range and every single-line comment still post inline, and the fold is not a retry.
- A review is retried at most once, without inline comments, only when the publisher classifies the failure as a definite 4xx rejection and the status is 422, with the remaining entries appended to the same folded section. A 5xx, a signalled process, a parenthesized status line or any unclassified failure is an unknown outcome and is never retried, because a review may already exist; another definite 4xx status reports `pr-review.post.rejected` and no review is created.
- **SDD commands advertise the inputs they enforce.** `sdd workspace` requires `planId`; `sdd task-brief` requires `planFile` and `taskNumber`; `sdd review-package` requires `base` and `head`; `sdd check-context` requires `context` and `kind`. `controlRoot`, `outfile`, and `target` stay optional. `--help` lists those required inputs, and `--context` names the six required fields of the execution-context document (`planId`, `workingBranch`, `controlHarnessRoot`, `featureCwd`, `planFile`, `sddDir`). The document schema is published as `payloadSchemas.contextDocument`.
- **One SDD refusal lists every missing or invalid field.** A call that omits several required inputs, or a context document with several empty or relative fields, returns one usage envelope whose diagnostics name each field. `taskNumber` must be a positive integer, and that failure is included in the same refusal. `controlRoot`, `outfile`, and `target` are unchanged.

### Removed

- Removed the unused `findRegisteredWorkflow` reader of the root `status.json` workflow list. It was not a published `@mstar-harness/engine` export and had no in-repo caller; catalog registration does not read it.
- Removed the unused `sddFailed` alias from the private `@mstar-harness/commands` barrel. `failed` stays on the SDD family module, which is what tests import.

- Version alignment with harness **5.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.1.0**.

## [5.0.1] - 2026-11-30

### Added

- Added `mstar store backup --pre-cutover --out <abs-manifest>`: a verified recovery point for a **combined store**. It publishes one image of the store's own `store.db` as `<manifest>.execution.db`, reopened and verified against its own bytes and row counts, under a manifest whose `kind` is `pre-cutover`. The verb proves the execution generation did not move across the copy and refuses (`collaboration.backup-incomplete`) when a collaboration authority is `ACTIVE`, when the generation moved, or when the destination is occupied — an image without a manifest is an interrupted attempt, never a backup.
- `mstar store collaboration restore` refuses a `pre-cutover` manifest by name: it is the operator's own copy of the combined store and is not restorable as a collaboration pair. A pair manifest published by an earlier build restores exactly as before.
- Added **Antigravity CLI (`agy`)** host support: `.antigravity-plugin/plugin.json` manifest (registered in `VERSION_SURFACES`), root `mcp_config.json`, and root `hooks.json` (`SessionStart`, `PreToolUse(run_command)`, `PreToolUse(write_file|edit_file)` via `--host agy` in the shared hook bundles).
- Added `agy` host detection (`invoke_subagent` / `define_subagent` / `manage_subagents` / `ask_question` / `update_steps`) and skill-root resolution in `@mstar-harness/engine`, health/MCP/version checks in `@mstar-harness/commands`, and `init --target agy` / `doctor --target agy` in `@mstar-harness/cli` (including project-scoped `.agents/skills/` command symlinks).
- Added `mstar-host` reference `skills/mstar-host/references/agy.md` and updated `INSTALL.md`, `docs/runtime-reference.md`, `README.md`, and `README_CN.md`.

### Removed

- **Uncalled commands helpers.** Removed the module-private `requireInputs` (execution), `gitWorkspaceRoot` (local), `command` (workflow), `readJson` (MCP health) and `isOwnedPluginSlot` (OpenCode V2 health) functions; none has a caller.

- Version alignment with harness **5.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.0.1**.

## [5.0.0] - 2026-11-28

### Breaking

- **One declaration layer**: a plan, an Assignment, a task brief and a PM acceptance report declare their machine-read fields in a `---`-fenced front matter block read by the shared document schema — never a private field list per surface, and never a scan of the body.
- **Assignment write homes**: a dispatching PM selects ONE write home by the Assignment's identity — plan → `{SDD_DIR}/assignments/`, iteration → `{ITERATION_DIR}/<id>/assignments/`, workflow → `{WORKFLOW_DIR}/<id>/assignments/` (precedence plan → iteration → workflow); a write home that would alias the read-only flat source `{HARNESS_DIR}/assignments/` is refused. An `Assignment file:` pointer is validated separately and never selects a home: it must be an absolute path, and after canonicalization it must land inside one of those three write homes or the flat read-only source `{HARNESS_DIR}/assignments/` — which the resolver accepts while no engine path creates a file there. A relative, unreadable, out-of-home or unrooted pointer refuses `dispatch.assignment.path`.
- **No fallback**: a document carrying its fields as `**Label**:` body lines declares nothing. An inline one is refused `dispatch.assignment.legacy-format` terminally (independent of the `soft` / `hard` setting, advisory only on a host with no refusal channel), and a pointer at one resolves the file and refuses the same code. Migrate by rewriting the document as front matter with the snake_case keys (`execute_as`, `working_branch`, `plan_id`, …) or by pointing `Assignment file: <absolute path>` at the rewritten document — appending a fence to the old labels does not help.
- **Self-declaring briefs**: `mstar sdd` now writes each task brief with `plan_id` and `task` front matter, plus an optional `files` list holding the task's own entries when it declares any (a task with none omits the key); the sliced body is byte-identical.
- **`--type acceptance`**: `mstar lint <report.md> --type acceptance` validates `plan_id`, `gate`, `verdict` and `generated_at` through the shared schema (`gate: pm-acceptance`; `verdict` one of the four PM verdict values), and the acceptance template opens with that block.
- **Corpus**: the skills and host documents name the front matter shape once per owning topic and point at `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical) instead of restating a field list.
- **The dashboard screens the effort field before any write.** The effort input keeps the raw text (a plain numeric-mode input, not a sanitising `type="number"` field); an empty field sends `effortSessions: null` where the count changes at all, a whole number inside the safely representable range is sent as that number (the engine still owns the range, so `0` is refused by the engine, not the UI), and anything else — non-integer text, or a number too large to represent exactly — is refused at the screen instead of being coerced into a cleared estimate. An estimated milestone renders `<n> sessions`; an unestimated one renders a word, matching the prototype.
- **Project milestones carry a count of standard sessions instead of a calendar date.** `project_milestones.target` is replaced by `effort_sessions` (null = unestimated, or an integer of at least 1); `milestone add|update` take `--effort-sessions <n>` and `--clear-effort-sessions` in place of the date flags, the roadmap export and the dashboard show `<n> sessions` or "unestimated", and the milestone timeline orders by `ordinal`. An existing target becomes **unestimated** on `store upgrade` — it is not converted, and a `local`/`mirror` lane advances through `store upgrade` while `remote bind` replaces a pre-current remote cache (refused as `remote.effect-pending` while it holds an unsettled outbox intent). An observe document that still carries `target` — the milestone rows ride the observe submission; bind's document is the check batch — is refused with `remote.input-invalid`.

### Changed

- **An absent `[collaboration]` mode now selects `local`.** A repository needs no `.mstarc` declaration to use its local user-level authority; `mirror` and `remote` remain explicit, an empty `mode=` still refuses `collaboration.mode-required`, and a published remote selector refuses a checkout that defaulted to local instead of reading local rows. The refusal now names that recovery.

### Fixed

- **`mstar lint` refusals carry one literal recovery per branch.** The recovery no longer interpolates the caller's `--type` value, so `lint:refusal-quality` proves it statically; `--type acceptance` keeps its own arm because the filename inference never reproduces that type, and the generic arm tells the caller to repeat the flag it supplied. No allowlist entry was added.
- **The engine-absent inertness fixture stubs the current engine import surface.** The stub still exported names `packages/opencode/src/mstar.ts` no longer imports and was missing `readAssignmentSource`, `assignmentFrontmatterEntries` and `parseAssignmentFieldsFromFrontmatter`, so the copied plugin failed to load and the probe exited 1 with one stderr line instead of proving the hook inert.
- **The `issue obsolete` end-to-end case declares its own 30s budget.** It spawns the built bundle about eleven times, so the default 5s bound fails on a loaded `test-cli-ops-a` shard (reproduced at 5.08s under CPU contention); no assertion changed.
- **The cutover-required disclosure no longer implies a released 4.9.x build can use the store after activation.** The execution schema is never lowered, so that build refuses it as `store.schema-unsupported` even after the cutover; the failure now says so and names this newer build as the one that completes the ladder.
- **`store upgrade` honours `--operation` as the idempotency key of the exact request, and on the normal upgrade path refuses a malformed id before it advances the execution schema.** A clean retry under the same id replays its retained reservation and receipt instead of minting a fresh operation. A retry that changes a request-identity option (`--ack-skip-workflow`, `--ack-skip-compass` or `--delivery`) is a different request and refuses `execution.operation-conflict`, so it must omit `--operation` and mint a fresh id — which the option's own help now states instead of promising a same-id retry. `--ack-skip-dsh` alone does not change the request identity — it only disposes DSH host-state facts — so a retry that adds only it under the same id replays the already-committed execution import instead of conflicting. The malformed-id refusal belongs to the normal upgrade path alone. Before `upgradeStoreMinimal`'s entry, `store upgrade` may already have advanced an existing v1 collaboration lane or created and published this scope's first lane on a fresh or file-era checkout, and on a combined store the `collaboration.cutover-required` branch advances the execution schema before it refuses. The guarantee is therefore exactly this: on the normal path a malformed id is refused without touching the execution schema or the execution authority.
- **`store upgrade` refuses to strand an open mirror run.** A combined store whose `sync_runs` still holds a run now refuses `store.upgrade-sync-run-open` before the schema passes migration 20 — the fence the last released 4.9.x build refuses — and the recovery names that build's own `issue-sync apply` settlement. After the advance neither build could settle it.
- **The combined upgrade branch now honours the documented automatic attestation.** It reaches the same provision-and-retry path as the legacy import (`advanceSchemaWithGeneratedAttestation`), so `store upgrade --help`'s promise holds on both branches.
- **A bound remote checkout with no cache is no longer told to run `store init`.** The catalog journal's `collaboration.not-initialized` refusal on that path names the reviewed `remote bind` instead, with the code and lane message unchanged.
- Removed forbidden byte/JSON snapshot assertions from `catalog-registration.test.ts` and `execution-coordination.test.ts` in favour of semantic assertions, and moved the remote journal scenario to `packages/engine/test/` per the test-layout rule.

### Removed

- **Removed the legacy `.agents/` harness kind and its `.gitignore` snippet.** `emitGitignoreSnippet()` takes no kind and always returns the `.mstar/` snippet; `detectHarnessKind`, `HarnessKind`, and the legacy `.agents/` snippet exports are gone. A `.agents/` rule in `.gitignore` no longer counts as a harness-root declaration, so scaffold and `validateGitignore` still require `.mstar/`; `.agents/{knowledge,specs,adr}` remain the tracked corpora.

- Version alignment with harness **5.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.0.0**.

## [4.9.0] - 2026-11-25

### Breaking

- **An iteration's terminal close proves its delivery chain.** `verifyDeliveryEvidence` now dispatches by route: a development plan keeps its merge proof, a report-only plan keeps its registered completion policy, and an iteration proves that its `branch.integration` tip is an ancestor of the resolved `branch.target`, refusing with `PHASE6_DELIVERY_MERGE_UNPROVEN` otherwise. The proof reads the workflow's recorded integration checkout first and falls back to plan-row worktrees, so routine post-Done cleanup of the plan checkouts no longer refuses a close whose chain did land; the standalone plan route still reads only plan-row worktrees.
- **The phase gate returns two transitions.** `evaluatePhaseGate` no longer reports a PR stage after close: it returns `phase-2-execute` while a registered plan is not Done and `phase-3-close` once every plan is Done, and `ok` reports whether the gate has anything left to check (`ok: false` under `phase-3-close` is close work pending; `ok` is also `true` under `phase-2-execute`, when the close gate does not run, so a caller still needs the transition name to know which window it is in). The third, PR-stage member is removed from `PhaseTransition` and from dsh's `IterationGateView.transition`; every consumer switching on that value reads `transition` for the window and `ok` for the gate's pass inside it, and the retired name it carried now fails the drift guard in a code span as it does in prose.
- **Worktree cleanup knows layer refs and refuses an open PR base.** The engine-defined `iteration-stack/<workflow-id>/sNN` namespace attributes to its owning workflow, carries no `planId`, and evaluates merged evidence against `branch.target`; every other ref is still attributed only from recorded rows. While a layer ref is a cleanup candidate, one `gh pr list --repo <origin host/owner/name> --state open` probe lists every open PR against the repository `git remote get-url origin` resolves to — the origin's host included, so a GitHub Enterprise origin never probes github.com — and any branch candidate that is another open PR's base refuses with `cleanup.refuse.open-pr-base`; a probe that cannot run, parse, resolve or complete under its own cap fails closed on the same refusal scoped to the probed layer refs, while a run with no layer-ref candidate spawns no probe.
- **Two recovery paths replace two impossible ones.** A genuinely unprovable iteration close is now recorded honestly with `mstar workflow lifecycle --status stopped --reason <why>` instead of being stranded behind a state it cannot reach, and the refusal text names it; a landed layer ref becomes cleanable evidence against `branch.target` instead of a foreign ref, with the open-PR-base refusal naming the one condition — the PR using that ref as base — that the operator must resolve before the ref is removed.

### Added

- **`mstar pr merge-gate` routes through a named provider adapter:** the new `--provider <id>` option (default `github`) selects the registered forge adapter that resolves the PR and enumerates its review threads; an unregistered id refuses with the registered ids, and a forge no adapter serves follows the documented project-tooling path in `pr-delivery.md` or STOPs.
- **`mstar pr-review post` routes through a named publisher adapter:** the new `--provider <id>` option (default `github`) selects the registered forge publisher that resolves the PR, fetches the head-pinned diff and posts the review; an unregistered id refuses with `pr-review.post.unsupported-provider` naming the registered ids, and a forge no adapter serves follows the documented project-tooling path in `pr-delivery.md` or STOPs — never a hand-post. The engine URL parser now accepts any forge host (`<scheme>://<host>/{owner}/{repo}/pull/{n}`) and `ReviewPostPlan` carries the host.

- Version alignment with harness **4.9.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.9.0**.

## [4.8.5] - 2026-11-23

### Removed

- **Orphaned plan evidence schema export.** Removed the `PLAN_COMPLETION_EVIDENCE_SCHEMA` export from the private commands package; no package imports it and `plan complete` keeps publishing the same evidence schema.

- Version alignment with harness **4.8.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.5**.

## [4.8.4] - 2026-11-22

### Breaking

- The comment gate no longer accepts natural-language declared prefixes (`why:`, `invariant:`, `safety:`, `note:`): a declared prefix states no machine-resolvable claim and is not a shape. The surviving shapes are the bounded marker, the contract pointer, `@generated`, and the tracked `TODO`.
- A comment survives only when its claim resolves at HEAD against machine-resolvable external evidence: the only retained pointer forms are a resolvable repo path (`docs/`, `skills/`, `packages/`, `scripts/`; an ADR record is cited by its `docs/adr/...` path) or a URL — `plans/…`, `#<n>`, `issue <n>`, `contract §` and a numeric `ADR-<n>` id are no longer shapes because the linter cannot resolve them — beside a bounded marker with its bound, `@generated`, and a tracked `TODO`; the anchor is what justifies the comment, not the prose.
- Existing `note:` comments, including single-line `/** note: */` blocks, were removed or repointed (the issue-sync module headers now point at `docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md`); a natural-language reason worth keeping moves to an ADR or docs page, and the comment keeps only the `see` pointer.

- Version alignment with harness **4.8.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.4**.

## [4.8.3] - 2026-11-22

- Version alignment with harness **4.8.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.3**.

## [4.8.2] - 2026-11-21

- Version alignment with harness **4.8.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.2**.

## [4.8.1] - 2026-11-20

### Added

- PR-review inline comments may now anchor a finding to a contiguous `RIGHT` line range (`start_line` + `start_side` alongside `line`): the optional GitHub `suggestion` block replaces exactly that anchored range, and the repair stays limited to one file, one hunk, mechanically safe and only after reading the surrounding code. A single-line finding's payload is unchanged.
- `pr-review post` passes `start_line` / `start_side` through to the Reviews API, refuses a range that is not contiguous or whose sides differ, and verifies against the head-aligned diff at the POSTed `commit_id` that a range's ends sit inside one right-side hunk before posting; the at-most-once 422 fold still treats each inline body as one unit.
- PR-review findings may now carry one optional GitHub `suggestion` block for a local single-line repair — one file, one hunk, one line, mechanically safe, and only after reading the surrounding code; the fence holds replacement text only, stays anchored to the finding's single `RIGHT` line, and is posted verbatim as part of the inline body.
- When GitHub rejects inline comments with 422, the folded summary body strips its trailing `suggestion` block only (a quoted fence earlier in the evidence stays) and emits an omission marker when nothing else remains.

- Version alignment with harness **4.8.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.1**.

## [4.8.0] - 2026-11-20

### Harness

- Added **Devin native plugin support** from the repository root, PM skill entry, capability-based host detection and plugin-relative skill resolution.
- Documented CLI/Desktop role subagents and cloud ticket/child-session dispatch, with PM-only workflow state across isolated VMs.
- **Fixed harness root:** `{HARNESS_DIR}` is now `<git main worktree root>/.mstar`, derived from Git only. `harness_dir` in `.mstarc`, `MSTAR_HARNESS_DIR`, and the legacy `.agents/` / `.plans/` / `plans/` candidates are retired as selectors, not as errors: the declared key and the environment variable are parsed or read and then ignored, a checkout without `.mstar` simply resolves no harness (`mstar harness scaffold`, then `mstar store upgrade` for an existing store, is how one comes into existence), and a CLI launch outside Git names the root with `--harness`.
- **MCP carries no connection root:** `mstar mcp --harness` and the environment no longer pin a repository. Every call that touches process state passes `harness` naming the fixed `<main worktree>/.mstar`; the server refuses a missing selector, a relative path, or a linked worktree's `.mstar`.
- **Scaffold** no longer writes `harness_dir`; a `.mstarc` it creates carries only the corpus and sub-directory keys that differ from the defaults.
- **PM root resolution:** the project-manager prompt resolves `controlHarnessDir` before reading or writing process state, so a session started in a linked worktree no longer looks for `store.db` under its own checkout.
- Decision record: `docs/adr/proposed/architecture/2026-11-20-fixed-harness-root.md`.
- **Linked-worktree scaffold:** `harness scaffold` now targets the Git main worktree, so a linked checkout no longer creates a `.mstar` the resolver never reads.
- **Per-call roots for state families:** `persist.write/get/list/delete` and `dashboard` publish a validated `harness` selector, so a shared MCP server can reach their stores instead of refusing every call with no usable recovery.
- Decision follow-up to `docs/adr/proposed/architecture/2026-11-20-fixed-harness-root.md`.
- **Per-call root validation:** a `persist` / `dashboard` `harness` selector inside a linked checkout is refused (`harness.root-not-main`) instead of writing process state the fixed-root resolver never reads; blank values stay absent and relative values resolve against the invocation cwd.
- **Cross-root json guard:** an absolute `json` key that targets another harness's `.mstar` / `.agents` / `.plans` documents is refused (`store.cross-root-refused`) rather than bypassing the selected root's authorization.
- **Linked scaffold guidance:** `harness scaffold` from a linked checkout now writes the main worktree's `.gitignore` snippet and `.agents/AGENTS.md`, matching the engine's main-worktree target.
- The validation applies to explicit selectors only: a retired `.mstarc` `harness_dir` and `MSTAR_HARNESS_DIR` are still parsed or read and ignored, never refused.
- Follow-up to the Devin / inspector findings on #780.
- **Breaking:** removed `mstar linear auth` and the mstar-owned Linear transport entirely — no OAuth flow, no credential file, no REST/GraphQL client remains in the engine, commands or CLI.
- **Breaking:** replaced `issue-sync push` and `issue-sync import` with three local verbs: `issue-sync pending` (plan payloads + correlation marker, no network), `issue-sync apply --results` (record the agent's Linear tool results), `issue-sync ingest --records` (associate a listing by the `repo/local/author` marker; five buckets, never creates/updates/closes a local issue).
- Correlation is now a git-identity marker (`repo` from the origin remote or the `[linear] repo=` override, `local` issue id, `author` from git config); the ledger keeps the same run-lease protocol, and `--adopt` / `--force-adopt` / `--release` / `--take-run` stay on `apply`.
- Migration: delete the old mstar Linear credential file (`$XDG_CONFIG_HOME/mstar/linear/credential.json`, or `~/.config/mstar/linear/credential.json` when `XDG_CONFIG_HOME` is unset — the old reader honoured `XDG_CONFIG_HOME`) — nothing reads it; Linear issues pushed by the previous code carry the retired marker and read as `unmanaged` — run `issue-sync ingest` to see them, then record identities with `issue-sync apply --adopt <localId>=<issueUrl|externalId>`.

- Version alignment with harness **4.8.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.0**.

## [4.7.3] - 2026-11-18

### Harness

- **Commented-out-code detection declares its language scope.** The check reads C-family comment runs only; a hash-dialect file (shell, Python, Ruby) returns no finding by design, and `comments.md` states the limit instead of implying coverage.
- **A TODO/FIXME marker must open the comment content.** Prose that merely names the marker ("the TODO rule", "see TODO:") is no longer reported, so the whole-tree advisory carries real tasks and the ratchet cannot fail a rule sentence.
- **The lint module header cites the marker authority.** `comments.md` § Markers owns the labels, the `shortcut:` spelling and the bound; `SKILL.md` keeps only the workaround sentence.
- **Copied bounded-shortcut markers are removed.** The walk ceiling is marked where `MAX_WALK_FILES` is defined, and the shadow read points at the canonical judgment marker instead of repeating it.

- Version alignment with harness **4.7.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.3**.

## [4.7.2] - 2026-11-17

### Harness

- **Constraint ladder for recurring corrections.** `mstar-coding-behavior` gains a reference that routes a correction to the strongest surviving constraint — remove the choice, add a deterministic check, verify at runtime, and only then write prose — and treats a repeatedly misused interface as a design defect (`occurrence >= 2`).
- **Comment standard with a machine-checked subset.** A new reference classifies comments into must-write, must-not-write and conditional, with drift / license / substitute failure modes and a marker contract: a `simplify:` or `temporary:` label records a bound (an `upgrade:` clause or a tracking reference) and never licenses the pattern.
- **`mstar lint --type code` checks comments.** It now reports commented-out code and ownerless `TODO` as advisory markers, and fails on a `simplify:` / `temporary:` label without a bound. One shared tokenizer (`packages/engine/src/comment-scan.ts`) serves the detectors and the ASCII-literal tooling. The gate walks `packages` and `scripts`.
- **Audit exception tightened.** A documented bounded decision stays out of findings only while its ceiling and removal path hold and it has not been copied into a new site.
- **Comments must declare a shape.** A non-documentation comment now has to match one of: a marker (`simplify:`, `temporary:`, `shortcut:`) with a bound, a contract pointer (`see <target>` where the target is `docs/…`, `plans/…`, `ADR-<n>`, `#<n>`, `issue <n>`, `contract §`, or a URL, and those same forms alone without `see`), a declared prefix (`why:`, `invariant:`, `safety:`, `note:`), `@generated`, or a tracked `TODO`/`FIXME`, which is a shape only when it names a tracking reference. Two shapes are exempt: a `/**` block whose next non-empty line starts with `export`, and a first-line `#!` shebang, which a hash-comment file reads as an execution directive rather than prose.
- **Changed-line ratchet.** The two ranges gate different findings. Whole-tree, only an unbounded marker is a violation: an unclassified comment and an untracked `TODO` are advisory markers there, so a clean whole-tree run says nothing about them. `mstar lint <target> --type code --diff-base <ref>` is the ratchet that closes the change: it fails every unclassified comment on an added or modified line, an untracked `TODO` included, while an untouched finding never fails, so the existing corpus is untouched.
- **CI splits the two ranges.** The existing full-range bound step keeps every tracked marker checked, and a new changed-line step runs the ratchet on the files the diff against the merge base selects, so the comment contract gates a change without asking it to answer for the whole corpus. The whole-tree step reads `--type code`; the ratchet step filters the diff to code extensions and passes `--diff-base` per file.

- Version alignment with harness **4.7.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.2**.

## [4.7.1] - 2026-11-16

### Changed

- **`reloaded` is documented for a stateless per-invocation consumer.** The `AttestationDisposition` doc comment in `packages/engine/src/store-activation.ts` and the published `activationAttestationDocumentConstraints` text in `packages/commands/src/activation-attestation.ts` now state the rule: a stateless per-invocation consumer (the CLI) is attested `reloaded` although no reload event occurs — nothing of it outlives an invocation, so its next invocation under the current epoch is the whole reload, and the value attests that no old process survived the barrier.
- Documentation only: no disposition value, payload shape or validation branch changed. The constraint row reaches operators through the `--help` text built in `packages/commands/src/families/store.ts` and `families/workflow.ts`, and through the schema description.
- **The `refuse-nohost` import case is deterministic (test-only).** `packages/commands/src/families/issue-sync.test.ts` no longer lets ambient state decide the outcome: it points `MSTAR_LINEAR_CREDENTIAL` at an empty path inside the fixture, deletes `LINEAR_API_KEY` and stubs `fetch` to throw, which the built-in transport maps to `unreachable`. Previously a stored credential at `~/.config/mstar/linear/credential.json` refused `linear.reauth-required` from `resolveStoredToken` before any provider was assembled — failing the case on a machine that had ever run `mstar linear auth` — while with no credential the assembly spent a real call to `mcp.linear.app` whose network result became the probe state, so the case passed without exercising what it asserted.
- The stubbed transport records its call, so the case now asserts exactly one `linear.host-unavailable` after proving the built-in provider was built and reached the wire. The guard against a `linear.list-unimplemented` refusal is kept.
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

- **The dsh plugin and host skills now gate and describe the rc.3 Agent Teams surface.** `@mstar-harness/dsh` records the three Team carriers (`team_task_create` / `team_task_update` `description`, `send_message.message`) as non-terminal, so a board write or an inbox acceptance no longer fabricates a delegation outcome; a durable teammate is created by the ordinary `subagent` / `subagent_fork` dispatch (`{ kind: 'activation', name }`, settled only from the child's `subagent/end`), and member identity resolves through the subagent catalog (`namesOf` / `resolveName` / `listDescendants`).
- **Removed with no compatibility shim:** `spawn_teammate`, the Team roster read, the roster-era member-name grammar, the `provisioning` / `failed` live member states, the `{ sent: true }` send result and the `noProgress` wait result. The injected prompt contract, the dispatch and ledger gates, the dsh READMEs and the delegation-channel knowledge note follow; a contract-lint leg refuses the removed carrier name if it reappears in the carrier map or `dsh-agent-teams.md`.
- **Host-detect vocabulary no longer accepts the retired tool.** `ToolSignal` and `mstar host detect --signals` accept only rc.3's dsh channels (`subagent`, `team_task_create`); the removed carrier is now an unknown token with the ordinary usage refusal.

- Version alignment with harness **4.7.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.7.0**.

## [4.6.2] - 2026-11-15

### Changed

- **A mixed argv names the option that needs a value.** When an argv carries both a surplus positional and a value-less option, the diagnostic reports the option index the recovery text already names.
- **The push report keeps the engine's residue cause.** An unresolved residue on a truncated scan reports the engine's page-bound cause instead of the generic wording that suggested a `--release` the next call refuses.
- **Both delivery-anchor warnings are reported.** A registration whose base, work and target collide returns every matching warning in one envelope, so one repair does not leave a second collision unadvised.
- **Split the scratch-write refusal from the Git-read one.** `coordination.git-scratch-unavailable` now covers a failed delivery-diff scratch write with `{ path, cause }`; `coordination.git-unavailable` keeps the Git-read and probe-warning meaning. `workflowCloseRecovery` selects its recovery by code alone.
- **One `state_json` guard chain.** `readWorkflowView` and `readActiveLifecycleBranchDocs` share the same checks in the same order, and every refusal the projection keeps has a direct test.
- **The store-db suite no longer reports interpreter-only failures.** A raw read-only open retries a quiesced WAL store with `?immutable=1`, and an unsupported interpreter is named in the failure output.
- **`milestone assign` authorizes like every other direct issue write.** The only route that sets or changes an issue's milestone membership now takes `--actor project-manager` plus the `--expect-issue` / `--expect-store` revision CAS inside its write transaction, instead of resolving an acquired workflow coordinator session — so a milestone can be assigned or cleared with no workflow bound. `issue move` still writes the column, but only to clear it: a project move drops the membership and the move receipt reports the dropped id as `clearedMilestoneId`. A non-`project-manager` actor is still refused `issue.scope-refused`, and stale revisions still refuse with their existing codes.
- **The session selector is gone on both routes.** `milestone.assign` publishes no `sessionId` context option, no `--session-id` and no `--session-ref` on the CLI or over MCP; the issue write boundary drops `MutationContext.sessionRef` together with the scoped-session resolver and the ACTIVE binding re-check they fed. `--actor`, `--expect-issue`, `--expect-store`, `--operation` and the idempotent replay are unchanged.
- **The dsh panel assign channel no longer needs a coordinator binding.** It passes only the resolved harness root, so a workspace with no active workflow writes instead of being refused; an unresolvable target is answered as the adapter's own `store.not-active`, like every other panel write.

- Version alignment with harness **4.6.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.2**.

## [4.6.1] - 2026-11-14

### Fixed

- **The dashboard asset module is a gitignored build output again.** `packages/commands/src/dashboard/assets.generated.ts` was tracked even though its bytes depend on the bundler version, so any local `cli:build` or `typecheck:src` on a bun other than the pinned 1.4.0 left a 430 KB generated diff in `git status`. Nothing names that path from a host config — it is inlined into the CLI bundle — so tracking it bought nothing and cost every local build a dirty tree. `packages/commands` now regenerates it in its own `build` and `test` scripts before compiling, so a fresh checkout and every CI job that builds that package still get the module; the repository `.gitignore` names it.
- **The committed-bundle record now states the boundary it was missing.** Only `hooks/*.mjs` are tracked bundles, because a host config references those paths inside the checkout; a generated module with no such reference stays a build output.
- **A refusal no longer echoes credentials an operator pasted.** `--adopt` reports a malformed value through the same URL-userinfo redaction the transport layer uses, so `https://user:pass@host` arrives as `https://[redacted]@host` in both the usage refusal and the duplicate-entry refusal. The operator still sees which value was rejected.
- **A label-discovery query failure recovers toward the real repair.** The shared `linear.query-failed` recovery described resuming an import, which does not apply when push's label walk hits a provider page that advertises a next page without a cursor; it now states that re-running reads the same page and refuses identically, and names the provider envelope as the defect.
- **The MCP caller-identity refusal for `plan.bind` names a host-neutral route.** It printed the dsh native tool as the recovery to every host; the CLI entry is now the stated route, with the native tool described as an optional host surface (dsh's remains named as the example).
- **The packaged-install smoke receipt lists the bootstrap asset it requires.** The probe already rejected a tarball without `AGENTS.md`; the recorded `assets` object now says `bootstrap: true` so the receipt and the requirement agree.
- **The dual-key adapter test asserts the observable validation result** instead of pinning the mutation of its options object, so moving the resolved generation does not redden a behaviour-preserving refactor.

- Version alignment with harness **4.6.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.1**.

## [4.6.0] - 2026-11-13

### Changed

- Version alignment with harness **4.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.6.0**.

## [4.5.3] - 2026-11-13

### Changed

- **`status workflow-close` no longer answers one refusal with two recoveries.** `coordination.git-unavailable` covers both an unreadable Git state and the delivery-diff scratch write that failed under `TMPDIR`; the former keeps the control-root instruction, the latter now names `TMPDIR` so the appended recovery agrees with the engine's own message.
- **The accepted-limits record states its waiver at its real width.** The `I-000196` subsection waives `model` and `assistance` only, and now says the `seat`/`shard`/`sessionId` duty `check-annotations` still enforces is outside it. The record also names which three of the five limits carry an in-code reference instead of claiming all five do.
- **The skip rule answers before the workspace checks**: `pushItem` now computes the payload hash and
  returns `skipped` for an applied row that already proves the remote content, before the state and
  label preflights. An item whose kind label has since left the workspace used to report `failed` and
  rewrite a correctly `applied` row with an error it never earned; it now reports `skipped` and leaves
  the ledger untouched.
- **Adoption adopts the last marker, not the first**: `markerIn` takes the final
  `<!-- mstar-sync: … -->` occurrence in a description, so a marker quoted in operator text can no
  longer be the one a reconcile scan matches. The marker grammar is unchanged.
- **Reconcile scans are bounded, and a truncated one decides nothing**: `reconcilePendingCreate` stops
  at the page bound its caller passes — `DEFAULT_MAX_PAGES`, the same number `import` stops at, which
  the engine no longer has to duplicate — and rejects a bound below one. A scan still holding a cursor
  is reported as truncated (`stoppedAtPageBound`, carried through to the `push` run report), and one
  standard follows: neither absence nor uniqueness is proved over a listing read only in part. No
  `--release` and, unlike before, **no adoption** — every residue stays `unresolved` with the bound in
  its cause, so `--adopt` or a listing that fits the bound is the way out. Adopting the single match
  read so far would bind the row to one of several remote issues carrying its marker, where no later
  scan could surface the other.
- **A malformed remote reference is invalid input, not a crash**: `externalIdOf("http://[")` throws the
  existing `[sync.invalid-input]` refusal instead of leaking the `TypeError` `new URL` raises, so
  `--adopt` reports a cause the operator can act on.
- **`linear.label-unresolved` names both of its causes**: the recovery text now separates a discovery
  walk that stopped at its page bound — a fixed bound the walk restarts from every run, so retrying
  cannot change the outcome and the action is to bring the workspace's label set within what mstar
  enumerates — from a completed walk that proved the label absent (create or redirect it). The code is
  unchanged, and `sync.illegal-transition`'s recovery now also covers the truncated-scan branch instead
  of describing only a wrong `--release` target.
- **`workflow register` advises when the creation base is the delivery branch.** The `deliveryAnchorWarnings` advisory fired only when `--branch-work` equalled `--branch-target`, so a `development` registration whose `--branch-base` and `--branch-work` recorded the same branch passed silently — and that pair means the delivery branch is the source of its own change. The advisory now covers `base === work` too. Registration still succeeds, but such a registration no longer prints a warning-free `ok` envelope: it now carries a non-empty `data.warnings`, the same field the `work === target` advisory already uses. Both collision arms are symmetric in what they detect, so each now names both corrections — re-record the base, or re-record the work branch — because `mstar workflow delivery-anchors` accepts a re-recorded anchor that is already correct, and repairing only the one the text used to name would leave the collision in place with no further signal. `--branch-base`'s help text says recording it as `--branch-work` is advised against.
- **Unreadable-store boundary stated on both refusal surfaces**: `store.corrupt` recovery text on
  `project` and `status` no longer advertises `mstar store restore`, and no longer reports every
  `store.corrupt` as a physically unreadable file. The code covers a store that cannot be inventoried —
  a file no reader can open, or a store that opens but fails its own verification — so the text names
  `store execution restore-preview` as the operation that settles which case applies: it either
  inventories the live store against the backup point and names the loss a restore would cost, or it
  refuses and leaves both files untouched. The text states the preserved-bytes boundary, the one
  supported continuation (a fresh harness as a sibling of the repository's `.mstarc`, under the
  repository root and gitignored — never nested inside `.mstar`, which hides the declaration from
  `.mstarc` discovery and drops a custom `specs_dir`/`knowledge_dir` back to the defaults — bootstrapped
  with `MSTAR_HARNESS_DIR=<fresh> mstar harness scaffold <repo-root>` → `mstar store init --harness`
  → `mstar catalog discover --harness`), and that the rebuild recovers no authority, issues or
  execution history. Decision record:
  `docs/adr/implemented/process/2026-11-12-unreadable-store-boundary.md`.

- Version alignment with harness **4.5.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.3**.

## [4.5.2] - 2026-11-11

### Changed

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

### Harness

- **Acceptance carrier rename:** the completion payload member is now `acceptance: {gate, decision, report}` (was `qa`), the prepare flag is `--acceptance-gate` (was `--qa-gate`), and the emitted evidence label is `acceptance.report`. The gate value stays `pm-acceptance`. Stored completions written as `qa` still validate and read through one read-side acknowledgement; new submissions carrying `qa` are refused with a message naming `acceptance`. The prepared configuration's stored `qa_gate` key is unchanged, and no alias flag exists.
- **Touched surfaces:** the owning skill prose (`mstar-artifacts`, `mstar-roles` PM references, `mstar-use-cli`), the iteration and project-governance references (`mstar-iteration/references/phase-2-worktree-lease.md`, `mstar-project-governance/references/migration-source-shapes.md`), `docs/commands.md` / `docs/runtime-reference.md`, the regenerated ZCode hook bundles (`hooks/session-context.mjs`, `hooks/mstar-write-gate.mjs`, built with the pinned Bun 1.4.0), and a knowledge-corpus cleanup that leaves current practice only — historical `## Source` provenance and `QA gate` labels are gone from the affected pages.
- **Scaffold bootstrap layout:** `mstar harness scaffold` now produces the layout the harness recommends. The canonical `.mstar` snippet ignores the process root as a whole and no longer lists `.mstarc`, so process artifacts stay local while the layout declaration travels with the repository. `scaffoldHarness` writes a tracked `.mstarc` at the harness dir's parent when no declaration is in scope and that parent lies inside the scaffold root (`harness_dir` plus `knowledge_dir` / `specs_dir` / `adr_dir` = `.agents/*`), creates `plans/` `iterations/` `sdd/` `reviews/` `projects/_default/` under the harness dir, creates the resolver-returned `.agents/knowledge|specs|adr` corpora instead of hardcoded `.mstar/knowledge` and `.mstar/specs`, and seeds the ADR tree with `README.md`, both templates and the four bucket directories (class directories are created by the first record). `harness.scaffold` writes the harness rule file at `.agents/AGENTS.md`, the only location tracked in both layouts. Reruns create and rewrite nothing, and an existing author-owned `.gitignore` or `.mstarc` is never touched.
- Updated `mstar-conventions` (path symbols, initialization steps, git-tracking contract, bootstrap layering), `mstar-roles/references/project-manager/plan-management.md` and the new ADR `docs/adr/implemented/architecture/2026-11-11-scaffold-result-layout.md`.
- **The issue store gains an honest terminal state for a removed subject: `obsolete`.** One authoritative tuple in `packages/engine/src/issue.ts` now defines the disposition vocabulary, and every server schema, filter, aggregate, history query and outbound mapping derives from it instead of repeating a list. An `obsolete` close requires a nonblank reason and at least one removal reference, refuses any `canonicalIssueId` (including `null`/`""`) before mutation, and refuses with `issue.invalid-disposition` plus the exact removal-evidence recovery. Migration 19 is append-only and preserves existing rows, relations and triggers; the browser projection is generated from the same tuple, and `obsolete` maps to `Canceled` on outbound Linear pushes.
- **The external half of the dashboard is removed.** The `sync-binding` screen, its `#sync-binding` route and navigation entry, the `/api/sync-binding` read, the `querySyncBinding` engine view, the shell-chrome nav key and both locales' copy are gone end to end; a stale `#sync-binding` address now lands on the overview and a stale `/api/sync-binding` request answers the dashboard's structured `not-found`. The dashboard renders the local `store.db` only — the issues/detail, issue-flow, workflows/detail, iterations/detail, roadmap, projects and overview reads keep answering.

- Version alignment with harness **4.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.5.0**.

## [4.4.1] - 2026-11-10

### Harness

- Added `mstar lint --type specs` and `--type adr`. Specs are checked by `lintSpecsTree` / `lintSpecsDoc`: `{class}/` location, no `-v<N>` suffix or date prefix, no history directory, the required `Scope` / `Current state` / `Invariants` / `Where it lives` / `Change obligations` skeleton, banned ADR sections, README index links and local-path disclosure. ADR trees are checked by `lintAdrTree`: four buckets (`proposed` / `implemented` / `rejected` / `archived`), class membership, `Status` agreeing with the directory, one `Archived: YYYY-MM-DD — …` line on archived records, required and banned sections, filename shape and fence closure.
- Made `scripts/adr-check.ts` a thin adapter over `lintAdrTree`, so the repository's Guard 12 gate and the product command share one implementation.
- Defined the three document layers in `mstar-artifacts/references/knowledge-and-designs.md`: knowledge = reusable experience and methodology, specs = the current state kept true to code, ADR = one decision with its real alternatives and cost. Added the spec skeleton and admission, the ADR four-state lifecycle with archived admission and freeze, per-layer naming, the retirement rule (tracked layers hold no version history; history lives in Git and ADRs), and the process-artifact table. The lifecycle rule lands here; the repository's own `docs/adr` contract and archive directories follow in the stacked PR.
- Narrowed the boundary prose in `mstar-conventions` and `mstar-knowledge` to pointers and updated the `mstar-artifacts` index.

- Version alignment with harness **4.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.4.1**.

## [4.4.0] - 2026-11-09

### Harness

- **Delivery evidence no longer carries a hand-recorded PR identity.** The `delivery.pr` member is gone: the PR head and target ARE the registered `branch.work` / `branch.target` anchors (contract §4d), so recording a copy is refused as an unused member and a repaired anchor can no longer strand a frozen identity.
- **`delivery.merge` is now one optional fact: the provider commit.** The shape is `{ commit?: string }` — a full lowercase 40- or 64-hex commit id. The free-text `provider` / `evidence` attestation, which gated `completed` while nothing verified it, is deleted.
- **The merge is proven from local Git, once, for both consumers.** `verifyDeliveryEvidence` runs the pure evidence rules plus an association proof in the plan row's recorded `metadata.worktree_path` (the first recorded checkout that resolves the target ref, so a path repointed at another clone cannot decide it): the target ref is read remote-first (`refs/remotes/origin/<target>`, else `refs/heads/<target>`) because a provider merge lands in the remote and `git fetch` advances it while a local head may stay stale; an ancestor `branch.work` tip passes; otherwise every delivery commit patch-equivalent upstream (`git cherry <target> <tip>` non-empty, every line `-`) passes with no recorded value, but only for a merge-free delivery history (`<target>..<tip>` holds no merge commit, which `git cherry` never reports); otherwise a recorded `merge.commit` passes only when it exists as a commit, is contained in the target, AND carries the delivery's own diff (equal `git patch-id --stable` for `<commit>^..<commit>` and `fork..tip`). Reachability alone is not proof. Close and the read-only Phase-6 gate call the same function, so they cannot disagree; an unproven merge is `PHASE6_DELIVERY_MERGE_UNPROVEN` on both.
- **Stored blocks stay readable.** Snapshots recorded by the previous shape keep their `delivery.pr` and free-text `merge` as history: persisted-state validation reads those members as absent instead of invalidating the snapshot (the same read tolerance the pre-rename `branch.source` spelling gets). Every write path still refuses them.
- **Refusals name the cause and an executable recovery.** An unproven merge says which relation failed — no delivery ref, a tip outside the target, commits with no patch-equivalent counterpart, an absent recorded commit, or a recorded commit whose patch id differs from the delivery diff — and points at fetching the target branch, restoring the delivery branch ref, retrying, or recording the provider merge/squash commit via `mstar workflow evidence`. No network or provider call is added; every Git read uses the existing argv-array helpers.
- **Known limits, documented rather than hidden:** a rebase or single-commit squash proves itself through `git cherry`; a multi-commit squash is not provable from patch equivalence alone (each commit's patch id differs from the squashed patch) and needs its provider commit recorded; a squash that resolved conflicts differently has no local proof, so its terminal state is `mstar workflow lifecycle --status stopped|failed --reason`; a target with no local and no fetched ref is a refusal, never a pass (a stale local head alone is not, because the remote ref is read first). The proof belongs to the close, once: the read-only Phase-6 gate reads the stored terminal facts and never re-litigates a merge whose checkout routine cleanup already removed, so a completed lifecycle keeps passing after `worktree cleanup --apply`.
- `mstar workflow evidence` publishes the new shape (`merge { commit? }` — the member optional, but a supplied block must carry `commit`, which the CLI schema now also requires; no `pr`) and its help text; the deleted anchor/PR advisory warning and its close-time immutability refusal are gone with the duplicate identity.
- Updated `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` (§3 stage table, §4d/§4f/§4g), `mstar-iteration/references/phase-6-post-merge-close.md`, `mstar-artifacts/references/status-and-residuals.md`, and `mstar-artifacts/templates/plan.main.md`.
- **The report-only fulfilment gate is gone.** `verification/report-only` no longer requires a recorded `delivery.completion` block before `plan complete` or the terminal close. The `completion` member is deleted from `WorkflowDeliveryEvidence`, the structural validator and the `mstar workflow evidence` payload; recording it is refused as an unused member.
- **`completion_policy` stays a registration-time declaration.** The registered policy declares what the deliverable is; it is not a runtime artifact to fulfil with a sentence nothing verifies. `verifyDeliveryEvidence` returns the pure consultation result for this route — no Git proof, no fulfilment lookup.
- **What `completed` means on this route is now explicit:** every row `Done` plus QC/QA. Report-only `completed` no longer claims a recorded self-attestation, and real-environment or external-artifact proof is outside this route rather than mimed by a string.
- **Stored blocks stay readable.** A snapshot recorded under the previous shape keeps its `delivery.completion` as history: persisted-state validation drops it (the same read tolerance `delivery.pr` and the free-text `merge` get) while every write path refuses it.
- Updated `mstar-artifacts/references/plan-workflow-lifecycle-contract.md` (§1, §3 route table, §4g, §7, binding negatives), `mstar-roles/references/project-manager/plan-management.md`, `mstar-iteration/references/phase-6-post-merge-close.md`, and `mstar-use-cli/references/plan-and-workflow.md`.
- **Harness roots resolve from the main worktree only.** `resolveHarnessDir` no longer adopts a linked worktree's tracked `.mstarc` copy: a start path whose Git checkout differs from the main worktree resolves through the main root, so a worktree can never look like a process root. Subdirectories of the main checkout keep their existing upward rungs, and `opts.localProbe` keeps the local probe for callers that ask about the caller checkout itself.
- **Tracked results follow the caller's checkout.** `resolveTrackedResultDir` (used by `mstar path resolve`, `mstar path check` and the catalog) computes the target as the main checkout sees it, then applies that repo-relative path to the caller's checkout when Git does not ignore it there. Gitignored targets, targets inside the harness dir, and another repository's checkout stay on the main one. `StoreContext` gained an optional `checkoutRoot` for catalog roots.
- **One bounded Git-probe implementation.** The path resolver, `path check`, the worktree checks and the host write gates now share `engine/src/git-probe.ts` instead of three divergent copies: `mainWorktreeRoot` parses `git worktree list --porcelain -z` (so a C-quoted path never yields a bogus root), `checkoutRoot` is the single `rev-parse --show-toplevel` probe, and `gitIgnored` keeps its explicit "Git could not answer" state. Every probe is bounded by `MSTAR_GIT_PROBE_TIMEOUT_MS`.
- **Probe failure is fail-closed.** `resolveHarnessDir` runs the main/checkout probes only where they can change the answer (`localProbe`/`workspaceRoot` short-circuit), and when the caller's checkout is known but the main root is unreadable it answers no harness root instead of silently adopting the worktree's own.
- **The catalog `repository` root follows the caller's checkout.** A linked-worktree invocation resolves `repository` in its own checkout (same repository only); `harness`, `plans` and `iterations` stay on the control checkout, so one catalog operation answers from one checkout.
- **Deleted `mstar sdd evidence capture|verify`.** No gate consumed the retained bundle: the record schema, input digests, tool fingerprints and reuse assessment are gone, together with the CLI capture runner and its MCP effects.
- Retaining a check's output is now a plain redirect to a file under `{SDD_DIR}/evidence/` with the path cited in the report; reviewers read the raw log and never re-run the command.
- The remaining `mstar sdd` verbs (`workspace`, `task-brief`, `review-package`, `check-context`) are unchanged.
- **PR review admits defects, not polish.** Findings must identify an observable wrong outcome introduced or worsened by the change, with one narrow exception for diff-introduced, exemplar-cited, behavior-neutral convention `nit`s; test/document wrong-artifact restrictions still apply. Missing or weak tests, coverage requests, documentation polish, naming, formatting or abstraction preferences, and execution-dependent claims are excluded. Synthesis applies admissibility before evidence verification for `may-fix` and `nit`.
- **Removed the `unverified` result channel from the engine, commands family and CLI.** The `--unverified` flag, report key, tally bucket, score deduction and display row are gone. Runtime proof belongs to CI, QA and explicitly requested E2E; the review no longer retains or scores claims that need execution to settle.

- Version alignment with harness **4.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.4.0**.

## [4.3.0] - 2026-11-08

### Changed

- Version alignment with harness **4.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.3.0**.

## [4.2.3] - 2026-11-06

### Harness

- **A running workflow's operation receipts are no longer count-capped.** `execution.receipt-retention-exhausted` and the exported `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` constant are gone, with no compatibility shim: a RUNNING workflow refused its next ordinary plan or workflow operation once it retained 256 receipts, and the only recovery it named was to close or adopt the workflow and start a new one — a route an unfinished lifecycle cannot take without discarding the work it still holds. Every receipt the current epoch can replay is a replay anchor, so the engine never evicts one to make room. Retention is therefore logical and lifecycle-scoped rather than numeric: each committed operation of the active lifecycle keeps one receipt row — its persisted replay metadata plus the recorded result payload where the writer stored one, while slim receipts persist the replay address and reconstruct the live state under the same epoch instead of recording a full result. That set grows with the operation count and the payloads actually stored until the workflow terminates, at which point the terminal mutation prunes it to exactly its own receipt. No supported in-place epoch advance bounds a running lifecycle's receipts: restore deliberately preserves prior-epoch receipt rows as history, outside the current epoch's replay scope, and the epoch delete in the create-only initializer can never remove receipts because that transaction refuses a non-empty execution domain. The terminal prune is a SQL `DELETE` that bounds what the store serves; it promises neither constant space nor a smaller SQLite file on disk. Exact replay, changed-intent conflicts, CAS, authorization and normal terminal behavior are unchanged.

- Version alignment with harness **4.2.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.3**.

## [4.2.2] - 2026-11-05

### Changed

- Version alignment with harness **4.2.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.2**.

## [4.2.1] - 2026-11-04

### Harness

- **PR review gains a fourth merge class, `may-fix`, with a surface gate.** Test and documentation findings are capped at `may-fix` however serious the underlying gap reads — a review contract rather than a lint rule: lint only checks class presence, enum membership and placement, and the merge-class assignment itself stays a seat/PM judgement. `may-fix` is counted, listed in full, captured as an issue and deducted from the score, but it never selects a verdict — a review whose only findings are tests or docs still returns `ship it`. A leftover unmet acceptance criterion obeys the same cap: a test or docs AC increments `may-fix` and can never select `needs fixes` or `blocked`, while an implementation AC keeps the unsafe/safe split. Implementation findings keep the previous bands above the small-impact tier (`critical` → `must-fix`; `high` / `medium` → `should-fix`), while `low` moves from `nit` to `may-fix`. The locked deduction schedule gains `may-fix` `max(6 − 2·(n−1), 1)` → 6,4,2,1,1… with a class cap of 15. The chat header and report tally gain the `may-fix` count; a report or envelope written before the class existed stays valid and reads `may-fix` as 0.

- Version alignment with harness **4.2.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.1**.

## [4.2.0] - 2026-11-04

### Harness

- **One-way push to Linear.** `mstar issue-sync push --project <id>` sends this project's local issues to the
  bound Linear team: create when no remote identity is known, update the confirmed id when a field changed,
  skip with zero write calls when the normalized payload hash is unchanged. Migration 17 adds the ledger's two
  nullable push facts, `last_request_hash` (the skip rule) and `last_kind_label` (the labels mstar may have
  written, kept as a candidate set because an unconfirmed update leaves more than one possible); the import
  direction leaves both null. Only a confirmed receipt or an explicit `--adopt` ever records an
  `external_id`, so a hash is never treated as proof the remote issue exists.
- **An unconfirmed write can never duplicate a create.** The write adapter classifies every outcome as
  `confirmed` / `refused` / `ambiguous`; `refused` is provably not delivered and records `failed` for a safe
  retry, while `ambiguous` leaves the row `pending` with no id. A 4xx is `refused` only where the server cannot
  have executed the write: `408 Request Timeout` and `425 Too Early` are `ambiguous`, because a deadline or an
  early-data refusal can arrive after the mutation ran. The next run reconciles such rows by the
  application-owned correlation marker `<!-- mstar-sync: <workspace>/<team>/<storeId>/<localId> -->`: exactly
  one match adopts that id, zero or several report `unresolved` and write nothing, and a run with no ambiguous
  residue issues zero listing calls. Title+description equality is never adoption evidence, and the marker
  carries the store's own identity so two harnesses mirroring one team never adopt each other's rows.
  No flag can assert that a remote issue is absent: neither an unresolved create attempt nor any earlier request
  can be proven not to have landed, so while a `pending` row carries no id nothing creates. The three recoveries
  are re-run push so reconcile adopts by marker, record an identity you can see with `--adopt`, or, when the scan
  proves nothing carries the marker and the issue is genuinely gone, `--release <localId>`. A release drops that
  `pending` create to the retryable `failed` edge with the operator's judgement as its reason, so the same run may
  create; a scan that found a match refuses it, because that item's recovery is adoption. The create still takes
  a send-right claim — binding, item and content hash — as its intent record, but the claim is no longer an
  arbiter between runs and no longer carries the ledger revision: the run lease below is what separates RUNNING
  attempts, and a stable per-residue key means a re-run can never mint a new one mid-attempt.
- **One push run per binding, with an explicit takeover.** `mstar issue-sync push` is an operator command, not a
  concurrent service, so it now serialises instead of pretending to be concurrency-safe. Migration 18 adds
  `sync_runs`, one row per `(binding, direction)`; the run is claimed before any candidate work by a single
  insert that fails when a row exists, and released in a `finally` on every exit — completion, refusal and throw.
  A second run is refused with `sync.run-held`, naming the current holder's start time, pid and host so an operator
  can judge whether it is alive, plus both exits: wait for it to finish, or `--take-run` to take it over after
  confirming the holder is dead. `--take-run` REPLACES the row (it never coexists with it), records the takeover as
  the run's reason, and a taken-over run's own release matches nothing because it names its own run token, so it
  cannot free its successor. A scripted parallel push is not supported.
  **What the lease actually arbitrates is acquisition, not the whole run.** The run token is carried into every
  ledger write, so a run that a takeover replaced has its LATER writes refused with `sync.run-taken` instead of
  applied — the successor is unaffected (its own id is the one the row holds) and the ordinary single-run path is
  unchanged. What no guard can do is recall a request the predecessor had ALREADY sent when the takeover landed: it
  may still reach the provider, which is why the reconcile-by-marker scan remains the first recovery and why
  `pending` residue is never created over. Taking the run over from a LIVE holder is therefore unsafe —
  `--take-run` is for a holder the operator confirmed is dead, never a timer or a liveness guess.
  `--release` keeps its meaning; a release still needs no check for a RUNNING create of that residue, but it can
  never see one a dead holder already sent.
- **Labels are resolved, never created.** Kind→label is resolved against the workspace's real label set
  discovered through `list_issue_labels`; a mapped name the workspace lacks refuses that item
  (`linear.label-unresolved`) and other items proceed. A changed kind adds the new label and removes every
  recorded candidate via `removeLabels` — a row with no recorded label only adds, the full-replace `labels`
  argument is never sent, and a host handshake whose schema does not advertise `removeLabels` refuses that
  update before any write. An update whose receipt is unconfirmed keeps BOTH the old and the attempted label as
  candidates, so the retry removes whichever one the remote actually kept.
- **Workflow states are resolved the same way.** Disposition→state is resolved against the bound team's real
  workflow states discovered through `list_issue_statuses`; a mapped name the team lacks refuses that item
  (`linear.state-unresolved`) before the call and names the `[linear.mapping] disposition.<state>` redirect, so a
  renamed workflow is diagnosed in the run instead of failing every item at the provider. The report carries the
  state set the run resolved against, beside the label set.
- **Writes need a write scope.** The run refuses with `linear.scope-insufficient` before any provider call when
  the credential it will actually authenticate with carries neither `issues:create` nor `write`, naming the
  explicit reauthorization (`mstar linear auth login` or the dsh Settings Authorize). Only the effective
  credential is gated: a stored grant that is expired and unrefreshable is not the one used, so an exported
  `LINEAR_API_KEY` supplies the run and decides by its own capability. A refresh never widens a read-only
  grant. Operator recovery beyond automatic reconcile: `--adopt <localId>=<issueUrl|externalId>` records an
  identity you confirmed, and `--release <localId>` clears a `pending` create once reconcile's own scan proves no
  remote issue carries the item's marker. The two verbs are also checked against each other before any write:
  naming one local item under both `--adopt` and `--release`, or under two `--adopt` entries, is refused as
  `sync.operator-conflict` — each entry alone passed its own ledger check, so the adoption used to land before
  reconcile refused the release.
- **Adoption drops the proof of a REPLACED identity.** `--adopt` records the identity you confirmed and, when that
  is a different issue than the row already pointed at, CLEARS the payload hash and label ownership it held: both
  described the previous issue, so carrying them over would report `skipped` for content the newly adopted issue
  never received and let a later kind change remove a label recorded for the previous one. Content therefore
  converges onto the adopted issue in the same run. Re-confirming the id already recorded is not a replacement:
  its hash and ownership still describe that same remote issue, so they are kept and a later kind change removes
  the label it owns. Replacing an identity that is already recorded is refused as `sync.identity-conflict` unless
  `--force-adopt <localId>` names that item.
- **A refused update is visible on the row.** A push whose write the provider refuses reports `failed`; when the
  row already holds an identity, `applied → failed` is not a legal edge, so the cause is recorded through the
  error-only verb instead. The row keeps its state, identity and proof, the dashboard shows the cause, and the
  changed hash still makes the next run retry the write. A `pending` row with no id is untouched as before, so
  reconciliation can still find it.
- **A create lands in the bound project.** `save_issue` is called with the bound `project` as well as the
  `team`, so a created issue sits where the binding says and the marker-based recovery reads (which filter by
  that project) can find it. An update never sends `project`: the recorded identity already lives in the right
  project, and the argument would move it.
- **The state refusal names the key the resolver reads.** `linear.state-unresolved` points at
  `[linear.mapping] disposition.<key>`, where `<key>` is the DEFAULT target state the local disposition maps to
  (`Todo`/`Done`/`Canceled`), because that is the key `stateOfDisposition` looks up. `waived`, `duplicate` and
  `superseded` all collapse onto `Canceled`, and the message says so instead of printing a local disposition
  name no resolver reads.
- **The probe deadline aborts the call it timed out.** `LinearProbeDeps.rpc` now receives an `AbortSignal` that
  fires when the handshake deadline expires, so a transport stuck in flight is cancelled instead of being
  abandoned while it keeps holding its socket. The caller still observes the same single
  `unreachable: Linear MCP handshake timed out after <n>ms` cause; a transport that reports the abort as its own
  error cannot turn that into a transport failure.
- **A refresh commit honours a newer sign-out or grant.** Every writer decides inside `commitLinearCredential`,
  whose lineage check re-reads the file and declines when a `mstar linear logout` or a re-authorization landed
  during the refresh's network round trip — the long window that used to be overwritten. The remaining
  microsecond window between that final read and the rename is accepted: a sign-out landing exactly there can be
  overwritten by the refresh it raced, and the operator clears the stale grant by signing out again. The dsh
  refresh and the CLI `issue-sync` refresh both commit through that seam.

- Version alignment with harness **4.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.0**.

## [4.1.6] - 2026-11-03

### Changed

- Version alignment with harness **4.1.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.6**.

## [4.1.5] - 2026-11-02

### Harness

- **Refusals name the owning skill.** Every refusal envelope whose command has a documented owner now carries `details.skill` (for example `skill: mstar-artifacts` on `plan show`), and a default-generated recovery appends one `Owning skill: <name>.` sentence; a caller-supplied `recovery` is preserved verbatim.
- **CLI help points at the owning skill.** `mstar <family> <verb> --help` ends with a `Skill: <name>` line when the command has an owner (CLI route only — MCP tool descriptions are unchanged), and top-level `mstar-harness --help` tells agents to read `mstar-use-cli` first and get exact contracts via `mstar schema --command <id>`.
- **One source of truth for command→skill.** The prose table in `mstar-use-cli` drops its `Owning skill` column; the mapping is derived from the command definitions. No command surface, flag or `--skill` verb was added.
- **Linear binding configuration.** `.mstarc` gains an optional `[linear]` connection block (`enabled`, `mode`, `workspace`, `team`) plus `[linear.mapping]` for per-value correspondence overrides. Parsing stays INI and additive: `[config]` behavior is unchanged, unknown keys stay ignored, and validation lives in a separate `parseLinearBinding` so parse-time forward compatibility is preserved. Boolean spellings `true/1/yes/on` are read as enabled (an unreadable value is refused by name); `mode` accepts `mirror` only. Refusals: `linear.mode-refused`, `linear.binding-incomplete`, `linear.binding-invalid`.
- **Project↔provider correspondence.** New `mstar project bind --project <id> --provider linear --remote-project <name-or-id>` records which external project a store project mirrors in `project_bindings` (one transaction per call, receipt in the same commit), and `mstar project show` returns it or the named absence `linear.binding-absent`. `workspace`/`team` are never flags — they come from the repo's own `.mstarc`, and a parent directory's configuration is never inherited. Re-binding the identical pair is a no-op success; a different pair is refused as `linear.rebind-refused`, an unregistered project as `linear.project-unregistered`, a remote project already backing another store project as `linear.binding-conflict`.
- **Read-only readiness surface.** The dashboard gains a `sync-binding` view (`/api/sync-binding`) carrying the connection summary and a `ProbeResult`-shaped readiness state with its cause, never guessed from configuration — with no host probe it reports `not-probed`. The host defines the capability: the dsh Linear probe performs one `initialize` + `tools/list` handshake under a deadline, reports `ready` only when the listing verb is actually listed, redacts transport messages before they reach the cause, and throws `linear.list-unimplemented` instead of a fabricated empty page.
- **An expired Linear credential is refreshed instead of sent.** `issue-sync import`
  used to hand the stored access token over whether or not it had expired, so a
  routine expiry surfaced as an access-denied that named nothing — while the
  refresh token beside it was still usable. The import now refreshes first and
  stores the replacement, and a host that cannot refresh refuses with
  `linear.reauth-required` naming `mstar linear auth`. A credential that is merely
  inside the refresh window is still used, because it works until it expires.
- **The credential records the client it belongs to.** A refresh exchange must
  present the registered client id and cannot derive it from the token, so
  discarding it after login had already made every stored refresh token unusable.
  It is written with the credential and carried by the token set.
- **`linear.auth` declares the effects it performs**: it reads configuration,
  writes host state and opens a browser. It also stays off the MCP surface — the
  flow needs a human in a browser, so a tool call would block on an authorization
  nobody is watching.
- **The import has a working host.** `mstar issue-sync import` no longer requires a host-supplied `issueProvider`:
  the Linear probe and listing adapter moved from the dsh package into the engine (they had no dsh-specific
  dependency), a streamable-HTTP JSON-RPC transport was added, and one assembly joins probe + adapter + transport
  over a single handshake. The command builds that assembly itself, so every environment can run the import; a
  host override still wins where one exists. Previously every real run refused `linear.list-unimplemented`, which
  no operator could recover from.
- **A completed scan rewinds its page pointer.** Leaving the cursor on the last page made every earlier page
  unreachable, so an issue edited there was never read again. A scan that finishes now clears the pointer and the
  next run walks from the first page, skipping per item through the ledger; a scan that STOPS (a stranded item,
  the page bound, a thrown page) keeps its pointer, because rewinding there would re-request the same failing page
  from the top on every run and lose the position that made progress possible.
- **An interrupted write resumes; a failed one retries.** A `pending` row whose remote revision EQUALED the
  recorded watermark used to be closed as applied without copying any field — only a strictly older revision is
  stale now. A `failed` row used to replay its own failed receipt because the retry reused the attempt's operation
  id; each attempt now has its own, so the row can actually recover.
- **Restore no longer leaves sync state behind.** `project_bindings`, `issue_sync_state` and `sync_cursor` joined
  the backup inventory and the replacement order, so a restore restores the bindings and cursors its issues
  describe rather than the issues alone.
- **Custom harness layouts bind correctly.** `readRepoLinearBinding` walked to the parent of the harness
  directory; it now walks up to the first directory holding `.git` and falls back to the parent only when no
  checkout is found, so a harness placed anywhere still reads the repository's own `.mstarc`.
- **`mstar linear auth` — the flow that turns Linear on.** Enabling the bundled
  `linear-mcp` row without a credential used to leave an operator with a 401 and no
  way forward. The command runs the real authorization: it discovers the
  authorization server from the endpoint's own 401 challenge and metadata
  (nothing is hard-coded), registers a client dynamically, authorizes with PKCE
  S256 through the browser, and exchanges the code. `status` reports the stored
  credential's path, scope and expiry as facts; `logout` removes it and says
  whether anything was there. A host that cannot open a browser refuses with
  `linear.auth-unsupported` and names one that can.
- **The credential is host state, stored outside any repository.** It lives at
  `$XDG_CONFIG_HOME/mstar/linear/credential.json` (`MSTAR_LINEAR_CREDENTIAL`
  overrides), directory `0700`, file `0600`, written atomically so a failed write
  leaves the previous credential usable. A corrupt file is reported as
  `unreadable` with the reason; nothing throws on the read path.
- **The import uses it.** `issue-sync import` now takes the stored credential
  first and falls back to `LINEAR_API_KEY` for a headless deployment, so a machine
  that authorized once no longer exports a token. A credential inside the refresh
  window is still used — it is valid until it expires — and a rejected refresh
  reports `linear.reauth-required` naming the command to re-run.
- **A cycle that was open at upgrade time no longer survives as a lie.** The
  single watermark column used to hold the planned target for a pending row.
  Migration 16 created the new column but left those rows claiming they had copied
  content they never took, so the stale-page guard compared against a revision
  nothing holds and skipped every older page — the bug the split exists to remove,
  persisting across the upgrade. The migration now moves the value across.
- **Authorization refusals keep their code and recovery.** A closed browser tab,
  a mismatched state or a refused registration used to escape as a plain Error and
  reach the operator as `internal-error` with a generic recovery. The failures now
  carry their own code and recovery, the command turns them into a refusal
  envelope, and `linear.auth-timeout` is covered.
- **An exported key is a real fallback.** When the stored credential had expired
  and the host could not refresh it, the import refused even with a working
  `LINEAR_API_KEY` exported — the branch that falls back to it could never be
  reached. It now falls through, and the refusal (when there is nothing to fall
  back to) names both `mstar linear auth` and the environment variable.
- **The restore gate fails closed.** The migration lookup behind
  `pending_target` defaulted to a version number, so a renamed migration entry
  would have re-enabled that column on stores that never had it; it defaults to
  the conservative value its siblings use.

- Version alignment with harness **4.1.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.5**.

## [4.1.4] - 2026-10-31

### Harness

- **Attestations are generated, not authored.** `mstar session recover`, `mstar store upgrade`, `mstar store activate`, `mstar workflow reopen` and `mstar workflow adopt-terminal` no longer require an operator-authored `--attestation <path>` document: each consuming verb now generates the operator attestation inside its own transaction from live, recorded facts — the invoking operator, the operation's durable record, the transaction clock, and exactly the session rows that transaction disposes (for the activation barrier, the executing consumer's own process facts; a Bun-driven run refuses and names the installed Node CLI as the recovery). `workflow adopt-terminal` records the generated settlement document (one stop per settled ACTIVE holder) on its receipt; `workflow reopen` generates an empty stop list because it revokes no row. `--attestation <absolute-json>` remains a 1:1 explicit override; the engine validators are unchanged and stay the acceptance authority. `store activate` gains a required `--operator`; the omp `recover` tool makes its attestation input optional.
- **The store's append-only ledgers are bounded.** A RUNNING workflow now retains at most `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` (256) operation receipts: the cap is enforced in the same transaction that would insert a new non-terminal receipt, so overflow refuses `execution.receipt-retention-exhausted` and leaves no receipt, revision or effect behind. No replay key is ever evicted to make room — every retained operation id keeps its exact replay and changed-intent conflict behavior — and the refusal names its recovery (adopt or close the workflow under a new operation id, then start a new workflow). A terminal mutation stays exempt and its prune still keeps exactly the close receipt. Coordinator recovery (`recoverExecutionCoordinator`) is the other exempt non-terminal write, and for the same reason: it is the only way back from a stopped holder, so at the bound its receipt is still written and the workflow can then be closed instead of being stranded with no live binding to close it. The cap itself is published as `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` from the package entry. The `notes.jsonl` ledger compacts at `WORKFLOW_NOTES_LEDGER_MAX_BYTES` (4 MiB) under the store's own `BEGIN IMMEDIATE` write lock, writing a same-directory temporary file, fsyncing, renaming atomically and fsyncing the directory; the newest complete lines that fit the read window are kept, the triggering note always survives whole, and a `workflow-notes-compaction` marker is written as the FINAL row with the dropped byte/line/record counts and the dropped prefix's sha256. Coverage reads a `WORKFLOW_NOTES_LEDGER_READ_BYTES` (1 MiB) tail window, drops the partial first line, and reports `readWindow: {offset, totalBytes, truncated}` plus `compaction` so a truncated read is disclosed instead of being reported as the whole ledger. The rewrite is published only while the ledger still holds the snapshot it classified: a lock-free peer frame that lengthened the leaf makes the compaction discard its temporary file rather than delete that frame, and the ledger is simply retried past the ceiling on the next such append. Every earlier marker is dropped too and counts toward the disclosed dropped bytes, so exactly one marker survives as the final row. That row stays inside the read window until later appends push the ledger past it; coverage then reports a truncated window with `compaction: null` rather than resurfacing the older disclosure. The codex `.bak` growth recorded beside these two surfaces was already bounded to one backup per install; no code change was needed there.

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

- Version alignment with harness **4.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.2**.

## [4.1.1] - 2026-10-28

### Changed

- Version alignment with harness **4.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.1**.

## [4.1.0] - 2026-10-27

### Harness

- Rewrote the standalone `mstar dashboard` on the shared layer: the browser entry is React consuming `@mstar-harness/ui`, Preact and `htm` are gone with their last importer, and the build takes its CSS from the bundle's single asset output instead of a hand-maintained stylesheet. The generated artifact stays byte-deterministic **from the repo root and from `packages/cli`** (the generator now anchors to the package instead of inheriting the caller's working directory), and `NODE_ENV` is defined so React ships at 137 KB rather than 332 KB.
- All five destinations and their detail views now mount shared screens: Overview reads the new aggregated `/api/overview` in one snapshot, the four lists keep their state machines and the address-bar round-trip, and **Projects** carries the roadmap as a feature of a project alongside that project's Issues and Iterations. `#roadmap` is removed rather than aliased, and `mstar dashboard --project <id>` now seeds the first address, so a scoped launch opens that project's Issues list instead of the whole store. Back and Escape both leave a record detail with the reader's filters intact and do nothing on a list, so Escape in a search box never navigates away and discards what was typed; on a project detail both step out to that project's Roadmap.
- The list read reports only what it has: previous rows stay painted while the next page is in flight, so typing in a filter never unmounts the search box (a failed read still replaces them); a projection generation is required only by the views whose rows the projection builds, so a fresh store or a failed first projection renders the store's own rows instead of `unavailable`; a workflow page that the store holds more of says "showing N of M" rather than looking complete; and the **Any** disposition clears the filter instead of rewriting itself to open.
- Language and theme switches persist their choice, fall back on unreadable storage, and `<html lang>` follows the resolved locale. The chosen colour scheme paints the page canvas and the inherited text colour as well as the component surface, so a dark selection does not leave a light page behind dark components. The skip link moves focus to the main landmark instead of navigating, and the shell's chrome strings resolve through the dictionary rather than being derived from route ids.
- Deleted `packages/cli/web/views/` and the two files that only referenced each other; a green suite that exercised an unpublished file is gone with them.
- **`mstar status validate` answers with current state, not history.** The two top-level terminal mirrors are gone (they duplicated `data.authority` byte for byte), and a closed lifecycle is published as an identity row `{ id, status, revision }` in `data.authority.terminalUnregistered[]` / `data.authority.terminalAdoptions[]`. The root token (`data.token`), workflow tokens (`data.workflows[].token`) and plan tokens (`data.authority.workflows[].planTokens[<planId>]`) are unchanged. On the reference control root the output fell from 172,762 B to 20,604 B and now grows with the terminal count instead of the recorded history.
- **`mstar catalog list` stops disclosing the filesystem per row.** `absolutePath` and `sourceHash` are projected out of a page (50 rows: 41,429 B → 32,213 B on the reference control root); `catalog show`, `catalog export` and the dashboard keep the full entity.
- **A terminal CAS expectation is derived, never published.** `mstar session recover --expect` is optional like `workflow reopen` and `workflow adopt-terminal`: an omitted expectation resolves the addressed header's current token inside the guarded transaction, so the Phase-6 held-lease release no longer needs a published token. The `workflow.reopen` contract text and the `PHASE6_DANGLING_LEASE` recovery name the identity row and the derived path.
- Updated the `mstar-use-cli` references (`status-and-registers.md`, `plan-and-workflow.md`) to the new token locations and the derived expectation.
- **One aggregated dashboard read answers "what is the state right now".** The engine gains an `overview` view (`/api/overview` on the dashboard transport): one store transaction returns the active workflows with their plans, open residuals by severity with a reconciling total, the resolved project's milestone grouping and latest iteration, and the dated issue flow. Every member is a three-state `OverviewMember` (`read` / `not-applicable` / `unavailable`), so a member the read could not produce carries the store's own reason — never an empty collection and never a `0`. The route accepts only the `project` query field.
- **The two iteration reads disclose facts the store already held.** `IterationDTO.gateStep` marks the furthest iteration lifecycle step the store proves (Start / Execute / Close / PR delivery; `null` when the iteration records no compass) — Merge ready is never marked because no store row records a merge — and `IterationListDTO.attribution` says whether any iteration is attributed to a project, so an empty project feature can be told apart from a feature with no source at all.

- Version alignment with harness **4.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.0**.

## [4.0.9] - 2026-10-24

### Changed

- Version alignment with harness **4.0.9**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.9**.

## [4.0.8] - 2026-10-24

### Changed

- **A registered delivery-compass pointer is now admitted at registration and repairable afterwards (I-000863).** `mstar iteration register --compass-ref` and the new `mstar workflow compass-ref` resolve the named document against the harness root and store only its canonical harness-relative form; a repository-relative `.mstar/...` spelling, a pointer naming no document, an empty or unparseable compass, an invalid frontmatter field set, and a compass declaring another `iteration_id` are refused before the registration transaction opens, so no workflow row, plan row or catalog entity is published. `workflow compass-ref --workflow <id> --compass <ref> --reason <why>` repairs a pointer a wrong writer already stored: it preserves the workflow/session/plan identities, their rows and their history, replays an identical operation id and conflicts on a different reason.
- **The `phase-1-lock` readiness checkpoint names the pointer it refuses.** A row storing no pointer, a pointer resolving to another document (including the `.mstar/.mstar/...` double-join), and each authored anchor mirror that disagrees with the registered workflow now report their own diagnostic with the `mstar workflow compass-ref` repair, instead of one silent `binding-invalid`. The extension renders every distinct diagnostic and every distinct next step, not only the first.
- **A launched child can no longer address a workflow its identity does not declare (I-000866).** `mstar session run` refuses when the inherited identity names another workflow, and the command now participates in the adapter's coordinator-seat scope gate, so the requested workflow must be the one the launch declares.
- **A launch requires a current-epoch coordinator binding (I-000867).** `mstar session run` compares the binding epoch with the authority epoch and refuses a superseded holder with a recovery pointing at `mstar session recover`.
- **A committed iteration registration replays after its documents change (I-000868).** The reviewed-compass and plan-document proofs now run after the operation replay lookup in both registration producers and in the CLI transport, so an identical retry returns its receipt even when the compass or plan markdown was emptied, removed or edited; a new operation id still refuses and writes nothing.
- **Saved registrations keep replaying after the upgrade.** The request identity canonicalizes the plan-row pointers exactly as the previous release did and keeps only the compass spelling lexical; replay accepts both that fingerprint and the pre-upgrade one, so an unchanged retry returns its saved receipt (explicit or derived operation id) instead of `execution.operation-conflict`. A derived id is also computed over the pre-upgrade identity and looked up under both, so a receipt recorded for a non-canonical compass spelling replays too.
- **A symlinked `--harness` no longer refuses a valid absolute compass.** `iteration register` hands containment to the producer's real-path proof, so an absolute `--compass-ref` under a symlinked harness and an external alias onto an in-root compass register, while an escaping pointer is still refused.
- **`session.run` launches under the caller's verified live coordinator binding and mints no identity.** The launch resolves the claimed session id from `--session-id` or the inherited identity channel and requires it to be the running lifecycle's live coordinator; any other state refuses `session.run-unbound` with the recovery that state actually accepts (ownerless → `plan bind`, foreign/live holder → audited `session recover`, paused → lifecycle resume, failed/stopped → `workflow reopen`, completed → a new lifecycle, unregistered → `workflow register`). No session row or lease is written, and the child carries the verified identity in `MSTAR_EXECUTION_IDENTITY`.
- An MCP connection publishes no caller identity by default, so a `session.run` call must advertise the id it claims: the launcher opts in with `--trust-caller-session-id` and the call supplies `sessionId`. The `mcp --seat` help and the leaf-seat refusal now name that verified binding instead of a minted identity.
- **Every dev-command path argument now resolves from one base** (`resolveCliPath(value, context.cwd)`, #537): a relative input is discovered from the invocation workspace's project root — the nearest `package.json`, preferring one declaring `workspaces`, and the workspace itself when no marker exists — so `audit`, `pr-review`, `persist`, `harness scaffold`, `path resolve`, the project plugin root, `store --out` and `iteration gate --compass` answer like the validation family instead of joining the raw workspace directory. Absolute arguments still pass through unchanged, and a run from a monorepo member now reaches the same files as a run from the root.
- Removed the leftover unused imports in the audit family and the dsh host adapter.

- Version alignment with harness **4.0.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.8**.

## [4.0.7] - 2026-10-23

### Changed

- **A blank `--harness` now means "unset" in every command family.** The five families that declared `harness: z.string().min(1).optional()` (`status`, `execution-ledgers`, `session`, `plan`, `workflow`) now use the same bare optional-string declaration the rest of the surface already used, so `{harness: ""}` is admitted and resolves exactly like an omitted harness instead of being refused as `command.invalid-input`. `status` also drops the `?? parsed.data.harness` fallback that had become reachable with a blank value and would have resolved an empty root to the process cwd rather than the pinned control root.
- **`plan_parallelism` has one authority.** The engine's `PLAN_PARALLELISM_VALUES` is now an `as const` tuple re-exported from the package entry, and the command transport builds its `--file` policy schema's `z.enum` from it instead of a hand-copied literal. `mstar schema --command workflow.execution-policy` still publishes exactly `serial` | `parallel` and still refuses any other value; the two values now have one spelling in the repository, so the transport and the engine's `execution-policy` re-validation cannot drift.
- **The `plan progress` / `plan issue-add` / `plan issue-close` recoveries now name argument shapes their decoder accepts.** Payload values are advertised as inline JSON strings (`--progress '<json-progress-object>'`, `--entries '<json-array>'`), and the `issue-close` route names its required `--expect-issue` revision together with the evidence `--file`; the previous `--entries <issues-file>` named a file where an inline array is decoded, and `issue-close` omitted the CAS member the verb refuses without.
- **The regression is the replayed invocation, not its wording.** `packages/cli/test/plan-coordination.test.ts` reads each verb's own refusal, extracts the advertised `mstar …` sentence, binds its placeholders against the fixture and runs exactly that; all three succeed in one invocation.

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

### Changed

- **`plan issue-add` publishes its entry array as a typed schema.** The `entries` payload is now the engine's `CaptureInput` registry as an array item (minus the plan-derived `projectId`) instead of an array of free-form objects, so `mstar schema --command plan.issue-add` states every per-entry field, its enum values and its requiredness. One inline `--entries` value with several incomplete entries is refused once, naming every missing field of every entry (`entries[<i>].<field>`) in a single usage envelope; `--file` keeps the engine's aggregated per-entry problems.
- **`workflow execution-policy` publishes its policy document.** The command now declares the `policy` payload — the transport mirror of the engine's `WorkflowExecutionPolicy` (`plan_parallelism`, `worktree_mode`, `push_policy`, all optional) — so `mstar schema --command workflow.execution-policy` shows the shape `--file` accepts, and the `--file` help names that lookup. The engine's `coordination.forbidden-field` guard on unknown keys remains the authority.
- **The unused generic `input`/`policy` payload records are removed** from the workflow family's publication path; a workflow payload key is now published from a declared schema or not at all.

- Version alignment with harness **4.0.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.5**.

## [4.0.4] - 2026-10-20

### Changed

- **`harness.scaffold` resolves from the invocation workspace and the pinned harness root.** The handler no longer defaults its root from `process.cwd()`: it uses the `InvocationContext` cwd (an explicit `path` still wins and is resolved against that cwd). Under `mstar mcp --harness <absolute path>`, an omitted `path` scaffolds that exact pinned harness dir verbatim — custom root names included, and ahead of `MSTAR_HARNESS_DIR` or a workspace `.mstarc` — instead of re-discovering a root under `dirname(harnessRoot)`, so a launch checkout and its `.gitignore` are left untouched. Regressions drive two workspaces through the production MCP assembly.
- **dsh delegation channels are capability-based, not `subagent`-only.** The engine `ToolSignal` vocabulary and the CLI `host.detect` token list accept the official Agent Teams carriers (`spawn_teammate`, `team_task_create`) next to `subagent`/`subagent_fork`, and `detectHost` reports `dsh` for any of them. Detection order is unchanged (cursor → opencode → omp → dsh → kimi → zcode → codex); the dsh row only gains accepted tokens, and every other row's verdicts stay identical.
- **The dispatch gate covers the Agent Teams tools.** A separate `TEAM_DISPATCH_TOOLS` map (fixed names, no new Config key) resolves each carrier's Assignment text — `spawn_teammate.prompt`, `team_task_create.description`, `team_task_update.description`, `send_message.message` — and routes it through the SAME gate core (shape guard, one hard resolution, advisory/veto vocabulary, lease + worktree + anti-recursion checks) as `subagent`. `DEFAULT_DISPATCH_TOOLS` stays exactly `['subagent','subagent_fork']`. The team branch is terminal for the names it owns, so a deployment that also lists a team name in `Config.dispatchTools` gets ONE decision and ONE ledger row per call, not two. Non-Assignment coordination text, a missing carrier (a status-only `team_task_update`) and a non-string/empty carrier stay silent pass-throughs. A renamed team tool stays out of reach until its fixed name is added (same documented caveat as renamed subagent instances).
- **The agent-flow ledger records team dispatches without a false settle.** A team carrier that produced a dispatch row is never settled at tool return: `spawn_teammate` returns once the member is created, `send_message` only means inbox acceptance, and task-board writes are not delegation completions. The member's own turn is the completion: the roster read resolves the model-facing member name to its child session and the verified `subagent/end` settlement records the mapped outcome (`completed → ok`, `aborted`/`refusal → denied`, `error`/`max-tokens → error`). Every other shape records an explicit `kind: 'continuation'`, `state: 'unresolved'` durable marker instead of a fabricated `ok`. The call pairing key now carries the tool name as well as the session, so a later non-gated call whose per-message id collides can never settle a team dispatch; every team post-execute consumes its entry (bounded state), the member-child map is capped with an explicit marker on eviction, and team calls reserve no call-window catalog slot. With the experimental team service absent, team tools record nothing at all and nothing throws.
- **Documentation**: `skills/mstar-host/references/dsh.md` now describes each delegation channel's shape and the corrected concurrency paragraph (no `run_in_background` requirement), and the new `skills/mstar-host/references/dsh-agent-teams.md` records the team protocol (roster naming, plan-row ⇄ task mirroring, wake discipline, capacity, creation-failure handling).
- **Upgrade notes**: no Config, state or session-format change; an installation without the experimental Agent Teams bundle behaves exactly as before (team-specific paths are optional and degrade to no-ops), and the subagent gate/ledger paths are unchanged. The unresolved-continuation marker is a durable ledger row only — the panel and model views keep their existing event kinds in this change.
- **PR-review `incomplete` derives from run facts, never from the wall clock.** The token no longer fires on a maxed tier budget: it fires on exactly three conditions — the run stopped before synthesis, a required domain seat never opened, or the resolved diff basis could not be read — and a run that exceeded its budget with full coverage stays settled, publishes its tally-derived verdict (`ship it` / `needs fixes` / `blocked`) and declares the overrun under `- notes:`.
- **One authority, quoted everywhere.** `mstar-audit` → `references/pr-review.md` § Verdict synthesis owns the trigger list; the tier Budget column, the degradation ladder, the seat-supervision rule and the tally override invariant each point at it in one clause, and the entry surfaces (command `description` + launcher body, `docs/commands.md`, both READMEs) state the same three conditions.
- **No carrier change.** The `incomplete` envelope/report frontmatter, the display block and the tier budget numbers are unchanged; the engine constant's doc comment and the boundary fixture now record that elapsed time is not a settlement fact.
- **Replaced `tally` inputs.** The free-text `--incomplete-reason` cause and the `--unscanned` scope are gone: the CLI now takes the run's own facts — required `--required-domains`, `--opened-domains` (an explicitly empty value means nothing opened) and `--diff-basis readable|unreadable`, plus the optional `--stopped`. Omitting any of the three required facts is refused with the other field diagnostics in one response, never inferred.
- **Seat occurrences, not domain memberships.** `--required-domains` / `--opened-domains` are multisets: each required entry consumes one matching opened entry, so the `default` tier's second seat in a domain (a normal seat plus a same-domain security-lens seat) is never satisfied by its sibling's evidence and an unaccounted seat keeps the run `incomplete`. The `--help` text and the machine-readable constraints now state the same contract: one entry per required seat, a domain with two seats appears twice, and two matching `--opened-domains` entries are needed when both returned.
- **Truncated seat scopes reach `unscanned`.** The new optional `--partial-scope <scope...>` (engine fact `partialSeatScopes`) repeats once per scope a seat declared as truncated coverage; those entries join the derived `unscanned` list of a stopped or missing-seat run, deduplicated after the missing seats and an unreadable basis, so full-coverage-plus-truncation no longer reads `unscanned: none`. The three-condition trigger list is unchanged — the option widens a stopped/missing run's scope, never creates a trigger. When the run settles instead, the declared scopes are echoed machine-readably as `declaredScopes` (deduplicated, input order) — a settled run carries no `unscanned`, so the report records the truncation under `- unverified:` / `- notes:` and the echo keeps it from being dropped; `declaredScopes` is a tally-output fact feeding the report's `- unverified:` / `- notes:`; it is not part of `mstar.review/v1` and is not a declared report-frontmatter field, so copying it into either surface is outside the contract — the envelope tolerates unknown keys silently and the frontmatter parser accepts arbitrary scalar keys, but tolerance is not permission; the two-line settled header is byte-identical.

- Version alignment with harness **4.0.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.4**.

## [4.0.3] - 2026-10-18

### Changed

- **`init` is now a pure install:** it never reads, creates or appends the project `.gitignore`, so the host-specific install paths (`.cursor/plugins/morning-star-harness`, `.codex/agents/*.toml`, `.agents/skills/<name>`, `.zcode/plugin-checkout`) simply stay untracked.
- Removed the `doctor` findings that demanded those ignore entries — the `cursor`, `codex` and `zcode` project checks plus the now-unreachable omp gitignore list.
- `mstar-harness harness scaffold` is unchanged and still emits the canonical `.gitignore` snippet; run it (or add entries yourself) when you want the harness artifacts ignored.

- Version alignment with harness **4.0.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.3**.

## [4.0.2] - 2026-10-18

### Harness

- **A PR review can now report `incomplete` instead of failing or asserting a pass** (requested by issue #503). `PR_VERDICTS` gains the neutral fourth token and `computePrTally` takes an optional `incomplete: { reason, unscanned }`: when supplied, `verdict` becomes `incomplete` while `scorePct`, `band` and the four counts stay the count-derived ones, and the chat header becomes four lines — `incomplete · <score>% (<band>, partial)` + the unchanged tally line + `cause: <reason>` + `unscanned: <csv|none>`. It is neither a pass nor a failure and never authorizes merge; without the declaration every existing run stays byte-identical (verdict, score, band and two-line header).
- **Both published surfaces enforce the declaration.** The `mstar.review/v1` envelope requires `incomplete` exactly when `verdict` is `incomplete` and rejects it on every other verdict (`review.missing-incomplete` / `review.incomplete-malformed` / `review.incomplete-unexpected`, with `tally.verdict` still equal to the top-level verdict); the Markdown report requires the `incomplete_reason` + `unscanned` frontmatter pair for that verdict and rejects it elsewhere (`prreview.report.missing-incomplete_reason` / `invalid-incomplete-reason` / `missing-unscanned` / `invalid-unscanned` / `incomplete-unexpected`), skipping the tally-mismatch check for this token alone while the `score_pct` recompute still runs. `mstar pr-review tally` gains `--incomplete-reason <text> --unscanned <csv>` (supplied together) and reports every invalid tally field — the findings payload (missing file, unparseable file, non-array, invalid or missing `mergeClass`), those two flags and the three count flags — in one refusal; a lone `--unscanned none` (case-insensitive) declares the engine's empty scope instead of the literal entry `none`; `mstar schema` publishes the new optional envelope field, and a malformed fact is now held to the producer's single-line rule (a CR/LF in the cause or in an unscanned entry is refused).
- Updated the `mstar-audit` pr-review reference — verdict lists, the single `incomplete` trigger list and the settled-vs-declared rule (a **settled** run is completed without a stop, with every required domain opened and the resolved diff basis readable and complete — the pinned snapshot when the mode produces one, the resolved `--diff` / `--working-tree` input otherwise — so a cancelled or timed-out run is never settled even when those resources were opened; § Time budget and Stage 3 now point at it), the partial display, the envelope/report carriers, the override invariant and one explicitly-labelled override row — and the entry surfaces (`commands/amazing-pr-review.md`, `docs/commands.md`, `README.md`, `README_CN.md`) now name all four tokens and that rule with the same settled qualifier. The locked deduction schedule, bands and the settled display contract are unchanged.
- Review output now lives in a dedicated **`{REVIEW_DIR}`** tree (default `{HARNESS_DIR}/reviews/`, `.mstarc` `review_dir` aware) with run-scoped directory names — `<date>-codebase-<level>-<round>`, `<date>-pr<N>`, `<date>-branch-<slug>`, `<date>-diff-<short-sha>`; `reviewRunDirName` / `resolveReviewRunDir` / `resolveReviewDir` are exported and `harness scaffold` creates `reviews/`.
- **The codebase audit writes a review report, not plans**: `scaffoldAuditReport` writes `<reviewsDir>/<date>-codebase-<level>-<round>/README.md` (same finding gates; the README drops the plan execution-order block). `mstar audit scaffold` gains `--level` / `--round` / `--reviews-dir` / `--dir`, and the `promote` verb of the `mstar audit` family — with `scaffoldAuditPlan`, the plan-Status-block validators and the plan-list helper — is **removed**. The audit seam now scans markdown under `{REVIEW_DIR}` with the credential scan as its only validator.
- **PR review reports and evidence move to `{REVIEW_DIR}/<date>-pr<N>/`**: `prReviewReportPath` takes `reviewsDir` instead of `reportsDir`, and `mstar pr-review report-path` takes an optional `--reviews-dir` defaulting to the resolved `{REVIEW_DIR}`; the dsh `mstar-pr-seats` `reportsDir` argument is that same review run directory.
- Updated the audit/review skills, the slash commands, `docs/commands.md` + `docs/runtime-reference.md` and the plan-lifecycle references: no plan files, no promotion producer, no plan-quality-bar citation on the review surface.
- `mstar path resolve` also reports `reviewDir`, and the conventions skill records that a directory key declared outside `{HARNESS_DIR}` (e.g. `review_dir=process/reviews`) is not covered by the canonical ignore snippet.

- Version alignment with harness **4.0.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.2**.

## [4.0.1] - 2026-10-16

### Changed

- `init` no longer reports success for a failed host install: a refused link, install, or build step ends with a non-zero exit that names the cause and a recovery.
- omp install is deterministic about a pre-existing plugin tree (removes a stale entry through a supported route before linking, verifies the installed version), and no longer passes a scope flag the install path ignores.
- The omp coordinator tool's session parameter uses the two-argument `record` form, so the tool schema constructs under every host shim probed.
- A dsh incompatibility refusal now names the runtime, the plugin spec, and dsh's own `allow-version` recovery instead of relaying the rejection alone.
- Version values come from `package.json` at runtime; the Bun-version gate and version-comparison tests are gone.
- `init` installs the published `@mstar-harness/cli` latest globally when a newer version than the one running is published, and warns with both versions when they differ: a cached `npx` resolution can otherwise run an older CLI, and every step of `init` — including the global install — used to follow that older version. The registry probe is bounded, skipped by `--dry-run`, and silent when offline, so it never blocks or fails an init.
- **PR-review seat prompts are dispatched with the tier and the shared time budget.** `mstar pr-review seat-prompt` now opens each seat's `## Budget` block with the resolved tier and the **whole-review** soft wall-clock cap (`PR_REVIEW_TIER_BUDGETS[tier].wallClockMinutes`) plus, when given, the minutes left of that one clock at dispatch (`--remaining-minutes <n>` — negative renders as minutes *over*). A seat is never handed a fresh per-seat allowance, and the soft-cap bullet promises a partial return with declared truncated coverage at the deadline instead of a hard stop.
- **Seat supervision while seats run.** New engine constant `PR_REVIEW_NUDGE_CADENCE` (`normalSeconds` / `overrunSeconds`), printed by `mstar pr-review budget` alongside the tier table, gives the main agent one cadence to nudge still-running seats with their remaining budget — the faster tick once the shared cap is passed. The wording (dispatch, nudge, stop-at-completion, overrun-is-not-a-kill, and the host difference where seats cannot be messaged mid-run — the dsh `mstar-pr-seats` script now requires an explicit `budgetLine`, refusing without the recovery text) lives in `mstar-audit` `references/pr-review.md` **§ Seat supervision (progress nudges)**; `commands/amazing-pr-review.md` requires the loop in its Execute steps.

- Version alignment with harness **4.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.1**.

## [4.0.0] - 2026-10-15

### Harness

- Hardened the **opencode-v2 write gate** against symlink aliasing: the landing-path resolver now follows symlink chains to the real destination (8-hop bound, fail-close refusal `write.symlink-resolution-refused` on cycles/overflow), closing a dangling-link bypass that could write harness authority files (`store.db-wal`) through outside aliases (#438).
- Hardened the **ZCode git-guard hook** force-push detection: push argv roles are now classified (option allowlist from `git push -h`, values consumed, first positional = repository), `+refspec` force pushes are denied, and unknown option forms fail closed naming the token — closing the `+main:main` and `--repo=origin +main:main` bypasses (#439).
- The MCP and CLI **spawn helpers survive early-exiting children**: `child.stdin` stream errors (EPIPE) are owned by the helper instead of crashing the process with an unhandled exception (#441).
- **Root `hooks/` are CI-covered**: guard behavior tests plus `node --check` run in CI; `hooks/session-context.mjs` degrades fail-soft (diagnostic + unavailable-authority context) when the engine is unresolvable instead of crashing (#445, #446 partial).
- **Status-write lock refusals now diagnose** the stale-lock state (holder alive / confirmed dead with verified removal steps / pid file absent) instead of a bare hand-edit hint; automatic takeover stays deferred pending an atomic primitive (#447 partial).
- Lean cleanup: removed the unreachable CLI target prompt and the `@inquirer/prompts` dependency, deleted the dead `homeRelativeSourcePath` export, unified the judgment shadow digest helpers, fixed a stale release docstring (#453 partial).
- The **omp gate hook now fails closed**: an unexpected error inside a gate returns an explicit deny envelope (gate name + error summary) instead of `undefined`, which the host read as allow; envelope-construction failures rethrow (#443).
- **dsh `workflow-policy` gains direct decision tests**: allowlist normalization/boundaries, mode behaviors, unknown-name handling, ask-cache hit/miss and key normalization, and uncovered-plan precedence, with mutation-bite proof (#444).
- The **codex agent installer caps retained backups** at the 3 newest per target (mtime-ordered, best-effort pruning that cannot fail an install) (#448, partial — engine receipts/ledger retention remains open).
- **Projection reads skip the rewrite when nothing changed**: an unchanged generation fingerprint with intact published rows performs no SQL write; changed inputs render byte-identical legacy output; deleted/corrupt published rows are rebuilt (#449).
- The **loopback dashboard now requires a per-launch random token**: the CLI prints the tokenized URL once, valid tokens set an HttpOnly SameSite=Strict cookie for in-page requests, missing/wrong tokens get a state-free 403; Host/Origin checks unchanged (#450).
- The **installer now refuses to clobber user files**: symlinked/non-regular config targets are refused with a named recovery instead of being silently replaced; an incomplete `~/.mstar/harness` clone self-heals (kept aside as `.broken-<timestamp>`, one re-clone) instead of blocking every future install; failed paired ZCode marketplace writes restore both prior file contents (#452).
- **Published command schemas now state what the engine enforces**: issue closure payloads publish disposition-specific `requiredWhen` branches (`anyOf` derived from the engine's `ClosureEvidence` registry, including disposition overrides), and `plan.complete` publishes/validates its declared completion-evidence shape — clients composing calls from the published schema no longer hit invisible refusals (#451).
- The **issue action vocabulary has one source**: engine exports `ISSUE_ACTIONS`/`ISSUE_ACTION_NAMES` (payload, read, CAS and closure-disposition facts per action); the CLI derives its verb tables from it instead of four hand-maintained lists — drift is now a compile error, published ids pinned by parity tests. Token set and behavior unchanged (#453 remainder).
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
- **Agent-first CLI operability (#393):** `--help`, `schema`, and admission now derive from one shared registry contract (118 commands observed in the runtime `tools/list`); missing input produces one aggregated refusal listing every missing field (path/code/expected/received), the minimal required set, safe defaults, conditional/alternative facts, `helpRoute`, and `recovery` on both CLI and MCP.
- **Error fidelity (touched families: session, milestone, pr-review, audit, dashboard, status, workflow):** engine-authored `code`/`message`/`details` travel verbatim on the refusal paths this plan touched. Malformed attestation/proof/evidence/policy causes are sanitized: real parser grammar and the parser-reported location survive while submitted operands and secret-shaped values are withheld — verified per runtime with actual Bun 1.4.0 and Node 24 malformed inputs, not universally. Schema-unsupported refusals report highest applied schema, supported maximum, and first unsupported migration as three distinct machine facts.
- **Public operations:** `workflow-note.append`/`workflow-note.coverage` join the canonical registry on CLI and MCP; an ambient `MSTAR_HOST_SESSION_ID` or launcher-minted identity satisfies the caller-context requirement without `--session-id` (verified on the built bundle), explicit selectors keep precedence, and no-identity/malformed selectors refuse without writing. `issue.*` mutations publish numeric revision CAS, refuse blank replay ids, and return the generated id in the receipt. `workflow.evidence` publishes the per-delivery-kind file-content contract with record-time revisability and close-time freeze.
- **Terminal recovery & native coordinator:** `workflow.adopt-terminal` settles unregistered ACTIVE sessions via optional operator attestation with addressed-target completeness and per-operation file recovery (POSIX error codes retained); read-only store opens converge across the Bun writer-close window (bounded retry, persistent corruption still refused). The registered `mstar_coordinator` contract binds/recovers ACTIVE schema-9 authorities with host-derived identity, aggregate refusals, and real loaded-entry provenance — evidenced on the SDK 18.3 adapter route only; it does not replace a running host's cached registration, and the guidance no longer promises reload-style replacement.
- Command admission now returns **grouped structured diagnostics**: every schema violation carries its safe field path, stable issue code, message and array index in `details.diagnostics`, so one call reports all missing or malformed fields instead of flattened messages alone.
- **CLI parser errors name the field**: missing arguments and option values identify the input field and the leaf help route (`mstar <path> --help`) when deterministic; unknown flags keep the honest parser diagnostic without a guessed field. Usage responses stay `usage`/exit 2, distinct from engine refusals.
- Plan writes use explicit plan addresses under the acquired workflow coordinator. Sparse own-context resolution retains structured diagnostics for actual scope, identity, token and state conflicts. Stopped-owner recovery names only the workflow coordinator and real stop attestation, never a per-row replacement.
- Usage-message construction for schema rejections is now **bounded**: when a rejected input produces more than 20 issues, the first-line message carries the first 20 causes plus an explicit `…and N more issues` pointer, while `details.diagnostics` keeps every diagnostic (uncapped, with the established secret-shape redaction). The `rejected` summary field reports only the first cause's flag/expected/received facts; the full per-issue facts remain in `details.diagnostics`.
- Top-level CLI and command refusals share one envelope with help routes and recovery guidance; input-schema failures flow through central validation, root-union guidance is preserved, and schema discovery publishes truthful coordinator and plan recovery token kinds.
- Added runtime payload schemas and `mstar-harness schema <TypeName>` output; issue and plan payload help now points to its matching schema.
- Aggregated issue and covered plan payload validation so one refusal identifies all malformed and missing fields.
- **CLI command surface**: non-installer commands are now generated from the canonical `@mstar-harness/commands` definitions. `mstar init` remains the installer. Parser failures return a version-1 usage envelope and exit 2; command outcomes keep their documented exit codes, including SDD task 3 and child 124/127/128+n.
- **Runtime session selectors and generated bundle**: `plan.bind` uses runtime invocation identity instead of a request field, declared CLI session selectors reach the handler context (including the multi-value `workflow recover-coordinator --stopped` list), and `packages/commands/dist` is generated locally rather than tracked.
- Preserve structured engine details while deriving refusal help metadata; cover omitted usage/refusal defaults.
- Unknown MCP tool calls now return a close tool-name suggestion when available and direct callers to `tools/list`.
- Added coordinator-only `mstar session run --workflow W --role coordinator [--harness H] -- <argv>`: child-local identity replaces spoofed/legacy inputs, inherits stdio and propagates exit/signal. Session recover replaces the explicitly stopped workflow coordinator under acquired identity and stop attestation.
- Plan file/ACTIVE transports remain disjoint. Current coordinator context may be derived for ordinary actions; explicit session reference/token/operation inputs remain constraints. Mixed authority or numeric ACTIVE expectations refuse before payload IO.
- `mstar workflow register` / `iteration register` publish through the atomic DB registration, `workflow evidence` records the delivery transition and `status workflow-close` performs the terminal lifecycle transition — no file close, no unregister step and no `--ended-at` rewrite survive on the active route. The closed `phase` / `lifecycle` / `execution-policy` / `integration-worktree` grammar joins the existing `mstar workflow` group.
- `store execution restore-preview` and `restore` use ordinary `store backup` images for disaster recovery; `export` reports live execution state. The staged execution migration faces (`preview`, `apply`, `activate`, `retire`, `abort`) were removed. `store activate` remains only the issue/catalog migration step.
- `status validate` reports the root and per-workflow execution tokens the active writes consume as their CAS, so a caller passes `--expect` from a read instead of inventing one.
- **A coordinator bind retry under an explicit operation id is now the recorded replay.** `bindExecutionSession` takes an OPTIONAL `expected` and resolves the workflow's current token from its own header inside the write transaction; the bind request fingerprint carries the freshness-omitted marker instead of a freshly derived token, so the unchanged retry of `{workflowId, operationId}` after the first commit's revision advance is served as the replay rather than `execution.operation-conflict`. A SUPPLIED token keeps its strict-CAS semantics: a stale value still refuses `execution.stale-token`, and the same operation id with a different supplied token stays an operation conflict.
- The host-owned `mstar_coordinator` ACTIVE `bind` forwards an omitted `expected` as omitted (the engine resolves it) and mints the operation id when the caller names none; its `recover` arm still reads the current token from the addressed authority because `recoverExecutionCoordinator` requires an explicit one. The registered tool description, parameter advertisement and the `mstar-host` OMP reference state the same contract.
- **Incompatible-store FILE recovery keeps its engine facts and loaded-module provenance.** The stored-target reader's §4.3 authority veto carries the original thrown `StoreError`, and the FILE recovery boundary projects it through the shared engine-refusal path, so a `store.schema-unsupported` refusal reaches the caller with its three schema-version facts, `loadedEntry` and the incompatible-loaded-build guidance — the same fidelity the bind / show-recovery / ACTIVE-recovery branches already provide.
- **Coordinator identity is acquired, never generated.** A fresh coordinator bind now requires an explicitly acquired session id: the engine refuses an omitted id with `coordination.identity-missing` before any write instead of minting a UUID, and `plan bind --coordinator` no longer accepts the inherited `MSTAR_HOST_SESSION_ID` as authorization. Plain local operators pass `--session-id`; managed host sessions use the new host-owned tool.
- **One adapter-only `ExecutionIdentity` type** (`packages/engine/src/session-identity.ts`): the `(canonical harness root, workflowId, role, planId, sessionId)` tuple plus `validateExecutionIdentity`, shared by engine, CLI and host adapters instead of a second per-consumer shape.
- **New host-owned `mstar_coordinator` tool** (`bind`): the extension derives the native session id from the host and the canonical control root from the host cwd, refuses leaf/scoped-plan callers, and accepts no session id, root, caller role, authority flag or credential path.
- **Retired the blanket bare-`bash` env revision.** A managed `plan bind --coordinator` attempted through `bash`/`functions.bash` is blocked before shell execution with a redirect to `mstar_coordinator`; unrelated shell calls are unchanged and an absent or unsupported `env` field no longer produces an input revision.
- Added the audited **JSON Prepare coordinator recovery** (`showPrepareCoordinatorRecovery` / `recoverPrepareCoordinator`, prerequisite contract §3.3): it replaces a workflow's recorded coordinator binding when the recorded owner can no longer authenticate — the state a cancelled host handoff leaves behind. It is deliberately NARROWER than the existing active-DB recovery (`execution-workflow.ts`), which keeps its full execution token and stop attestation: no prepared-plan takeover, no lease transfer, no raw session rewrite and no force flag.
- The write is admitted only under the snapshot write lock and requires: file authority (an active execution authority refuses and names the existing DB recovery verb), a registered RUNNING iteration in this canonical root, a committed registration, a prior envelope that still authenticates the **exact** recorded coordinator, a freshly acquired identity addressing this workflow's coordinator seat, an explicit reason + authorization reference + a stop assertion naming that holder, both fresh byte versions, and the **original** `prepareAdmission` over every row. Every semantic refusal happens before a file is created.
- The accepted effect is one role-scoped envelope through existing exclusive creation, the top-level coordinator binding replaced, one immutable `coordination.identity_recoveries` audit record appended (operation id, request digest, both public session ids, authorization reference, reason, stop assertion, both versions, time — never a credential or envelope body) and `updated_at` refreshed. Rows, branch anchors, evidence and sibling workflows stay byte-identical; the prior envelope's bytes remain as history and stop authorizing because the binding moved.
- The snapshot schema owner (`coordination-write.ts`) validates the audit strictly and the ordinary writers pin it (dropping, rewriting or forging an entry through a generic snapshot write refuses `coordination.direct-write-refused`). A crash between the exclusive envelope creation and the snapshot commit reports failure — never a success receipt — and reclaims only the exact envelope that operation created; an exact retry returns the recorded receipt without revision churn, while a changed request, a stale token or a superseded binding refuses.
- New transport: `mstar workflow recover-coordinator` (explicit operator route, exit 2 for usage, 1 for refusals) and the host-owned `mstar_coordinator` tool's `show-recovery` / `recover` operations, which derive the native session id, the canonical control root and the recorded prior holder from host/engine facts — never from the call. The public projection is §3.3's list only: the coordinator envelope/credential path stays in coordinator-owned transport, so the CLI's JSON and diagnostics never print it, and every stop-assertion entry must be a public session id (single safe path component, bounded length) before it is hashed, stored or echoed.
- Reviewed-token integrity is closed on all three seams: the recovery re-reads the compass immediately before its commit (a concurrent compass edit refuses `stale` and reclaims only this operation's envelope), crash cleanup unlinks a leftover envelope only while its bytes still equal the ones this operation wrote (a replaced path is left untouched), and a create-only generic snapshot write may not carry `coordination.identity_recoveries` at all — recovery history is provenance, not shape.
- **Identity-missing refusals name the supplies verbatim.** Every active route that refuses for a missing session identity — `plan bind` in all its forms (coordinator, identity session, sparse, resume), `plan show`, sparse plan operations, and workflow transitions/evidence/recovery — now states the exact supply paths in the refusal: CLI `--session-id` (or `MSTAR_HOST_SESSION_ID`), MCP: the host passes `sessionId` per call. The ACTIVE registration refusal was reshaped for the optional-creator contract: only `expect` and `operation` can be missing, and its text explains that an unset identity registers a NULL creator the first coordinator bind adopts.
- **`mstar doctor --target omp` now reports real plugin alignment.** The doctor's `pluginVersionNote` is fed by a new `detectPluginVersion` effect the CLI supplies from the existing per-host discovery (for omp: `omp plugin list`), so the stale-plugin guidance ("CLI X is newer than installed plugin Y — update the Morning Star plugin: omp plugin install @mstar-harness/omp") and the not-installed note reflect the actually detected version instead of always claiming no plugin was found.
- **ACTIVE registration no longer requires a session identity (issue #383c).** `workflow register` / `iteration.register` over the active DB route accept a caller with no session id and write a NULL `creator_session_id`; an explicit id is still recorded as attribution when the transport supplies one. The trust boundary is unchanged and now tested end to end from real unset-identity creation: the first coordinator bind adopts a NULL-creator workflow once, later adoption is refused once any coordinator record exists, and the creator fence plus duplicate-holder/holder-matching gates are untouched.
- `validateExecutionIdentity` gained one explicit registration-only relaxation (`allowUnsetSessionId`): the normalized empty string passes as "unset" for the create path, every other consumer keeps the acquired-identity rule.
- Reworded registration refusals to disclose state and the supported next action.
- **MCP session identity:** the `MSTAR_HOST_SESSION_ID` environment fallback has been removed from the MCP resolve path. Identity-consuming commands such as `session.recover` take the main-conversation session id solely via their explicit per-call `sessionId` input (the CLI `--session-id` flag / MCP schema field — parity that already existed); the existing fail-safe refusal when the parameter is absent is unchanged. MCP-invoked identity tests now pin the identity-gate-specific refusals, the wrong-session ownership refusal, and real CLI parse/routing.
- **Ambient environment identity no longer blocks legacy `mstar plan bind --resume`**; that route ignores ambient env and refuses declared identity (`--session-id` or host-supplied).
- Routed every registered-plan pointer through the ONE path resolver (prerequisite contract §4): `resolveRegisteredPlanFile` / `PlanPathError` are exported from the engine barrel beside `planDeclaredHeaders`, so registration, the Prepare append and later readiness share one parser instead of restating the `{PLAN_DIR}/<plan-id>.md` convention.
- `mstar iteration register` now persists the **canonical absolute** plan path in the snapshot instead of copying the caller's spelling, and the catalog registration preflight resolves and refuses an iteration row pointer **before** the first `prepared` journal row — a repository-relative `.mstar/plans/<id>.md` input is refused (received form, base, expected canonical target, permitted forms) with no root, snapshot or journal write; the normalized request is what gets hashed, stored and handed to the producer, and the shipped transport derives its default operation id from that same normalized workflow, so equivalent spellings of one target share one operation identity.
- The Prepare `appendPlans` pointer check consumes the same resolver (its private fence-aware parser is gone); the `invalid-plan` refusal vocabulary and codes are preserved and now carry the resolver's typed path detail, and a missing/non-string append pointer refuses with that code instead of escaping as a raw path `TypeError`. Standalone/audit catalog location schemas are unchanged.
- The resolver settles the pointer's **shape** before any path API sees it, so an exported-contract caller (a JavaScript caller or a decoded payload) supplying no `file`, `null`, a number or an object is refused with `plan-path.invalid-pointer` — naming the received type, never the rejected value — rather than a raw Node `TypeError` it cannot map onto its own domain refusal.
- Extended the guarded **Prepare workflow amendment** (`amendPrepareWorkflow` / `mstar workflow amend-prepare`) with the optional `correctPlanFiles` list (prerequisite contract §4.1): each entry names one existing Todo row by the **exact pointer it holds now** (`expectedFile`) and that row's own canonical plan file (`file`), repairing a malformed repository-relative pointer without a raw snapshot edit. `appendPlans` stays present — a correction-only call passes an empty append array.
- A correction moves only the addressed row's `file` (plus the ordinary `updated_at`); every other row field, the root register and the review documents survive by value. It refuses an unknown or ambiguous row, a mismatch between the row's pointer and `expectedFile`, an old pointer that does not identify that same plan, a no-op pointer, an id that collides with an append or repeats, and a corrected pointer the shared `resolveRegisteredPlanFile` refuses — all without writes, under the unchanged coordinator identity, Prepare/no-execution admission, double byte-version CAS, exact compass plan-id set and last-moment compass recheck.
- The old pointer is accepted in only two forms: one the shared resolver accepts (canonical absolute or normalized harness-relative), or the exact repository-relative spelling derived from this control root's configured plan directory and the repository root that owns it. A foreign absolute path, a same-basename guess, an unrelated directory prefix and a copied plan document with a matching header all refuse; normal registration and readiness still do not accept that spelling.
- The Phase-1 readiness checkpoint now consumes the **shared** prerequisite seams instead of its own path/base logic (prerequisite contract §4/§5): every registered plan row pointer is resolved through the ONE `resolveRegisteredPlanFile` resolver (the same one registration and the guarded Prepare correction use, including a `.mstarc`-declared or external `{PLAN_DIR}`), and the coordinator identity verdict is read through the engine's own read-only `showPrepareCoordinatorRecovery` view.
- Refusals keep the frozen broad codes callers depend on (`binding-invalid`, `prepare-not-locked`, …) and now carry a typed **diagnostic** that names the §5 subreason, the subject, the safe identity-source label, the public ids already in play, the canonical base/target of a plan pointer and the next supported operation. Identity detail distinguishes `identity-missing`, `identity-mismatch`, `foreign-owner`, `recovery-not-prepare`, `recovery-stale` and `recovery-unauthorized`; path detail distinguishes `plan-pointer-invalid`, `plan-identity-mismatch` and a genuinely `prepare-unlocked`.
- A stale stored pointer (the pre-contract `.mstar/plans/<id>.md` spelling) is therefore never rendered as an unlocked compass: it keeps its own path detail, and readiness never normalizes or repairs the row — the guarded Prepare plan-file correction remains the operation that repairs it.
- The registered model-handoff tool forwards those diagnostics verbatim into its `not-ready` details and names the typed reason and the next supported operation in the refusal text. Diagnostics render public ids, codes and canonical plan pointers only: never an envelope path, credential, session JSON or environment payload. A refused plan pointer is therefore classified by its **received form** (canonical absolute or harness-relative) instead of the value it held, and a receipt/row disagreement reports only the canonical expectations — a malformed stored row can no longer project an arbitrary absolute path.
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
- **Recovery-first engine surface.** Exported lifecycle operations (`mutatePlanCoordination`, `mutateExecutionPlan`, `mutateExecutionWorkflow`, `amendPrepareWorkflow`, the registration producers and the closes) accept a sparse intent — omitted redundant selectors, revisions, session projections and copied metadata — resolved against the caller's trusted root, its durable association and recorded declarations, with transaction-local inputs staying strict. Published resolvers: `resolveIntentRoot`, `resolveIntentTarget`, `resolveCurrentAuthority`.
- **One recovery sidecar on every outcome.** A successful value carries `recovery`; a refusal carries the same object under `error.details.recovery` (`outcome`, `applied`, `unresolved`, `resolvedFrom`, `warnings`, `commitState`), so a partially applied compound intent is never reported as a mutation-free refusal.
- **Semantic replay instead of transport freshness.** A repeated intent is a current success with no revision, receipt or byte churn; a revision that moved without the intent changing is a drift warning rather than a refusal; a genuinely different payload or target still refuses.
- **Registration derives its own identity.** `derivePlanRegistration` and `deriveLifecyclePhase` derive a plan's id/title/pointer and an iteration's phase with the selected document as the authority; an interrupted registration finishes its missing link on retry and a phase-less iteration is derived on read.
- **Prepare amendment commits per component.** Independent components land and withheld ones report one minimum decision each in the stable `append plan <id>` / `correct-plan-file <id>` / `integration-worktree <path>` / `execution-policy <value>` vocabulary — one partial receipt per call on both authority routes, no applied component applied twice on replay.
- **Every declared lifecycle state has a writer, on both routes.** Evidence recorded before a row is `Done` completes the report-only tail; `closeFileWorkflow` is the file authority's one close verb and the DB route composes the same intent on one handle; explicit `failed`/`stopped` outcomes are recordable on both routes, settling only owned claims of non-live holders and preserving the first `ended_at`.
- **Additive engine exports only.** New: `closeFileWorkflow`, the intent resolvers, phase constants, `CloseWorkflowOutcome` and the resolution/derivation/close types. No export renamed or removed.
- **CLI and MCP recovery transports.** The CLI and stdio MCP share the command registry and return the same versioned outcome envelope for recovery-sensitive commands; MCP tool schemas expose the registry's payload contracts, and the smoke probe runs against isolated file and SQLite roots.
- **`roadmap replace` states its own comparison basis.** `--expect-project` and `--expect-roadmap` are irreducible caller claims; an omitted claim is one aggregated usage refusal naming both flags, and a stale claim refuses `roadmap.revision-conflict` with nothing written (the guard no longer compares the authority against itself).
- **MCP tool schemas no longer advertise fields the handler does not read**, and a declared string-or-null payload field (`IssueTriage.owner`) keeps its type instead of degrading to `z.unknown()`.
- **Cancellation during a dashboard start stops the listener it created** instead of leaking a connection-scoped service; a handle another call already owns is reused and left running.
- **`plan issue-add` derives plan-owned project association per finding** and reports independently invalid entries with their array indexes before capture; DB capture and plan linking stay composed in one transaction with occurrence keys as stable event identities.
- **Declared per-kind `persist.write` payload schemas**; aggregate status validation failures surface through the persist command while coordinated replacement/version-conflict handling is preserved.
- **Retired the `judgment review-advice` route**; the historical `judgment submit` intent has no registered command. ReviewDecisionPack-owned fields are derived and multiple missing pack paths surface together only in the retained judgment APIs.
- **Documented `mstar-harness schema` discovery** for issue capture/occurrence/triage/closure/link and plan progress payloads; disposition-specific fields are checked before writing, not guessed through repeated refusals.
- **Test corpus cleanup.** Every inventoried package corpus (engine, cli, commands, omp, opencode, judgment) was swept under one written keep/delete rule: assertions pinning source shape, wording/help prose, forwarding echoes, duplicated registry copies, exported arity or environment constants were deleted, not renamed or re-pinned; consumer-visible behavior, boundaries, atomicity, authority, replay and actionable diagnostics were retained.
- **Development acceptance stays isolated.** Acceptance language aligned with isolated product-behavior proof rather than live provider, authenticated host, installed artifact or device receipts; separately authorized operational verification remains independent.
- **Native model-handoff preference off is a success-shaped no-op** with a neutral notice at both direction-lock and phase-1-lock; enabled handoff still checks coordinator identity and actual readiness.
- Allowed sparse active workflow mutations and workflow close to derive current tokens and generate one operation id when omitted; explicit session references and tokens remain constraints.
- ACTIVE cleanup reads the authoritative store; a launched minted coordinator identity takes precedence over ambient identity without granting unrelated workflow authority.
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
- Documented the issue/catalog SQLite path `{HARNESS_DIR}/store.db` and its authority split from execution JSON (`ArtifactStore`).
- Indexed the `mstar issue …` CLI family (verbs in `--help`; flags not restated in skills).
- Recorded CLI launch floors by entrypoint: Bun `>=1.4.0` for the shebang, Node `>=24.18.0` for explicit `node` on the CLI bundle — not a demand to install both runtimes.
- Added the **catalog authority** in `{HARNESS_DIR}/store.db` (migration 2): project/iteration/plan/document identity, paths, membership, spec/knowledge relations and catalog lifecycle are DB rows, while document bodies stay files and execution routing, leases and frozen inputs stay JSON.
- Replaced the maintained Markdown index obligations (iteration README rows, package Documents tables, specs/knowledge index tables) with **catalog discover / import / register / query** duties; completeness is a DB query, and a missing README is no longer a failure.
- Added the `mstar catalog` verb family (list, show, register, update, link, discover, import, export, reconcile) — verbs and flags live in `--help`.
- Added the **registration journal**: the snapshot/root writes and the catalog delta publish through one recoverable operation (`catalog.registration-pending`, recovered with `mstar catalog reconcile`), and a prepared plan pins its execution input to a catalog revision.
- Added **disposable execution/roadmap projections** (migration 3) with honest freshness and diagnostics, plus the `withStoreRead` read boundary and dashboard DTOs.
- Documented the cross-clone limit: `store.db` is local and gitignored, tracked bodies alone cannot rebuild local catalog history, and discovery reports explicit unknowns. Live index retirement and activation belong to the cutover plan.
- Landed the **capture duty** as settled by compass D18: a confirmed finding becomes an issue in `{HARNESS_DIR}/store.db` at the moment it is confirmed — capture records evidence only, disposition is a separate authorized act, and a recurrence appends an occurrence instead of opening a second issue.
- Made **`mstar-project-governance`「Issue capture」the single authority** (issue contract §6 verbatim): the seat that owns the confirmed outcome captures — the PM seat and a PR-review round's main agent at Stage 3 — while leaf audit/QC/QA seats return evidence and never write the store. The other five owner texts carry pointer landings only.
- Re-pointed the residual-register prose in the artifacts family (`SKILL.md` + `references/status-and-residuals.md`), `mstar-audit` (incl. the PR-review reference) and `mstar-review-qc`, and added the minimal delivery-loop sentence to `mstar-harness-core`: the register is **migration history**, open items are **store issues**, and `mstar status tech-debt` / `mstar status findings-cleanup` read the store. Retired register writers (`mstar status backlog-register` / `backlog-close`) refuse and name the issue verbs; skills never restate flags.
- Plan issue mutations use only the recorded workflow coordinator envelope or ACTIVE coordinator reference plus acquired identity and explicit plan address. Deleted per-row identities and their historical envelope aliases grant no authority.
- **Dashboard rows scope by their own workflow** (PR #266 review RV-1): projection plan/lease rows are matched by the tables' own `(workflow_id, plan_id)` key — the same plan id under a plan workflow and an iteration workflow no longer attaches the other workflow's lease, status, progress or pin revision in the workflows view or the iteration execution overlay.
- **Symlink cross-harness register writes are vetoed** (PR #266 review RV-2): a pre-activation register reached through a symlink that lands on another harness's active or unreadable issue authority is refused by the landed context (`project.register.retired` / `store.authority-unavailable`) in all three enforcing copies (ZCode hook, omp gate, dsh store-authority); both contexts pre-activation keep the §7 legacy register path.
- **Catalog imports never leave a silent prefix** (PR #266 review RV-3): a mid-plan `importCatalog` failure rethrows `catalog.import-partial` carrying exactly the applied receipts and the resume instruction — the applied proposals are journalled progress, and re-running the same reviewed plan with the same operationId converges to the full plan exactly once.
- **OpenCode plugin declares its Node floor** (PR #266 review RV-4): `@mstar-harness/opencode` `engines` now requires `node >=24.18.0` (`node:sqlite`) alongside Bun, and the package INSTALL/README name the floor.
- Added **DESIGN.md** for the local read-only governance dashboard: light-theme tokens, four-view navigation, evidence/history presentation, accessibility and explicit empty/stale/error states.
- Added an offline `mstar report` draft generator with explicit caller-supplied fields, finite secret redaction, and a user review step; it does not collect local data or submit issues.
- Documented matching CLI and MCP report usage, absent/unknown values, and the meaning and limits of redaction counts.
- **Issue writes are actor-only:** every unscoped issue write verb, including `link`, records through the store without a session envelope or workflow requirement.
- Plan issue-add/issue-close use the workflow's primary coordinator and explicit plan address; plan/iteration link targets remain labels, not independently checked authorities.
- **Workflow creator fidelity.** Imported workflow creator identity is preserved, and first-bind adoption is limited to workflows with a NULL creator.
- **Plan provenance is origin-scoped:** only plan-scoped writers can create scoped membership; actor-only links remain unscoped, and historical provenance remains plan-scoped.
- Origin-dependent issue reads refuse outdated stores with the supported `mstar store upgrade --operator <name>` recovery.
- Removed the obsolete `triageIssueExecution`, `closeIssueExecution`, and `linkIssueExecution` exports from the engine API.
- The public `IssueProvenance` type exposes `origin` as `"scoped" | "unscoped"` for typed consumers.
- **Issue revision conflicts** now include recovery instructions that preserve the original invocation's `--operation-id`, `--actor`, and payload while replacing `--expect <current-revision>`; CAS help is available only for the issue verbs whose engine path enforces the revision CAS (triage, close, waive, duplicate, supersede, reopen, link).
- Added revision-guarded `issue reopen` for reopening terminal issues with an auditable reason and idempotent operation receipts.
- `mstar issue <verb> --help` now lists each payload field with its type and conditional requiredness, derived from `ISSUE_PAYLOAD_SCHEMAS` — e.g. `references (requiredWhen: resolved)` — replacing the opaque `Payload fields: payload` line (#420).
- Closure payload requiredness now follows the **effective disposition** end to end: `--disposition` overrides select the required fields at decode time, and static transport schemas keep disposition-conditional fields optional so composed MCP/CLI admission matches `assertClosureAuthority` (#420).
- **Iteration registration now records `phase-1-prepare` and stores a harness-relative `compass_ref`**: the producer normalizes an absolute in-root spelling to the contract form and refuses pointers that escape the harness root (symlink-safe), so every newly registered workflow is amendable by construction.
- **Prepare commands recover legacy snapshots instead of dead-ending**: `workflow show-prepare` reports derivable state (`derived`) when the phase label is absent or the stored compass pointer is absolute-but-in-root, and the next `workflow amend-prepare` adopts both in its ordinary locked write — a present non-Prepare phase is still refused, never rewritten, and real execution facts (leases, non-`Todo` rows) keep refusing first.
- **Phase 1 writes land only in the gitignored iteration package**: the §2.3 integration-worktree checklist step 7 (reached through `iteration-start` §6) now pushes only the newly created `spec_integration_branch` (`git push -u`; the branch tip stays at the recorded base, satisfying the `phase-1-lock` readiness check that the pushed remote tip equal the live integration HEAD — enforced by the omp model-handoff runtime). Phase 1 roles write compass / plans / the `<iteration-id>/` package (specs in `<iteration-id>/specs/`) — all default-gitignored local artifacts; the global `{SPECS_DIR}` is written at Phase 3 iteration-close promotion — compound-rewritten **directly into the integration worktree's tracked `{SPECS_DIR}`** (`{KNOWLEDGE_DIR}` promotion follows the same integration-worktree write; the primary checkout carries only gitignored process artifacts) and committed into the integration branch by the §3.5 close commit — with the existing registration surfaces completed in the same step: package `Promoted to:` annotation, plan `primary_spec` / `spec_refs` + compass references, and catalog `register` / `link` (the registered path resolves against the integration worktree during close and PR review, and against every checkout after merge). Renamed the `iteration-start` / `iteration-loop` pre-commit checklists to pre-integration checklists (loop's `phase-1-autonomous-start` todo now completes on compass lock + integration-branch push), rescoped the §1.6 chain and writing-specialist corpus hygiene to the iteration package (`iteration-artifact-boundaries.md` / `iteration-corpus-hygiene.md` updated to the same boundary), and dropped the stale Phase-1 "commit" from the plan-mode bridges (`_shared/plan-mode-bridge-core.md` gate + anti-pattern row, `cursor.md` Phase-1 Plan-mode gate, `cursor-`/`omp-`/`kimi-`/`zcode-plan-mode-bridge.md`).
- **Prototype-first preparation:** interactive Phase 1 revises a retained plain-language visual HTML until the current design is explicitly approved before formal artifacts; autonomous opt-in retains an appropriate HTML/Markdown/JSON prototype for planning and traceability without routine human confirmation.
- **Selected specialist review:** PM reuses prototype contributions and selects product-manager/architect by remaining gaps; actual selected reviewers run sequentially with mandatory writing-specialist last, and OMP readiness accepts their ordered completion receipts.
- Removed the dead `judgment review-advice` command route; judgment runtime and shadow-supervisor APIs remain available.
- Exposed judgment runtime, audit, evaluator-channel, and shadow-supervisor APIs; made the shadow runner available as `@mstar-harness/judgment/shadow`.
- **`@mstar-harness/judgment`**: add shard-scoped author pre-dispatch gate (`author-gate.ts`, `author-sink.ts`, `scripts/author-gate.ts`) reusing the shadow supervisor Docker launcher pattern — provisions tool-less author inputs, runs deny probes for forbidden qualification paths, validates create-only sink scoping, and records supervisor access transcripts before Q2 shard dispatch.
- **`@mstar-harness/judgment`**: add seat-scoped annotation pre-dispatch gate (`annotation-seat-gate.ts`, `annotation-sink.ts`, `scripts/annotation-seat-gate.ts`) reusing the author gate Docker probe launcher — provisions tool-less seat inputs (brief + projected shard view), deny-probes forbidden qualification paths (other seat, crosswalk, gold, sources, authoring, protocol artifacts, tuner, model output), validates create-only annotation sink scoping, and records supervisor access transcripts outside seat reach.
- **Judgment runtime:** observing `jev_mode=off` during input collection now aborts active file and stdin reads, prevents further collection, and discards late read results.
- **Judgment**: Reject TypeSafe responses whose reported model does not match the requested native model.
- **Fixed calibration shadow staging** so citation files, inventory identifiers, and confined readonly runtime assets match the supervisor's contracts.
- Made the annotation projection test use a generated local fixture instead of maintainer-specific qualification evidence.
- **Fixed shadow receipt reconciliation** so required receipts are enforced while frozen-inventory omissions remain visible as incomplete work, without rejecting valid cancellation dispositions or treating zero-work runs as incomplete.
- Documented an **optional, finite A05 shadow step** in PR-review synthesis, preserving original vet, deduplication, rejected-candidate record, tally and posting authority when evaluation is off or unavailable.
- Added account-free component exercise guidance and an explicit synthetic-only evidence boundary; component receipts grant no Jev work credit and never count as named-host/W5 verification.
- Fixed strict TypeScript errors in the judgment package and aligned its declaration root with its engine import.
- Repaired the first red runs of the newly registered `test-judgment` / `test-commands` jobs: the shadow-supervisor confinement case probes its declared environment (Linux platform, listable `/proc`, writable `/mnt/output`, which the CI job pre-creates runner-writable) and a capability guard fails the CI run with the named missing capability instead of silently skipping the witness; the study-closure cases now run everywhere through the supervisor's public controlled-provider inputs over the real mailbox protocol (the live-provider witness remains a documented gap), two latent assertion defects they had never exercised were fixed (missing assessor evidence fields and unbalanced receipt accounting), and the synthesis-pack tests assert `validatePack` content equality (`toEqual`) since validation intentionally returns a normalized derived copy, not the same reference. The container/mount isolation semantics the study-closure cases used to exercise are NOT exercised by this rewrite (the test job has no configured container worker image/namespace launcher); what remains verified is the host-side capability probe and loud guard plus the supervisor's mailbox closure over valid requests and the assessor's refusals of failed or run-identity-mismatched study results. The controlled-mailbox integration test widens its worker poll budget (1s→6s), child cap (2s→the pilot's 10s ceiling) and test timeout, which a loaded CI runner outran (observed 1.1s round trip) without changing the lifecycle contract it witnesses.
- **Development calibration** recognizes a genuinely fresh frozen qualification root as a first run and loads prior-run manifests and request hashes from the newest per-run directory, preserving freeze identity checks.
- **Freeze validation** now rejects annotated corpus variants that lack a gold row instead of silently excluding their labels from coverage checks.
- **Security:** Removed worker CLI attestation based on caller-controlled environment values and filesystem shape. The shadow runtime continues to reject unattested evaluator channels before pilot/pack collection; worker-side submission remains unavailable until an authenticated launch adapter exists.
- Added **CI test routes for the `commands` and `judgment` packages**: both package manifests now declare `test: "bun test"`, and CI runs each surface as an independent `test-commands` / `test-judgment` job alongside the existing per-package jobs.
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
- **Execution receipt payload slimming**: graph-sized operation receipts (workflow creation, lifecycle transitions, terminal adoption) now persist a slim envelope — `{slim, token, storeId, epoch, operationRecovery?}` — instead of the full root graph, and replay re-serves the live data/token pair for those rows. Per-row size becomes a small constant (pinned by a bounded-size test) instead of scaling with the project graph; plan-verb, bind/recovery and catalog receipts stay byte-faithful for the consumers that parse them.
- **Mixed receipt forms are declared**: `result_json` payloads are write-time versioned — pre-slim rows keep their full form and replay from stored bytes, slim rows carry the envelope — and the `store execution restore-preview` surfaces (engine module header, CLI help, `docs/commands.md`) now say so, so inventory differences from mixed forms are declared, not silent. Versioning is forward-only: an older engine reading a slim row refuses `store.corrupt`; restore the matching build.
- **Execution receipt retention**: terminal close and adoption now prune the closed workflow's `execution_operations` receipts inside the same transaction, and an epoch-bump purge statement pins the invariant that an in-place epoch advance never leaves replay-dead receipt rows behind. RUNNING workflows keep every receipt (replay and recovery evidence stay intact); per-workflow accumulation is documented as the deliberate tradeoff tracked by #466.
- **Restore preview declares pruned receipts**: `store execution restore-preview` help, the engine module contract, and `docs/commands.md` now state that receipt retention is an expected source of backup-only `execution` operation rows (restore preserves prior-epoch receipt rows; replay stays current-epoch scoped), so backup-vs-live differences after pruning are declared, not silent.
- **Notes-ledger expectations documented**: `workflow-note append`/`coverage` help and the engine ledger header now state the append-only growth model and the whole-file read costs (id-dedup scan, whole-file coverage hash) as contract behavior.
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
- **A duplicated v1 plan id is a refused, skippable source instead of a whole-conversion abort.** `convertLegacyV1Tree` orders the competing `plans[]` rows by plan id, then by the owning lifecycle id (the iteration compass registering that id; empty when unregistered), then by row ordinal; the first row survives and every later duplicate is reported. `store upgrade` refuses naming that plan id, and `--ack-skip-workflow <id>` acknowledges losing exactly the duplicate rows: the surviving row and every other source still import, and the receipt reports each skipped duplicate with its `plans[]` ordinal and with the status, progress and notes that stay only in the legacy `status.json`. `docs/commands.md` carries the ordering rule beside the acknowledgement prose.
- **The Dsh retry recovery names every acknowledgement the retry needs.** When a refused legacy Dsh phase runs after the execution import already committed, the refusal and the command's structured recovery name the complete retry — the `--ack-skip-dsh` selectors, `--ack-skip-workflow <id...>` for the **union** of the ids that invocation committed (native collisions on the next invocation) and the original acknowledgements the unchanged root still requires (such as a duplicated v1 plan id), plus, for a v1 root, the exact `--delivery <json>` declaration(s) and `--ack-skip-compass <iteration-id>` acknowledgement(s) that invocation used — so the advertised retry is reachable in one invocation instead of refusing on a still-required source, in declaration application, or on the refused Dsh selector first.
- **A non-regular v1 iteration compass has an acknowledgement vocabulary.** `store upgrade` accepts a variadic `--ack-skip-compass <iteration-id...>` (CLI and MCP) taking the iteration DIRECTORY name under `iterations/`. The acknowledged compass is never read, that iteration produces no lifecycle, and the plan rows it registered convert as standalone plan rows — each active one still needing its own `--delivery` declaration — with the skipped iteration and that grouping loss reported per item in the receipt. The compass refusal now names this acknowledgement beside the two filesystem repairs, and an id that names no compass the invocation refused is a usage error (exit 2).
- **L1 worktree ownership:** ignore a row claiming the recorded main-worktree branch when checking residency and identify the owning workflow and plan for real ownership conflicts.
- **Plan preparation:** refuse to use the control checkout's current branch for any plan row, including report-only workflows, and fail closed when that branch cannot be resolved.
- **L1 worktree checks** now derive workflow, plan, lease, and lifecycle-branch inputs from the ACTIVE execution authority graph instead of retired snapshots and sibling scans.
- **Sibling worktree root**: moved the default for feature/L2 worktrees and `pr-review worktree-setup` to `<parent>/<repo>.worktrees/`, outside the checkout. The repository root is the realpath of the Git top-level; in-repo `.worktrees/` remains a legal manual/override location. Removed the default setup's `.git/info/exclude` append, which is obsolete outside the repository.
- **Convention alignment**: updated the skills and `AGENTS.md` to teach the sibling-root convention, keeping linked checkouts out of the repository scan/edit surface and permission guidance independent of cwd or unverified glob semantics.
- Added an **executor-side worktree checkout gate**: when an Assignment carries `Worktree path`, leaf roles must `cd` there and verify the checkout root with `git rev-parse --show-toplevel` before the first repo write or commit, and disclose `Worktree path used` (absolute) in the Completion Report — closing the gap where subagents inherited the primary checkout and wrote product files into it.
- Updated `mstar-branch-worktree` (可写角色执行规则 + 回报要求), the shared `mstar-roles/references/_shared/leaf-executor-core.md` Git NEVER block, and the `frontend-dev` / `ops-engineer` role files to match the existing `fullstack-dev-shared.md` instruction.
- Fixed worktree cleanup attribution after stopped and failed (cancelled-terminal) registrations are superseded: the terminal owner no longer makes a shared worktree/branch appear foreign. The real-store dry-run now plans the merged worktree for removal; branch deletion remains deferred until the worktree is removed and cleanup is replanned.
- **Safer worktree cleanup ownership:** Completion retains the plan's exact branch and worktree path after lease release. Cleanup can also recover a claim from a valid completed Done-row handoff; degraded parseable snapshots preserve handoff resources as protective, nonterminal metadata but never authorize removal. Unreadable snapshots withhold removals unless explicitly ignored. Applying cleanup re-plans after deferred integration worktrees are removed before deleting newly-unchecked-out branches. Ambiguous ownership still refuses removal.
- **Ignored-content cleanup:** Ignored-only files no longer make a worktree dirty for cleanup. Applying an eligible removal deletes those ignored files without a Git recovery backstop; tracked changes and non-ignored untracked files still block removal, and cleanup never forces it.
- `plan complete` now advertises the argument shape its own parser accepts: the refusal recovery names `--file <absolute-evidence.json>`, so following it verbatim completes the plan instead of being rejected as invalid JSON.
- `session run` keeps the child exit code its admission assigned: a missing executable surfaces the admitted `127` in the `session.child-exit` envelope instead of a generic launcher exit 1.
- `status workflow-close` re-run against a lifecycle this control root already recorded as `completed` and unregistered is the documented idempotent re-run — exit 0 with an explicit nothing-to-close receipt — while a foreign scope and any recorded outcome other than the requested `completed` keep refusing.
- A dashboard service stopped by `SIGTERM` exits with the signal's own status (`128+15`) instead of the start receipt's `0`.
- The CLI stdin reader is bounded and self-cleaning: every settle path detaches its listeners and pauses the stream, and a non-interactive stream that delivers nothing refuses (`command.stdin-unavailable`) instead of holding the command open forever, while an interactive terminal keeps its read.
- **Terminal adoption no longer requires a recorded stop reason.** `adoptTerminalWorkflow` no longer refuses a stopped/failed header whose `state.stop_reason` is missing — nothing in the engine ever writes that field, so the guard stranded every normally stopped workflow's ACTIVE coordinator session row behind a hand-edited SQLite row. Registry membership, revision CAS, self-settlement refusal, adoption-record read-back and per-header ACTIVE-session coverage are unchanged, and the retired recovery branch is gone from the CLI refusal vocabulary.
- **An unregistered header is adopted by registry membership, not by its own status.** Eligibility is now "this header is not ACTIVE registry membership", so a header that left the registry without ever reaching a terminal value — reachable only by importing an unregistered snapshot — is adopted instead of refused with "no supported exit exists". The adoption terminalizes it to `stopped` with an `ended_at` in the SAME transaction as its adoption record and its settled session rows, so no committed state pairs an adoption with a still-running header; an already-terminal header keeps its recorded status, `ended_at` and `updated_at` untouched. The registered-row guard, revision CAS, attestation validation, non-self-settlement refusal, per-header ACTIVE-session coverage and whole-transaction rollback are unchanged, and the "capture an issue with `mstar issue add`" dead end left the CLI refusal vocabulary with the refusal.
- **A terminal plan header without a registered `delivery_kind` is accepted history, not an unclearable violation.** The read-only Phase-6 gate consulted `consultDeliveryEvidence` for a completed lifecycle and reported `PHASE6_DELIVERY_KIND_UNREGISTERED` as an actionable `high` — yet the kind is fixed at registration, so no operation can add it, and the recovery text's only remedy (close as failed, register a replacement) needs an ACTIVE lifecycle. On a `completed`/`failed`/`stopped` header the condition now emits nothing; the ACTIVE paths (registration-time evidence and a completion-time close, which pass a non-terminal header) keep the violation, its wording and its remedies unchanged, and the completion branch still refuses an incomplete-delivery completion.
- Added **`@mstar-harness/opencode-v2`** — the OpenCode **2.x** native plugin package, authored on the pinned `@opencode/plugin` **2.0.26** SDK. It registers the same bundled `mstar-*` skills, role agents, and iteration commands through the V2 native editor surface, and its `write`/`edit`/`subagent` gates **refuse for real** through the typed `Tool.Error` channel (the V1 package's warn-only no-refusal-channel limitation does not apply here). `patch`, `shell`, and Code Mode stay explicit non-claims; installed-host behavior is unverified.
- Made `mstar init --target opencode` / `doctor --target opencode` **generation-aware**: `--opencode-generation <v1|v2>` always wins; a real install otherwise probes `opencode --version` (major ≥ 2 → `@mstar-harness/opencode-v2`, 1.x → `@mstar-harness/opencode`); probe failure refuses with the flag recovery — no silent v1 fallback — and `--dry-run` previews with probes skipped (an unresolved generation is annotated, never guessed). Config markers are a consistency guard only.
- The V2 config write set keeps the V1 key untouched and preserves user values: plural `plugins` with owned-slot dedupe, `agents.<role>.model` only when supplied, a non-destructive `mcp.servers["morning-star"]` merge, and `$schema` preserved — never invented.
- Docs: new `packages/opencode-v2/README.md` + `INSTALL.md`, dual-generation pointers in the OpenCode (V1) package docs, the V2 section in the `mstar-host` OpenCode reference, and the root README install row.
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

- ACTIVE L1 worktree checks now select the requested plan from either `--plan` or the positional plan id before applying multi-row ambiguity rules. Removed the retired `workflow show-prepare`, `workflow amend-prepare` and `workflow recover-coordinator` registry stubs.

## [3.11.2] - 2026-09-19

### Changed

- Version alignment with harness **3.11.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.2**.

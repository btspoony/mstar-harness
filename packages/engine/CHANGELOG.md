# Changelog

All notable changes to the `@mstar-harness/engine` package are documented in this file.

The monorepo root [CHANGELOG.md](../../CHANGELOG.md) summarizes cross-surface releases.

## [Unreleased]

## [7.3.0] - 2027-01-02

### Added

- Added **Slot 6 (`Native Team / Swarm Coordination`)** to the Runtime Capability Protocol (`skills/mstar-host/SKILL.md`, `skills/mstar-host/references/capability-protocol.md`, and the Qoder package projection in `scripts/package-qoder-plugin.ts`), standardizing `activation`, `visibility`, `recursion_control`, and `workspace_ownership` across `dsh`, `kimi`, and `agy`.
- Extended `detectHost` (`packages/engine/src/kernel/host.ts`) to recognize `agy` swarm and workflow signals (`swarm`, `post_message`, `read_board`, `swarm_wait`, `run_workflow`) while preserving row ordering.
- Documented `agy`'s three-primitive split (`invoke_subagent`, `/swarm`, `run_workflow`), `user-swarm-only` opt-in, blind `verifier` isolation, quota/pane non-SSOT traps, and `share`/`branch` worktree rules in `skills/mstar-host/references/hosts/agy.md`; aligned `dsh.md`, `kimi.md`, `skills/orche/references/channel.md` (separating cross-session `mux` carriers from in-session Slot 6 boards without shims), and `skills/mstar-branch-worktree/` (sibling worktrees as recommended default, primary checkout as sole control-root SSOT, deletion only after landing).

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
- Narrowed the **`verify-mstar` covered paths** to the files exercised by its three hermetic journeys and refreshed decision-doc sync pins, so verification drift reflects real surface changes.
- Hardened **`skill-draft` input reads and draft promotion**: reads and writes bind to verified regular-file descriptors, refusing symlinked or non-regular inputs and staged files.
- Extracted shared **PR-review base types** into a dependency-free `prreview-types` module as the single source for verdict, merge-class, scoring-vocabulary, and envelope-tally types.
- Isolated the **`MSTAR_SESSION_IDENTITY`** environment channel in the CLI spawn test harness so ambient leaf identities no longer leak into CLI test suites.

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
- Re-pinned post-squash `sync_commit` pins in `docs/decisions/{goals,autonomy}.md` and `.agents/skills/verify-mstar/{SKILL.md,features/README.md}` to the merged `main` commit.
- Made `decisions.sync-commit-stale` and `repo-skills.sync-commit-stale` non-blocking advisory warnings/markers (exit 0); missing or unreachable `sync_commit` remains a hard violation.
- Fixed `mstar verify record` so packet contamination checks scan only the canonical `## Observations` section after `## Prototype Baseline` instead of the whole packet; packets whose Goal Contract or scope metadata mention diff or verdict markers now record while contaminated or structurally tampered packets still refuse.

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

- **Override invariant in `renderVerdictHead`**: `renderVerdictHead` (and `renderReviewMarkdown`) now requires both `verdict === "ship it"` and `incomplete === undefined` before rendering `Gate <floor> passed`, preventing `needs fixes`, `blocked`, and `incomplete` reviews from displaying a contradictory passing gate label.
- Added optional `gatePassed?: boolean` to `RenderReviewMarkdownOptions` so callers can pass a computed gate decision (for example `evaluateReviewGate(...).pass` incorporating `minConfidence`) while still enforcing the non-blocking verdict invariant.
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

- Version alignment with harness **7.0.0-rc.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **7.0.0-rc.8**.

## [7.0.0-rc.7] - 2026-12-29

### Changed

- Calibrated **Scoring V2** to `scoring-v2.0-beta.4` (preserving persisted `beta.2`/`beta.3` envelope compatibility):
  - Added optional `changedPaths?: readonly string[]` to `ScoringV2Signals` with unified sensitive-surface path detection (`auth`, `security`, `migration`, `schema`, `store`, `hook`, `contract`, `webhook`, `crypto`, `billing`, `secret`, `sql`, `sqlite`, `middleware`) and precedence `sensitiveSurface` > `changedPaths` > findings fallback (only when both are omitted), keeping clean or remediated sensitive-surface PRs at `100` (`applicable: true`). Exported `hasSensitiveChangedPath` and `resolveSensitiveSurface`.
  - Updated `verification_hygiene` so only `ci === "failing"` (`-15`) penalizes delivery score; `ci === "pending"` and `ci === "none"` carry penalty `0` (preserving `checks pending` / `checks not reported` notes and Axis 2 `verifyScore`). Exported `resolveHighRiskUnverified`, limiting automatic `high-risk-unverified` caps to unverified sensitive-surface PRs with failing CI or unresolved security findings.
  - Decoupled unlinked `spec_alignment` (`hasSpec: false`) from Review Confidence via dynamic weight renormalization (removing the fixed `-6` penalty) and updated `renderScoreBreakdown` Notes to display `no linked issue`. Kept `mstar.review/v1` free of a redundant top-level `unmet_ac` key (`synthesizeReview({ unmetAc })` remains the single input).
  - Exported `filterTruncatedScopes` to deterministically strip negative disclaimers (e.g., `"none"`, `"No truncated scopes."`, `"No broad cross-file..."`) before scoring/capping, and tightened `prReviewSeatPrompt` plus `skills/mstar-audit/references/{pr-review,finding-format}.md` so JSON `finding.body` holds only compact `Why` (no nested `**Fix sketch**`, `- **Confidence**`, or `- **Evidence tier**`).
  - Added optional `sinceSha?: string` to `RenderReviewMarkdownOptions` (`renderVerdictHead` renders ``Round N · `<sha7>` · since `<since7>` · Gate <floor>[ passed]``) and a 50-PR calibration replay test verifying 0% false caps.
- **Retire `STRATEGY.md` (clean cut)**: deleted `skills/mstar-knowledge/references/strategy-document.md`, removed its entry from `scripts/skill-budgets.manifest.json` (removal only), removed `lintStrategySections` and the `strategy` lint type from `@mstar-harness/engine` and `@mstar-harness/commands`, and updated active skill/doc pointers to `.agents/skills/{design-principles,project-goals}/SKILL.md`.
- **Opt-in Project Decision OS compass skills (`T1`)**: added `renderDesignPrinciplesSkill` / `seedDesignPrinciplesSkill` and `renderProjectGoalsSkill` / `seedProjectGoalsSkill` (symlink-refusing, zero-CLI, `<= 1 page`) wired through opt-in `mstar harness init --compass` (plain `harness init` stays unchanged); extended `mstar lint --type repo-skills` to validate `design-principles` and `project-goals` with a non-blocking `repo-skills.compass-length-advisory` above 80 lines; dogfooded both skills in this repo and refreshed the root `AGENTS.md` marker block via `mstar harness sync-agents --apply`.
- **Empirical 3-check framing**: updated `mstar-wish` and `mstar-prepare` Step 1 to consult `.agents/skills/{design-principles,project-goals}/SKILL.md` when present for principle tie-breakers, subsystem guardrails, and 1 cheapest read-only probe (deferred heavy `T2` eval runner).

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

### Changed

- **Scoring V2 single delivery score:** the Gate Card head and metadata line now print only the single `0–100` delivery score (`## <emoji> Verdict: \`<token>\` · <scorePct> / 100`, `Round N · \`<sha7>\` · Gate <floor>[ passed]`); the side-by-side confidence percentage and meta confidence segment are removed while `confidence`, `confidenceTitleTier`, `readTallyConfidence`, and `evaluateReviewGate` stay exported and unchanged.
- **Soft sufficiency caps instead of `score × confidence`:** `computeDeliveryScore` caps the delivery score at `85` (`quick-depth`, `truncated-scopes`, `context-incomplete`, `partial-seat-coverage`) or `80` (`high-risk-unverified`, `incomplete-verdict`) via the exported `DELIVERY_SUFFICIENCY_CAP_CEILINGS`, fills `DeliveryScoreResult.caps` in canonical `SCORING_V2_CAP_CODES` order, and recomputes `band`; `synthesizeReview` merges delivery and confidence caps while keeping the `mstar.review/v1` envelope backward compatible (zero D1 migration).
- **Versioned rules and collapsed `Score breakdown`:** `SCORING_V2_SCORE_VERSION` bumps to `scoring-v2.0-beta.3` so stored scores identify the delivery-cap rules (schema stays `mstar.review/v1`); the breakdown keeps the four-dimension table, review confidence, calibration status, and confidence limits, and adds a short `Delivery score cap: <ceiling> (see confidence limits).` line only on delivery-capped versions when caps are active; the block stays under 800 characters at the reachable maximum.
- Updated the PR-review contract docs (`skills/mstar-audit/references/pr-review.md`, `pr-review-operations.md`), the Scoring V2 ADR, and the render-ownership knowledge note to describe the single-score Gate Card.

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

### Added

- **Scoring V2 dual-axis PR review scoring**: added `packages/engine/src/domains/review-qc/prreview-scoring.ts`, re-exported through `@mstar-harness/engine/review-qc`, with the deterministic integer/permille Delivery Score (`tally.scorePct` with beta.2 anti-dilution `Math.min(weightedMean, minActiveDimScore)`), Review Confidence (`tally.confidence.{pct,tier}` with six independent caps), closed tuples/key sets, and `computeDeliveryScore`, `computeReviewConfidence`, `confidenceTierForPct`, `confidenceTitleTier`, `normalizeReviewDepth`, `isReviewSeatCoverage`, `readTallyConfidence`, and `renderScoreBreakdown`.
- **Gate primitives for `mstar-inspector` reuse**: exported `evaluateReviewGate`, `isCheckMinConfidenceValue`, `CHECK_MIN_CONFIDENCE_MIN`/`MAX`, and their types from `@mstar-harness/engine/review-qc` — optional integer `minConfidence` (`0..100`, absent/null disabled, missing/malformed confidence fails closed, ASCII `confidenceNote <= 45`), the 22-row truth table, and the Override Invariant (`blocked`, `needs fixes`, `incomplete` never pass).
- **Additive `mstar.review/v1` fields**: optional `tally.confidence`, `tally.dimensions`, `tally.calibration_status`, `tally.score_version`, `tally.caps`, and `findings[].confidence`/`evidence_tier`; `synthesizeReview` gains optional `scoring` (`ScoringV2Signals`) and is byte-identical when omitted; `validateMstarReviewV1` validates present V2 fields shape-only and still accepts legacy V1 envelopes.
- **Gate Card V1.1 renderer**: `renderReviewMarkdown` appends ` · <High|Medium|Low> confidence (<pct>%)` to the verdict head and `Confidence <pct>% (<High|Medium|Low>)` to the meta line, inserts a default-collapsed `<details><summary>Score breakdown</summary>` block between the tally table and `summary_md` (suppressible with `scoreBreakdown: false`), keeps `### Findings` last, and falls back to the byte-identical V1 layout when V2 fields are absent. `MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` descriptions mention the optional V2 fields.
- **Contract docs**: new architecture ADR `docs/adr/implemented/architecture/2026-12-28-pr-review-scoring-v2.md`; synced `skills/mstar-audit/references/pr-review.md` and `docs/knowledge/architecture-patterns/review-render-ownership.md`.
- **`mstar-inspector` Stage 3 integration notes**: `schema.ts` zod shapes must stay in parity with exported closed key arrays (and stop stripping `fix`/`band`/`coverage_notes`/`truncated_scopes`) and preserve optional V2 fields; runner JSON schemas and every `synthesizeReview` call site pass `scoring` through so re-synthesis does not revert to V1; gate `minConfidence` is optional `number | null` with Stage 3b migration; no D1 migration or extra query wave is required for Stage 3a.

### Fixed

- **Shared owner-token file lock**: `withExclusiveFileLock` and `withCollaborationLockFile` now share a single kernel primitive (`file-lock.ts`) with owner tokens and a `.recover` slot, so stale recovery cannot delete a freshly acquired lock and release only removes a lock owned by the same token (#1470).
- **git-guard parser and publish coverage**: hardened static parsing for `env -S`/`--split-string`, quoted `$(...)` and backtick inner commands, `sh -c`/`bash -c`/`zsh -c` and static `eval`, wrapper expansion (`exec`, `nohup`, `timeout`, `nice`, `stdbuf`), and publish interception for `pnpm`/`yarn`; `git-guard.mjs` was rebuilt and its header now documents the non-sandbox boundary (#1469).
- **Unified secret redaction**: the kernel redaction rules now cover `lin_api_*` keys, `Authorization: Bearer` headers and URL userinfo, `redactVerificationSecrets` delegates to the same rules, and `delivery-check` diagnostics redact output before truncation and before writing checkout errors (#1471).
- **Portable verification journey shell**: journey commands select `sh -c` on POSIX and on `win32` when `sh` is available, falling back to `ComSpec`/`cmd.exe` (`/d /s /c`) (#1471).
- **Store backup label validation**: `takeVerifiedBackup` rejects empty, `.`/`..`, path-separator, NUL-containing, drive-prefixed or absolute `label` values with an actionable `StoreActivationError` instead of writing outside the backups directory (#1471).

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
- Added host-agnostic Git hooks (`pre-commit` / `pre-push`) installed to `.mstar/hooks/` via repo-local `core.hooksPath`: blocks commits on the default branch, staged changes to locked paths (`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`), and pushes to the default branch with actionable recovery output; chains an existing hooks path instead of overwriting it, supports `mstar setup --check` / `mstar setup --uninstall-hooks`, and honors `MSTAR_GIT_HOOKS=off`, `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`, and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` escapes.
- Added `mstar setup`: detects the Git root, installed hosts (`omp`/`agy`/`codex`/`dsh`), and `.mstar/`/`.mstarc`/`.gitignore` readiness, then prints a structured report; supports `--level core|full` (default `core`), `--hooks` / `--no-hooks`, `--ci`, `--dry-run`, and `--uninstall-hooks` without writing global host config.
- `mstar plan complete` now returns an explicit hint pointing callers to `mstar plan done` with a help route and recovery command.
- Fixed standalone ad-hoc `mstar verify`: `prototype_file` / `--prototype-revision` updates now keep `prototype_revision` synchronized across `manifest.json` and `digest.md` (plan-backed conflict guard retained), the digest `goal_contract` line is bounded with a plan/manifest pointer, and top-level ad-hoc steering memo recovery commands omit `--plan ad-hoc`.
- Added prototype pre-check guardrails to `skills/orche/references/anchor-prepare.md`, `skills/mgr/SKILL.md`, and `skills/mstar-roles/references/prototyper.md`: one fix round cap (`p1` plus at most one optional `p2`), a blocking vs cosmetic-advisory severity gate, and a lightweight single-file prototype scope/size guideline.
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
- Added a shared **security engineering** reference for implementers and reviewers, covering sink isolation, fail-closed behavior, trust boundaries, deployment-matched defenses, and residual risk.
- Wired thin pointers into QC checklists, audit guidance, and the PR review security-seat prompt to discourage cosmetic security fixes.
- Replaced the legacy vertical PR-review body with the **Gate Card V1** layout rendered by `renderReviewMarkdown(review, options?)`: `## <emoji> Verdict: \`<token>\` · <score> / 100`, an optional `Round N · \`<sha7>\` · Gate <floor>` metadata line, a centered one-row four-column severity tally with bold non-zero counts, inline `summary_md`, and an always-present `### Findings` section with `#### <emoji> <location> — <title>` `Why`/`Fix` blocks and empty-findings text.
- Exported `RenderReviewMarkdownOptions`, `renderVerdictHead`, `renderTallyTable`, and `renderFindingBlock` from `@mstar-harness/engine/review-qc` alongside `renderReviewMarkdown(review, options?)`, and changed `REVIEW_EMOJI.nit` to `⚪` (`\u26AA`).
- Added optional `fix?: string` to `MstarReviewFinding` (closed envelope key set, validated as `review.invalid-fix`, carried through `synthesizeReview` and rendered as `- **Fix**:` only when non-empty); `validateFindingDoc({ prVariant: true })` behavior is unchanged.
- Kept `mstar pr checks` parsing and settlement compatible with Gate Card V1 bodies (`parseBotReviewComment` / `evaluatePrChecks`); `mstar-inspector` publication code can adapt to the new layout through the exported renderers, the `fix` field, and the `⚪` nit emoji.
- Moved the design system source to repository-level `design-system/` (`tokens.css`, `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts`); `mstar view` builds its CSS from `design-system/tokens.css`, and `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` replace the package scripts.
- Removed `@mstar-harness/ui` (`packages/ui/`) and the `mstar dashboard` command, server, legacy web client, build scripts, registration, `./dashboard` export, release surface, and CI jobs (`test-ui`, `test-cli-web`) with no compatibility alias; `mstar view serve` remains the single UI, and its read-only `/api/issues`, `/api/issues/<id>`, and `/api/milestones` routes read through `packages/engine/src/application/collaboration-view.ts`.
- Replaced the DSH right-sidebar panel with a thin iframe shell: host `mstar/viewMount` resolves the session workspace and starts or reuses `mstar view serve --embed=sidebar` with the validated frame origin and host language, and the client renders the iframe with `theme`/`lang` query propagation, a `?full=1` pop-out link, and explicit recovery guidance with retry when the workbench is unavailable.
- Removed `@mstar-harness/ui` from the CLI and DSH packages (the CLI also drops its React/React DOM dependencies; DSH retains React for the thin iframe shell) and deleted the old dashboard panel channels (`panelSnapshot`, `dashboardView`, milestone writes); `packages/dsh/src/gates/**` is unchanged.
- Updated README, README_CN, runtime reference, architecture specs, DSH README pair and the CLI task-family index to drop dashboard references and point to `mstar view`, and recorded the single-UI decision in an architecture decision record.
- Added **core/full skill tiers**: default `core` exposes the nine core `mstar` entry/high-signal skills plus all nine curated companion skills, while `--level full` exposes every `mstar-*` topic skill. Full-only skills remain package-local and readable by path.
- Protected all nine companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`) in both tiers; no companion skill is deleted, renamed, or removed from distribution.
- Defaulted bounded single-issue and single-module low-risk fixes to **lightweight `mstar-core` verification** (Goal Contract, locked failing contract test, and fast read-only independent verifier), with no mandatory blocking dual-seat QC; multi-task, cross-domain, high-risk, and security-sensitive plans retain full dual-seat QC by default: `qc-specialist` + `qc-specialist-2` via `mstar review seats --dual "<owner>: <reason>"`. Other non-expanded/PR-bot-aware flows follow `mstar review seats` rules.
- Fixed `mstar lint --type plan` unknown-frontmatter-field diagnostics to list the exact accepted plan fields and provide an executable recovery action.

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

- **`resolveSkillRoot("claude")` return path change:** `resolveSkillRoot("claude")` now returns `${CLAUDE_SKILL_DIR}/../<skill>` (a sibling plugin skill directory derived from the loaded skill's base directory) and `skills/mstar-host/references/hosts/claude.md` documents that path. Upgrade: resolve Claude skill files relative to `${CLAUDE_SKILL_DIR}/../<skill>` and update any hardcoded skill-root expectations to this sibling plugin directory layout.
- **Breaking export rename (clean cut, no alias):** `@mstar-harness/engine/kernel` renames `LEAD_IDENTITIES` to `DELEGATING_IDENTITIES` with no compatibility alias. Upgrade: replace imports of `LEAD_IDENTITIES` with `DELEGATING_IDENTITIES` and consult `DISPATCH_MATRIX` for allowed dispatch targets.
- **Executable `DISPATCH_MATRIX` and `pm+orche` dispatch caller identity:** dispatch authorization is now driven by the shared `DISPATCH_MATRIX` (`orche` and `pm+orche` may dispatch the 12 canonical leaf roles + `mgr`; `pm`/`pm-iteration` and `mgr` may dispatch the 12 canonical leaf roles only; `drt` has zero delegation). `pm+orche` is a dispatch caller identity only (declared via `MSTAR_SESSION_IDENTITY=pm+orche` or `dsh` `Config.dispatchBinding`), NOT a wire actor — wire actors remain `pm|mgr|orche`.
- **Terminal anti-recursion before shape validation:** leaf callers (`drt` and the 12 canonical leaf roles) and empty-binding child callers refuse terminally in every enforcement mode (including `soft`) before Assignment shape checks (`dispatch.anti-recursion.zero-delegation` / `dispatch.anti-recursion.empty-binding`). Unknown callers remain graded by enforcement (`dispatch.caller.unknown`), and unauthorized `pm` -> `mgr` dispatches refuse (`dispatch.target.mgr-unauthorized`) with both recovery exits.
- **Cross-host parity and recovery wording:** `dsh`, `opencode-v2`, and `omp` now enforce the shared engine matrix and caller-scoped anti-recursion consistently; recovery text for `dispatch.anti-recursion.empty-binding` and `dispatch.caller.unknown` names multi-host identity declaration (`MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>`, invoking via a role-bound agent, or setting `dsh` `Config.dispatchBinding`), and role `Blocked` guidance returns to the owning `dispatcher` instead of hardcoding `pm`.
- **Internal derivations and drift guard:** derived `REVIEW_SEAT_ROLES` from the canonical role registry, cleaned up `isReadOnlyAssignmentRole`, and added Guard 21 documentation cross-checks against `DISPATCH_MATRIX`.
- **Entry inventory `Closure` token rename (`packages/engine/src/domains/lint/task-packs.ts`):** non-pack Layer 0 thin entries (`orche`, `mgr`, `pm`, `pm-iteration`) now use the `Closure` column value `layer0` instead of `lead`; `lead` is no longer an accepted `Closure` value and fails with `taskpack.inventory.malformed`. Upgrade: change the `Closure` column from `lead` to `layer0` for Layer 0 rows in `entry-inventory.md` (these rows still declare no `Closure:` line; the `Mode` column is unchanged).
- **CLI `ALL_ROLES` no longer includes the `orchestrator` overlay (`packages/cli/src/constants.ts`):** `ALL_ROLES` is now `[...CANONICAL_ROLE_IDS]` (the 12 canonical leaf roles only) and the OpenCode primary overlay key is exported separately as `ORCHESTRATOR_OVERLAY_KEY` (`"orchestrator"`). Upgrade: import `ORCHESTRATOR_OVERLAY_KEY` (or write the `"orchestrator"` overlay key explicitly) wherever you previously relied on `ALL_ROLES` containing `"orchestrator"`, and iterate `ALL_ROLES` only for leaf roles.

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

### Changed

- **Zero-delegation anti-recursion for all leaf roles:** `antiRecursionPrecheck` now normalizes both caller and `executeAs` via `normalizeAssignmentRole` and refuses any non-empty `executeAs` from `drt` or any canonical leaf role (`CANONICAL_ROLE_IDS`) with `dispatch.anti-recursion.zero-delegation` and direct-completion recovery guidance; `orche`/`mgr`/`pm` dispatch remains allowed.
- **Host runtime gate parity (`omp` / `opencode-v2`):** `omp` `mstar-gates` now validates `dispatch.target-role-mismatch`, enforces anti-recursion via `ctx.agent`, and forwards `ctx.cwd` to `resolveHarnessDir`; `coordinator.ts` prefers `ctx.agent?.kind === "sub"`; `opencode-v2` `dispatch.ts` honors `MSTAR_SESSION_IDENTITY` on `Build`/empty callers with `LAYER0_IDENTITIES` precedence; `omp` and `dsh` docs/comments align with Layer 0 identities and 12 leaf shells.
- **Engine SSOT exports and capability hygiene:** exported `HOST_IDS`/`TOOL_SIGNALS` (adding `"claude"`), `PR_MERGE_POLICIES` (validated in `validateCompassFrontmatter`), disambiguated `PLAN_VERIFICATION_CADENCES` from `VERIFICATION_CADENCES`, exported `PLAN_STATUSES`/`MILESTONE_STATUSES`/`QC_SEAT_IDS`, derived `ISSUE_WRITE_SEATS` from `LEAD_IDENTITIES`, removed 7 dead PM triggers and 2 `TRIGGER_IMPLICATIONS` (regenerating `capability-declarations.json`), removed dead `mstar-coding-behavior` standalone exemption, and synced `hooks/mstar-write-gate.mjs`.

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

- **Terminal adoption relinquishes the invoking coordinator's own ACTIVE row:** an unregistered header whose current-epoch ACTIVE coordinator row names the adopting session no longer refuses its generated settlement as self-settlement. The adoption revokes that caller-owned row as a relinquishment without claiming the still-invoking session stopped, while every other addressed ACTIVE holder still needs stopped/reloaded attestation and a supplied proof naming the invoking session stopped still refuses. `mstar workflow resume --adopt` now completes from the bound coordinator itself and leaves no ACTIVE coordinator row behind. A supplied proof that names the caller stopped still refuses and its recovery names the omit-attestation or remove-caller correction.
- **Issue-sync ingest checks label convergence without a request hash:** an uncertain push leaves the ledger's label ownership in place while clearing `lastRequestHash`; ingest now reports drift when the remote carries a stale or missing mstar-owned label instead of associating it. When the ledger retains no kind labels, ingest falls back to the current local kind label and checks that label too. A first ingest with no ledger row leaves no association behind when its owned label has not converged.

- Version alignment with harness **6.0.0-rc.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-rc.5**.

## [6.0.0-rc.4] - 2026-12-18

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
- **Removed the retired `packages/judgment` package end to end** — source, tests, `docs/judgment.md`, the CLI judgment test, `mstarc` `jev_mode`/`jev_transport` parsing, the `judgment.cancelled` adapter branch, CI jobs/builds and root scripts are gone.
- **Cut runtime SQLite/store compatibility shims from the engine**: `collaboration-remote` no longer probes `pragma_table_info` or serves `normalizedFromLegacy`; v12 remote/move/migration wire shapes drop `projectMoves` and rename `repository-replace.project` to the milestone list, and executable-store snapshots refuse retired `control_worktree_path`/`legacy_metadata` members instead of normalizing them.
- **Simplified `store.db` DDL and backups**: the base schema drops the retired `legacy` authority state, `dsh_ledger_events.legacy_*` columns and the `roadmap`/`projects` projection source values, while `store-backup` counts actual execution tables instead of non-existent collaboration tables.
- **Fresh 6.0 collaboration stores use a clean v12 baseline DDL** instead of replaying the v1→v12 create-and-drop ladder; the v11→v12 upgrade path still rewrites retained outbox requests to the current event shape.
- **Added one shared `evaluateHostWriteGate` from `@mstar-harness/engine/workflow`** for the write/edit authority and coordination-document validation decision, and enforced `main_worktree_branch` from plan front matter in SDD context gating.
- **Repaired recovery texts**: status/execution-store/path-check/store-migrate guidance now points to supported `store init --discard-legacy` or the version-neutral bridge in `docs/migration-6.0.md` instead of retired `store migrate --out`/`harness_dir`/rc-pinned instructions.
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

- Seeded a plugin-free **`corpus-discovery` retrieval skill**: scaffolding now writes `.agents/skills/corpus-discovery/SKILL.md` at the repository's main worktree root through `writeIfAbsent`, so a repository with no Morning Star installation still tells a coding agent how to locate and apply its knowledge, specs, ADR and `CONCEPTS.md` material with plain file and Git reads. The body is static, `.mstarc`-aware, bounded at 40–60 lines and under 2.5 KB, and retrieval-only — no CLI, store or plugin dependency, no authoring schema or template.
- Documented the seeded read-side contract, its non-authoring boundary and its evidence-bounded host support in `docs/specs/architecture/document-corpus.md`, and made the `mstar-knowledge` Capture Discoverability step treat the seed as an additional plugin-free readable path — sufficient only where project `.agents/skills` loading is observed for the active host; otherwise the minimal root instruction pointer is still proposed under consent.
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
- A single unreadable corpus document no longer refuses the dashboard's workflow and iteration views: discovery isolates the failure to that document's own row, so the iteration list serves the survivors and only the detail that addresses the broken document reports `store.read-corpus-unavailable`. A workflow list is projection-backed, so it keeps answering its retained `stale` generation — or `unavailable` with no rows — instead of refusing. `overview` and `runtime` keep reading no document at all, and `documentToken` covers the surviving documents plus one fingerprint per isolated failure.

- Version alignment with harness **6.0.0-alpha.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.3**.

## [6.0.0-alpha.2] - 2026-12-14

### Breaking

- **Managed execution now requires a reachable engine.** The engine-absent archive skill `mstar-engine-legacy` is deleted with its conditional-load exemption, the conversation-tracking execution fallback and the manual `.mstarc` path-resolution route. The two absences stay distinct, in this order: a host with no reachable engine has no managed path at all, so it first makes one reachable — and a host-hook engine import counts for managed availability but carries no CLI, so bootstrap also needs an executable launch form: an installed `mstar-harness`, `npx @mstar-harness/cli`, or `node node_modules/@mstar-harness/cli/dist/mstar-harness.js`, with no global install required — and only then runs the bootstrap ladder (`mstar harness init`, `mstar store init`, or `store init --discard-legacy` / the reviewed register migration when historical inputs remain), because no check can run to raise a refusal in the meantime; a host that already has a reachable engine but no ACTIVE store is refused `store.not-initialized`, and that refusal's recovery is the same ladder. Persisted-data migration, the collaboration lane's `store upgrade` and the 5.0 runbook are unchanged.
- **Major engine export removal.** `LEGACY_ARCHIVE_SKILL`, `mergeLegacyArchiveReferences` and `collectLegacyArchiveReferenceTexts` leave `@mstar-harness/engine/lint` in this release together with the exact-name load-order exemption they fed and the archive lint rule it supported, so a stale import fails at build time instead of reading a deleted skill.
- **Policy supersession recorded.** The 2026-11-10 skill-corpus errata item that kept the archive as an inbound-only boundary is superseded by `docs/adr/implemented/architecture/2026-12-14-engine-required-legacy-retirement.md`; the errata record, archived ADRs and assembled changelogs keep their bytes. The ablation inventory and the routing fixtures now assert the engine-required contract, and no measured token saving is claimed.

### Added

- **Explicit selector-observation withdrawal.** A checkout that recorded `collaboration-selector-observation.json` kept refusing `collaboration.stale-binding` after its canonical origin stopped publishing `refs/heads/mstar-collaboration-authority`, with no supported way out. The CLI-only `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` now clears it: a live lookup must prove the origin reachable and the ref absent, the observation must belong to this repository, and the create-only receipt is published BEFORE the first removal, so the evidence outlives the files it names. A still-published selector, an unreachable origin, a foreign observation, a malformed binding and a cache with any unsettled outbox intent all refuse `collaboration.withdrawal-refused` and remove nothing; a v3 remote binding is retired only behind a proven zero-intent cache, and a v2 binding is retained.
- **Mode and observation coverage wording now matches the code.** The collaboration authority spec and boundary knowledge state that the *resolved* mode — the declared value or the `local` default — is what a published selector is compared against, and that a confirmation failing after the first probe still records the commit it saw.

### Removed

- **Dead v1 execution importer removed from `@mstar-harness/engine/workflow`.** The `convertLegacyV1Tree` / `MIGRATE_STATUS_FILE` / duplicate-and-compass refusal exports leave in 6.0.0 together with their `migrate.ts` module, test and `migrate-real` fixture tree; execution state is never imported, so no route consumed them. A legacy execution input (`status.json` and workflow snapshots) retires through `mstar store init --discard-legacy`, and register data moves through `mstar store migrate`, `mstar store activate` and `mstar store retire`. `mstar store upgrade` is not an execution surface: it advances an admitted older collaboration lane's schema ladder, publishes the lane for this scope when none exists, and never imports or upgrades execution state. `NOTES_LEDGER_FILE` now lives in `execution-ledgers.ts`, its only consumer, and stays exported from the same package path.
- Removed unused source bindings found by type-checking the judgment and omp packages with `--noUnusedLocals --noUnusedParameters`: the four judgment contract validators now run their side-effect-only `sources`, `evidence`, `tasks` and `recipients` walks with `forEach` instead of collecting never-read arrays, and the omp readiness check no longer computes the never-read `expectedCompass` path. The validation calls themselves are unchanged, as is every rejection rule. No runtime behaviour or public export changes.

- Version alignment with harness **6.0.0-alpha.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.2**.

## [6.0.0-alpha.1] - 2026-12-13

### Removed

- Removed six unused bindings from the engine tests, found by type-checking the package with `--noUnusedLocals --noUnusedParameters`: the never-read `accepted` slot in the accepted-snapshot test's `snapshotWorld` destructuring, the ignored `projectId` parameter of `openIssue` in `remote-project-identity.test.ts`, the ignored `base` parameters of the three `gates.test.ts` tree builders, and the ignored `context` parameter of `reserveLocalIntent` in `collaboration-store.test.ts`. Every call site is updated; pure deletion with no test behaviour or expectation change.
- Removed unused test bindings found by type-checking the engine, judgment, omp and opencode packages with `--noUnusedLocals --noUnusedParameters`: dead imports and destructured slots across eleven engine test files, plus the zero-call `localLauncher`, `scratchDir` and `coordinationOf`/`operation` helpers and the unused `models` binding (the `createExtensionModelQuery` call stays). Also dropped the unused `dirname` import in `scripts/lint-engine-deps.ts`. Every remaining call site is unchanged; pure deletion with no test behaviour or expectation change.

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
- **Active iterations reconcile reviewed plan rows.** Re-running `mstar iteration run` on an existing iteration whose registered compass gained plans now appends only those missing rows, atomically as `Todo` with sealed inputs, before the phase gate is evaluated; existing rows, receipts and input pins are unchanged.
- An exact retry under the same compass and `--operation` appends nothing, while a changed intent under a committed operation id refuses with `execution.operation-conflict` and needs a new `--operation`. Foreign, duplicate, unreadable or inadmissible rows refuse the whole batch without a partial append. Appended rows still reach `Done` only through `plan prepare` / `plan progress` / `plan done` on real evidence.
- **Object-first iteration and worktree entries.** `mstar iteration run` registers a new iteration from its reviewed compass (workflow id, branch anchors and Todo rows derived from the compass and its plan documents); on an existing iteration its bound coordinator records only the phase transition the registered gate proves and accepts, while an unbound caller is refused with the bind route (an exact registration retry still replays its committed receipt, and an omitted operation id while still in Prepare only reads it; a phase write needs the binding and its own operation id, and compass facts are authored atomically after scope, terminal, mode and plan-row proof but before the registration commit, and restored when that commit refuses); `iteration status`, `iteration next` and `iteration push-check` are read-only, leaf-reachable projections with no CAS token; `session run` keeps its verified-binding launch; and `worktree register` composes the delivery-worktree and operation-checkout registration seams in one mode-selected, coordinator-only action that never creates or deletes a worktree (`--reason` is required in both modes and recorded with the operation). Superseded ids stay published until the cutover, with no aliases or shims.
- CLI, MCP, `schema` and dsh publish the same six definitions; the coordinator seat rule and its dsh mirror refuse a leaf before any write for `iteration run`, `session run` and `worktree register`, while the three reads stay reachable.
- Updated `mstar-use-cli` task index and the MCP family purpose text.
- A deleted-compass retry replays only a genuinely absent compass entry: a target that exists but is not a readable file — a directory, an unexpected symlink or a dangling symlink — returns the usage error `iteration.run.compass-not-found` (exit 2).

### Changed

- **Screenshot/video criteria require `visual-e2e`.** A plan whose criterion declares evidence type `screenshot/video` now refuses plan lock with `lint.plan.prototype.mode` unless `ui_verification_mode` is the owner-confirmed `visual-e2e`; the refusal names the declared mode and the recovery. `unit-lint` and `N/A` keep their confirmed prototype declaration as a design baseline, their criteria stay `N/A`, and they owe no capture.
- The mode boundary is explicit in the phase-gate, task-handoff and acceptance policies: only `visual-e2e` owes the local capture task, its scenario records and its acceptance readback.
- **Shared development preparation.** PMs now use `mstar-prepare` for both standalone plans and iterations. Before implementation, show the user a trial and check what would expose a wrong result. One plan can use a behavior example; iteration plans inherit the agreed prototype and revisit only affected decisions.

### Fixed

- **Same-tree close successors are recordable.** A fully landed iteration that advances its delivery history without changing the tree can now record its close delta: `delivery_close` accepts a distinct successor commit whose tree equals its base, while the equal-base, missing-predecessor, moved-head, unattached-checkout and result-without-base refusals are unchanged. The terminal close proves the chain by one of four routes: an ancestor tip; a non-merge target first-parent commit at or after the fork carrying the tip's exact tree, where the fork commit itself counts only when it sits on that first-parent line (reachability through a merged side branch never does); a tip carrying the current target's exact tree while the target is its ancestor; or a tip carrying the accepted snapshot once the target strictly contains it. Every non-ancestor route additionally requires the accepted snapshot's content at the target tip — each path changed from the pinned `delivery.base_sha` (else a resolved `branch.base`; a moving ref already containing accepted refuses, and only a missing base falls back to the delivery fork then `accepted^..accepted`; a declared pin that does not resolve fails the close closed with `PHASE6_DELIVERY_MERGE_UNPROVEN` instead of falling back) to accepted carried with the same blob/mode, a deleted path absent, read with literal pathspecs — so unrelated target work closes while a dropped delivered path or an earlier-layer deletion refuses, with no squash required. Recording a successor is independent of landing and never completes a workflow by itself.
- Resume replay now trusts only the engine-recorded `operation_kind`, so an `evidence.running` shadow receipt whose id ends in `.running` can no longer be replayed as a lifecycle transition.
- An unpinned resume fences an explicit `resumeRef` against the addressed workflow, store/epoch and caller session, and refuses with `workflow.resume-ref-mismatch`.
- **Blank prototype baselines refuse:** a plan that explicitly declares `prototype_revision` with an empty, whitespace-only or quoted-empty value now reports `document.frontmatter.invalid` (and `lint.plan.frontmatter.invalid` through the plan quality bar) instead of passing schema validation or reading as an omission.
- **Scenario records are visual evidence:** report lint without `--plan` keeps the structural `Scenario:` check. With `--plan`, a visual-e2e plan validates the block and compares its revisions with the declared baselines; a unit-lint or N/A plan may carry a prototype design baseline without turning incidental Scenario prose into six-field records.

### Removed

- Removed three unused helpers and their dead imports from the engine tests: `stopBackgroundChild` in `delivery-check.test.ts`, `receiptIdentities` and `completionOf2` in `execution-coordination.test.ts`, plus the unused `existsSync`/`readFileSync`/`dirname`/`readJson`/`ValidationResult`/`FindingsCleanupMode` imports and the `FIXTURES`/`REAL_SHAPE` constants in `status.test.ts`. Pure deletion: no test behaviour or expectations change, and `fixtures/status.real-shape.json` stays for `iteration.test.ts`.

- Version alignment with harness **6.0.0-alpha.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **6.0.0-alpha.0**.

## [5.6.0] - 2026-12-10

### Added

- **Direct role capability packs inventory:** the exported declaration schema and canonical inventory — `CapabilityDeclaration`, `LoadClass`, `DelegationPolicy`, the per-role identity, shared-leaf, escalation and task-selected rows, the trigger-fact table and `ROLE_CAPABILITY_DECLARATIONS` — now live in `role-capability-inventory.ts`. `role-capability-packs.ts` re-exports the same names, so no public export moved.
- The loader operations over that inventory — declaration validation, one-canonical-role binding (a non-string explicit binding now refuses as `roles.binding.malformed` with the inventory recovery instead of throwing), ordered closure selection and the bounded direct unit — read the extracted module.
- The load-order lint carries an exact-name `mstar-solution-options` exemption: the standalone advice contract owns no lifecycle topic, so it skips both the Load Order section and the core-first dependency check.

### Changed

- **Review selection replaces the standing tri wave**: plan QC reviews the integrated deliverable over the seats a round declares — one by default, an added lens seat per declared named risk, and the full three-seat wave only as an explicit `--tri "<owner>: <reason>"` override. The selector lives in `review-selection.ts` and `executionModeToN` projects it.
- **A task-level review is selected, never standing**: a declared handoff or a protected risk adds it, and only a selected review has a `task-N-review.md`; the `progress.md` complete line alone marks a verified unit.
- **Delegation records its reason**: each unit records whether it ran in the lead or in a child, why, and a writable unit the seat may not write directly is refused rather than silently kept or handed off.
- **`mstar review seats` publishes the selection**: `--risks` is required for `sdd` (including `none`), `--handoffs` and `--tri` are new, and the response gains `seats`, `lenses`, `taskReview`, `taskReviewReasons` and `policyOverride`.
- **Evidence scope**: the scenario fixtures count review and sub-agent calls; token usage, repeated reads and latency stay unmeasured without a live model run, so no token saving is claimed.
- Pointed the remaining contract and test-run comments at the paths the engine domain split gave them: the moved test headers, the `dispatch` / `plan-path` / `workflow` / `core` / `issue-cutover` citations, and the `coordination-transitions` / `host-state-store` / `store-activation` pointers in the commands, dsh and lint consumers. Comments only; no behaviour changes.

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
- **Role capability triggers fail closed again:** any present `trigger` outside `CAPABILITY_TRIGGER_FACTS` is refused as `roles.capability.trigger.unknown` during declaration validation, and `selectCapabilityClosure` refuses an unknown supplied task-fact trigger instead of quietly selecting nothing. The canonical role packages stay clean.
- **`/amazing-pr-review` advertises its direct single-seat output only:** `quick` is the tier the direct entry runs, while `default`/`deep` independent verdicts and the posted GitHub review stay with the lead pipeline. The PR-review pipeline and tier intros state the same boundary, and a direct report keeps a minimal `type` / `generated_at` / `head` / `base` frontmatter so a later re-review can locate it and re-check its findings. That provenance never stands in for a settled lead tally or independent-seat coverage, so without separately proven lead coverage of the old diff a lead re-review scans the full target diff.
- **A failed spawn no longer poisons resume.** When `mstar sdd exec --task <n> --operation <id>` cannot create the child at all (missing executable, permission failure), the pre-spawn `started` boundary is rolled back under the checkpoint lock while its recorded origin and verified units stay intact, so a retry with a new operation starts instead of being refused as an ambiguous in-flight attempt. A spawned child that is cancelled or signal-terminated still stays recorded as started for explicit reconciliation.
- **The phase gate has one verdict owner.** `evaluatePhaseGate` takes the caller-owned entry findings the engine cannot derive itself (`entryFindings`, with `unverifiable` for a set that proves nothing), folds them into `entry`/`violations`/`ok`, and remains the sole source of the verdict. The `iteration gate` command no longer rebuilds `entry`, `violations` or `ok` from the engine result: it passes the iteration layer findings in once, returns the gate unchanged, and keeps only the actionable refusal code. Behavior is preserved — a layer violation blocks the phase-3 window and stays report-only while a plan is unfinished, an unreadable `## Plans` header refuses in every window, and the post-merge close path and no-layer callers are unchanged.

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
- Iteration terminal close now accepts a provider squash merge when a **non-merge commit on the target branch's first-parent line** after the delivery/target fork carries the delivery tip's exact Git tree. Side-branch snapshots and merge commit trees do not qualify; the proof stays local and read-only, and needs no new evidence member or layer-ref rewrite.

### Changed

- **Dashboard reads split by authority.** `overview` is now a collaboration-only aggregate: the project list with each project's open-issue count, residual counts scoped to the resolved project, that project's milestones and the dated issue flow. An unavailable execution store, projection or document corpus can no longer empty or break the page, and the retired `workflows` member is gone rather than kept as an alias.
- **New `runtime` view and its `/api/runtime` route.** A paged, display-only read of the current execution graph: workflow identity, lifecycle header, branch anchors and plan rows, plus the terminal rows the active registry no longer lists. It is served inside the read transaction the handle already owns, requires an ACTIVE execution authority (a missing store, an execution schema below the domain floor and a staged authority each refuse by name), publishes no mutation token, session or lease, and accepts only `limit`/`offset`.
- **Projection observation follows the request.** The `projection` block is read only when the view declared it needs projected rows; a collaboration or runtime read reports `observed: false` instead of a projection health verdict it never took.
- **Runtime shows a plan's recorded progress.** A plan row's `progress` now reports the summary its last progress update wrote, so a plan that is being worked on no longer reads as "records no progress"; the summary is the only member of the coordination block the published DTO takes.
- **One scope per page in the dashboard shell.** A project-scoped Overview narrows its project member, so the page never lists a project its own counts do not answer for. The footer keeps the facts of the read that produced them — keyed by the full scoped address, so switching Overview between all projects and one project no longer clears them — a severity count opens that scope's issues, switching the project selector drops the Issues page index instead of opening an empty page, and Runtime discloses its terminal rows even when no workflow is active.
- **Partitioned `@mstar-harness/engine` into five domain layers and an application layer** (`packages/engine/src/domains/{workflow,issue,collaboration,review-qc,lint}/` and `packages/engine/src/application/`), keeping top-level `packages/engine/src/` barrel compatibility shims.
- **Published 8 subpath exports and split `dist` build** (`./kernel`, `./workflow`, `./issue`, `./collaboration`, `./review-qc`, `./lint`, `./application`, `./application/issue`) in `packages/engine/package.json` via `Bun.build({ splitting: true })` with an `import.meta.url`-free initialization probe across all built entrypoints (`packages/engine/scripts/build.ts`) and runtime domain-isolation verification (`packages/engine/test/domain-isolation.test.ts`).
- **Migrated non-reserved workspace consumers to engine domain subpaths** across `packages/{dsh,judgment,omp,opencode,opencode-v2,ui}`, `hooks/`, and `scripts/`, and rebuilt bundled hook artifacts (`hooks/mstar-write-gate.mjs`, `hooks/session-context.mjs`).
- **Raised the `@mstar-harness/dsh` engine peer range to `^5.4.2`** (`packages/dsh/package.json`), the first release line that can carry the domain subpath exports the plugin now imports.
- **Tightened `lint:engine-deps`** (`scripts/lint-engine-deps.ts` and `scripts/lint-engine-deps.test.ts`) to forbid cross-domain imports, domain-to-application/legacy imports, application-to-legacy imports, root-barrel imports from non-reserved consumers, and unresolved internal engine imports.
- **Added `lint:engine-deps`** (`scripts/lint-engine-deps.ts` and unit tests) to enforce acyclic dependencies inside `packages/engine/src/kernel/**`, check staged cross-layer rules across `packages/engine/src/**`, and audit root barrel imports.
- **Extracted kernel foundations** (`packages/engine/src/kernel/`) for pure contracts, path/configuration resolution, document schema/frontmatter helpers, identity/coordination primitives, redaction, and git probes while preserving top-level `packages/engine/src/` barrel compatibility.
- **Extracted kernel SQLite persistence and `UnitOfWork`** (`packages/engine/src/kernel/{store-db,store-backup,attestation,activation-provisioning,collaboration-store,collaboration-identity,uow}.ts`) unifying execution, collaboration, and remote-cache SQLite lanes.
- **Broke dependency cycles** across authority and storage domains via `packages/engine/src/application/authority-route.ts`, `packages/engine/src/domains/issue/issue.ts`, and `packages/engine/src/domains/issue/milestone-store.ts`.

### Fixed

- Fixed the delivery proof for a delivery that landed as several squashes: `mstar workflow evidence` now accepts `merge: { commits: [...] }` in landing order beside the single `merge: { commit }`, and the terminal close proves the aggregate against it — every recorded commit must exist and be contained in the target, and the **last** one must carry the tip's content for every path the delivery changed between its fork point and its tip. Paths the delivery never changed prove nothing, so unrelated commits still refuse.
- The existing shapes are unchanged: a delivery tip contained in the target, a delivery whose every commit is patch-equivalent upstream, and one recorded commit carrying the delivery's own diff all prove exactly as before, and a single squash lands through the single-commit form.
- The refusals name their own cause and recovery: an entry that is absent from the checkout, one that never landed in the target, and a last landing that lacks named changed paths each say which commit and which paths, and the close prints those repairs (fetch the target, record the provider commit, restore the delivery ref, or record a conflict-resolved squash as stopped) instead of its generic lifecycle sentence. Validation stays aggregated: one response names every malformed `merge.commits` entry.

- Version alignment with harness **5.5.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.5.0**.

## [5.4.1] - 2026-12-06

- Version alignment with harness **5.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.4.1**.

## [5.4.0] - 2026-12-06

- Version alignment with harness **5.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.4.0**.

## [5.3.1] - 2026-12-05

### Removed

- Removed the **dead remote-outbox helper and unused internal parameters**: `issueRefOfIntent` (zero references), the never-built `reconciled` recovery command in `collaboration-store.ts`, and the unused `projectId` / `root` / `branches` / `context` parameters of `adoptionSubject`, `readDocumentFile`, `chooseBranch` and `resumeInterruptedBackup` (each updated at its call sites). No behaviour changes.
- Removed the **unreferenced coordination exports left by the FILE-route retirement**: `integrationProof` and its `IntegrationProof` result type in `coordination.ts`, plus `allowedOperations`, `assertPlanAddress` and `missingDecision` (with their private operation-name constants) in `coordination-transitions.ts`. None is imported anywhere in the workspace or reachable from the engine package entry points; the ACTIVE route proves integration from its own coordination path. No behaviour changes.

- Version alignment with harness **5.3.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.3.1**.

## [5.3.0] - 2026-12-05

### Removed

- Removed the **unused imports** the retired FILE route and the authority reset left behind in `coordination.ts`, `store-read.ts`, `project.ts`, `projection.ts`, `workflow.ts`, `path.ts`, `store-activation.ts`, `collaboration-*.ts` and the three store modules; the compiler reports no unused import in `packages/engine` any more.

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

### Removed

- **Dead test-support modules removed from the engine package.**
  `store-test-runtime.ts` (320 lines) was the child-process scenario harness for
  the minimal-upgrade suite; when that suite went, nothing bundled or imported
  it again. `store-migration-fixtures.ts` (23 lines) built a historical schema
  for the migration tests; the fixtures moved to the fresh schema and its only
  export lost every caller. Neither module is imported, named by a script,
  bundled by a test, or reachable from the package's exports — `git grep` finds
  only changelog prose. The two headers that still described them as live now
  say what the suites actually do.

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

- **`remote` registration no longer requires a collaboration lane**: `plan prepare --execution`, `mstar workflow register` and `mstar iteration register` succeed under `remote` with no collaboration database, emit no `project-replace` intent, and commit the catalog delta locally in the same transaction (fixes #939).
- **Catalog verbs work under `remote`**: `catalog register|update|link|list|show|discover|import|export` behave exactly as in `local` — execution-store reads and writes, no provider intent and no `remote.unavailable` — while `plan prepare --execution` previously refused `collaboration.mode-unavailable`.
- **Remote project writes refuse a catalog payload**: a `project-replace` carrying `catalogEntities` or `catalogLinks` refuses `remote.input-invalid` at that member path, aggregated with any sibling defects, and remote project reads expose project identity (id, title, description, lifecycle) only.
- **Remote project reads**: a bound project whose observation omits portable catalog identity now opens in project-scoped dashboards through the same binding-id fallback used by list reads; out-of-scope projects still refuse.
- **Legacy retirement recovery**: an interrupted cross-filesystem retirement now verifies and removes the source before recording the row `moved`; a source that still cannot be removed leaves the store staged with the actionable refusal.
- **Legacy reservation recovery**: `store composite-abandon` can release a prepared reservation on a below-current active local lane without advancing that lane, so the release no longer deadlocks the `store upgrade` it unblocks.

### Removed

- **Dead residual-field list and unused imports removed from the engine.** The
  `RESIDUAL_REQUIRED_FIELDS` constant had no reader, two value imports in
  `issue.ts` duplicated its own re-export block, and a handful of modules still
  imported symbols they never used. Behaviour is unchanged.

- Version alignment with harness **5.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **5.2.0**.

## [5.1.0] - 2026-12-02

### Added

- Added two published `mstar lint` types. `--type knowledge` walks the resolved knowledge corpus (a `.mstarc` `knowledge_dir` or the documented candidate chain, never created) and validates every `**/*.md` with the knowledge schema, skipping a basename `README.md`; catalog completeness is a `store.db` query and stays out of it, and a FILE target refuses in favour of `mstar compound validate`. `--type markdown` resolves every link and heading anchor of the tracked Markdown under a named directory against the checkout's whole tracked set, reporting `lint.markdown.link-missing-target`, `link-escapes-root`, `link-invalid-encoding`, `link-unreadable`, `anchor-missing` and `anchor-unsupported-fragment`, each row carrying a 1-based `line`.
- Paragraph wrapping is opt-in: `--wrap` (off by default) adds `lint.markdown.paragraph-wrapped` for a paragraph that spans more than one physical line.
- Moved the Markdown link/anchor scanner and the paragraph-anchoring guard into `@mstar-harness/engine` (`checkMarkdownLinks`, `readTrackedMarkdown`, `checkParagraphAnchoring`), together with the seven runtime dependencies they import, so a consumer install ships them; `scripts/drift-lint.ts` keeps this repository's own generated-mirror and CHANGELOG exclusions as an adapter argument to the engine module, which itself excludes nothing.
- Added native Qoder plugin discovery, role dispatch and host identification, with Qoder hook declarations and the shared MCP launch.
- Documented Qoder CLI installation and Desktop ZIP import; Qoder remains a native-only install target.

### Changed

- Added an optional **`Build` column** to the compass `## PR stack` layer record: a row naming a real layer PR must declare `pass (<command>)`, and the completing plan is refused with `coordination.layer-build-unproven` while an earlier `Done` plan's layer has no passing declaration.
- **Landing is now a conditional obligation**: a layer whose prerequisite is met is due from its accountable plan's completion checkpoint onward; merge-ready and authorization are defined by `pr-delivery.md`, not restated here.
- Added a **retraction record** (`Superseded by <PR or layer ref>` in the layer's row) for a published layer folded into an adjacent one.
- Added an optional **`Compile cluster`** field to the plan template, plus a self-review item that keeps cluster members in one publication layer.
- Updated `skills/mstar-iteration/references/pr-stack.md`, `skills/mstar-iteration/references/phase-2-worktree-lease.md`, `skills/mstar-iteration/references/iteration-compass-template.md` and `skills/mstar-artifacts/templates/plan.main.md`.
- `mstar lint` now runs under an explicit rule profile: `--profile <generic|mstar>`, defaulting to `generic`. `generic` reports only the rules that hold for any repository — code comments and markers, Markdown links and anchors, frontmatter presence, an ADR/spec document's fence closure, a dead specs index link, and a knowledge document's missing frontmatter. `mstar` adds the methodology rules: ADR bucket/class/filename shape and the per-bucket `Status`/`Archived:`/section contract, the spec skeleton and tree layout, the plan quality bar, `STRATEGY.md` sections, the report triple, the finding/acceptance/iteration schemas, provenance citations, and the skill name/description contract. `skill lint` and `design-md validate` are unchanged and take no profile.
- An explicit mstar-only `--type` (`plan`, `strategy`, `report`, `finding`, `acceptance`, `iteration`, `provenance`) under `generic` is a usage refusal (exit 2) naming `--profile mstar`, and a directory walk under `generic` reports no row for a file inferred as one of those types; a caller-supplied single file keeps its row. A refusal's rerun recovery now preserves both `--type` and `--profile`.
- The default reaches every published surface: the CLI help's `Safe defaults` line, `details.defaults` on usage and refusal envelopes (parse-level refusals included), and the MCP `inputSchema` property default. Adopters whose automation relied on the old implicit behaviour should pass `--profile mstar`.
- A `remote` checkout now registers a workflow or iteration as a local execution write: `mstar workflow register` and `mstar iteration register` commit the workflow or iteration rows, their plan rows and a `catalogRevision: 0` receipt in one ACTIVE transaction, with no catalog delta, composite reservation, catalog binding or provider intent. An empty outbox and no collaboration database are enough, and registration consults no provider access or authorization.
- A registration reservation an earlier release prepared settles oldest first: only the oldest reservation's operation id may resume it — composite when it froze a provider intent, inside the execution-only transaction when it froze none — and any sibling operation id refuses `collaboration.operation-partial` and creates no lifecycle until the older reservation is settled, while a settlement with another reservation still enqueued, unconfirmed or conflicted also waits. `local` and `mirror` registration keeps the collaboration + execution composite, reporting `collaboration.operation-partial` for an outstanding half, and explicit remote catalog, issue and milestone writes keep their outbox path.

### Removed

- Removed unread engine test goldens `task-1-brief.golden.md` and `rollup.{conflict,drift,false-lifecycle,multiplans,zero}.golden.txt`. No test or script loaded them. SDD brief extraction stays asserted directly, and `migrate-real/` is unchanged.
- Updated `docs/knowledge/testing-patterns/bash-to-ts-porting.md` so those names are removed examples, not live fixtures.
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

### Fixed

- Fixed the completion-path compass read: `mstar plan complete` now opens the iteration compass once with `O_NONBLOCK`, requires that descriptor to be a regular file whose size is at most the 1 MiB `COMPASS_READ_LIMIT_BYTES` ceiling, and then reads into a buffer of `size + 1` bytes — the extra byte detects a document that grew under the check, and a shorter read rejects it too. The existing "an unreadable compass does not block" skip now covers every path that cannot be read as a bounded regular file — a non-regular one (directory, FIFO), one above the ceiling, one that grew under the check, or a failed open or read — instead of blocking the completion or allocating for an unbounded file. A well-formed replacement file still under the ceiling is read like any other compass.
- Fixed a **conflict-fork merge proof** that admitted an old common ancestor of the fork: a recorded conflict now reopens admission only when the observation carries exactly one current head equal to the confirmed terminal repair event's own digest (`remoteEventHead`), the same rule for issue and project records. An ancestor, a surviving fork head, any later position, and a multi-head provider journal all stay blocked, and the blocked send is refused by the admission path with `remote.dispatch-refused`. A head that has moved past the repair does not recover by binding alone: the authorized owner publishes a successor generation, the lane is bound to it and re-observed, the registration is re-prepared under a new operation id, and only then dispatched.
- Fixed **ingest ownership of kind labels**: `issue-sync ingest` now owns exactly the labels mstar wrote for that issue — the push ledger's recorded `lastKindLabels`, falling back to the current kind's mapped label only when no ledger row exists — and requires the remote's own labels to be exactly the label the current mapping would write. Human-added labels (another kind's name, a differently-cased copy) are ignored, while a previously-owned label mstar did not remove still reports drift, as does a local kind or mapping change against an untouched remote (an mstar-owned field moved, so the next push is owed). No whole-vocabulary matching.
- The drift cause now names no direction: the remote record differs from the payload mstar last pushed and the difference may be on either side, so it offers both recoveries — run `mstar issue-sync pending` and push a changed local issue, or, for a changed remote one, correct it in Linear so it matches what mstar last pushed and then re-run `mstar issue-sync ingest` to confirm.
- Fixed **provider-only issue ordering** in `mstar issue list`: `providerUpdatedAt` instants are now compared at full precision instead of the millisecond `Date.parse` truncation, so timestamps that differ only below a millisecond order by their true instant. Equal instants, including different fractional spellings such as `.5` and `.500`, still fall through to the `projectId` → `identity.issueId` tie-break.

### Removed

- **Unused markdown dependencies.** Removed `mdast-util-from-markdown`, `mdast-util-gfm` and `micromark-extension-gfm` from the engine's runtime dependencies (no engine source imports them; the root markdown lint scripts keep them as root devDependencies), together with the `debug` ESM stand-in and resolver plugin that existed only for micromark's CommonJS `debug`. The build still runs its no-`import.meta.url` probe on every artifact.
- **Uncalled engine code.** Removed `storeRevisionOn`, `BLOCKING_MOVE_PHASES`, `receiptOfRow`, `countUnsettledOutboxIntents` (with its private settlement helpers) and the unused `BODY_ITEM_IDS` list; nothing in the repository calls them and no package entry re-exports them.
- **Dead engine test helpers.** Removed the uncalled `isolateLaneHome` / `completeSnapshotFor` remote fixtures and unused helpers and constants in eight engine suites; no test behavior changes.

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

- **A journal lane this checkout does not hold no longer refuses workflow selection, and a pending registration now vetoes the workflow/ralph dispatch instead of degrading to an unreadable read.** A bound remote checkout whose private cache is absent, or a scope with no collaboration store yet, carries no `catalog_operations` row, so it gets the same pre-activation pass-through `store.not-active` already had instead of `collaboration.not-initialized`. A registered workflow with a genuinely pending registration still refuses `catalog.registration-pending`, the verdict now runs on the source read the host actually uses (`readExecutionWorkflowSource`), and that read carries the verdict as its own field: the fan-out gate denies the call under `warn`, `ask` and `hard` alike rather than reporting "cannot read the store" and allowing it, so `ralph` cannot start work beside a lifecycle whose catalog registration never committed. Genuinely unreadable sources keep their documented fail-open.
- **A v4 collaboration lane reaches the effort schema.** The ladder's v4 step is guarded by its own ledger
  row instead of running unconditionally, so a lane that already holds the move ledger stops re-proving v3
  and re-running the v4 DDL before the v5 alter.
- **A fenced combined store upgrades past the effort migration.** The cutover fence moves
  `project_milestones` to the collaboration lane and drops the local copy, so migration 23 declares the
  table its body alters and is recorded without running that body when the store's own fence proves the
  move. The same absence without fence evidence is still damage and still refuses.
- **Carried pre-route move rows are labelled by the generation's own v5 rule**: a replacement that carries a predecessor ledger without the `route` column now computes each half's route from the row's role and the predecessor's own recorded mode, instead of leaving the successor's `local-local` column default on the row — a default that made the discard of a remote exchange half refuse as a one-checkout move and left it stuck.
- **The cutover-required disclosure no longer implies a released 4.9.x build can use the store after activation.** The execution schema is never lowered, so that build refuses it as `store.schema-unsupported` even after the cutover; the failure now says so and names this newer build as the one that completes the ladder.
- **`@mstar-harness/engine` declares the `zod` dependency it imports.** `src/remote-documents.ts` imports `zod`, but the package manifest did not list it, so a clean `bun install` never placed it where the engine workspace resolves modules; every CI job that built the engine failed with `Could not resolve: "zod"`. Local checkouts masked it through a stale `packages/engine/node_modules/zod`.
- **A frozen pre-upgrade write with a milestone target settles.** The outbox reads a stored request under
  the contract that froze it: a milestone carrying the retired calendar `target` reads as unestimated
  (`effortSessions: null`), because a date is not a count of sessions. A new submission carrying
  `target` is still refused at the boundary.
- **The published observation document matches the runtime parser.** The `inputDocument` descriptor an agent
  discovers through the schema command now types a milestone row as `effortSessions` (null or an integer of
  at least 1) with the retired `target` member gone, so a submission built from the advertised shape is the
  one the runtime accepts instead of one it refuses.
- **A cache replacement keeps a move-only ledger.** The successor now carries the settled ledger when either
  the outbox intents or the move rows are non-empty, so a staged move recorded before any intent exists
  survives the replacement instead of being dropped with the handoff it belongs to.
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

- **`mstar pr-review post` routes through a named publisher adapter:** the new `--provider <id>` option (default `github`) selects the registered forge publisher that resolves the PR, fetches the head-pinned diff and posts the review; an unregistered id refuses with `pr-review.post.unsupported-provider` naming the registered ids, and a forge no adapter serves follows the documented project-tooling path in `pr-delivery.md` or STOPs — never a hand-post. The engine URL parser now accepts any forge host (`<scheme>://<host>/{owner}/{repo}/pull/{n}`) and `ReviewPostPlan` carries the host.

- Version alignment with harness **4.9.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.9.0**.

## [4.8.5] - 2026-11-23

### Removed

- **Unused zod devDependency.** Dropped the unused `zod` devDependency from `@mstar-harness/engine`; no engine source or test imports it since the compass schema became hand-rolled.
- **Uncalled coordination helpers.** Removed the uncalled `sessionFilePath` and `requireRowStatus` coordination helpers; neither is re-exported from the engine entry point nor called anywhere in the repository.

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

### Added

- PR-review inline comments may now anchor a finding to a contiguous `RIGHT` line range (`start_line` + `start_side` alongside `line`): the optional GitHub `suggestion` block replaces exactly that anchored range, and the repair stays limited to one file, one hunk, mechanically safe and only after reading the surrounding code. A single-line finding's payload is unchanged.
- `pr-review post` passes `start_line` / `start_side` through to the Reviews API, refuses a range that is not contiguous or whose sides differ, and verifies against the head-aligned diff at the POSTed `commit_id` that a range's ends sit inside one right-side hunk before posting; the at-most-once 422 fold still treats each inline body as one unit.
- PR-review findings may now carry one optional GitHub `suggestion` block for a local single-line repair — one file, one hunk, one line, mechanically safe, and only after reading the surrounding code; the fence holds replacement text only, stays anchored to the finding's single `RIGHT` line, and is posted verbatim as part of the inline body.
- When GitHub rejects inline comments with 422, the folded summary body strips its trailing `suggestion` block only (a quoted fence earlier in the evidence stays) and emits an omission marker when nothing else remains.

- Version alignment with harness **4.8.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.8.1**.

## [4.8.0] - 2026-11-20

### Changed

- Dashboard Projects now includes projects referenced only by issues, with matching open-issue counts, displayed-title ordering, and no invented catalog metadata.
- Localized the Overview's missing-project explanation in Chinese for both milestones and delivery, while preserving diagnostic errors.
- **Breaking:** removed `mstar linear auth` and the mstar-owned Linear transport entirely — no OAuth flow, no credential file, no REST/GraphQL client remains in the engine, commands or CLI.
- **Breaking:** replaced `issue-sync push` and `issue-sync import` with three local verbs: `issue-sync pending` (plan payloads + correlation marker, no network), `issue-sync apply --results` (record the agent's Linear tool results), `issue-sync ingest --records` (associate a listing by the `repo/local/author` marker; five buckets, never creates/updates/closes a local issue).
- Correlation is now a git-identity marker (`repo` from the origin remote or the `[linear] repo=` override, `local` issue id, `author` from git config); the ledger keeps the same run-lease protocol, and `--adopt` / `--force-adopt` / `--release` / `--take-run` stay on `apply`.
- Migration: delete the old mstar Linear credential file (`$XDG_CONFIG_HOME/mstar/linear/credential.json`, or `~/.config/mstar/linear/credential.json` when `XDG_CONFIG_HOME` is unset — the old reader honoured `XDG_CONFIG_HOME`) — nothing reads it; Linear issues pushed by the previous code carry the retired marker and read as `unmanaged` — run `issue-sync ingest` to see them, then record identities with `issue-sync apply --adopt <localId>=<issueUrl|externalId>`.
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
- Removed unused recovery-test digest helpers and unused crypto imports without changing test coverage.
- Removed unused legacy rollup test fixtures.
- Replaced store-root directory byte snapshots with authority identity, revision and catalog assertions while retaining refusal and recovery coverage.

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

- **Split the scratch-write refusal from the Git-read one.** `coordination.git-scratch-unavailable` now covers a failed delivery-diff scratch write with `{ path, cause }`; `coordination.git-unavailable` keeps the Git-read and probe-warning meaning. `workflowCloseRecovery` selects its recovery by code alone.
- **One `state_json` guard chain.** `readWorkflowView` and `readActiveLifecycleBranchDocs` share the same checks in the same order, and every refusal the projection keeps has a direct test.
- **The store-db suite no longer reports interpreter-only failures.** A raw read-only open retries a quiesced WAL store with `?immutable=1`, and an unsupported interpreter is named in the failure output.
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
- The iteration views build one compass row map per read instead of scanning the projection per
  iteration: `readIterationList` builds `Map<iterationId, compass row>` once before the page loop, passes
  the row into `composeIteration`, and the membership helper reuses the same map. The list path no longer
  re-scans the compass rows for every row it composes, and `composeIteration` no longer calls `.find` on
  `generated.compasses`. First-row-wins semantics for a duplicated compass row are unchanged.
- Added a competing-write regression for the coordinator plan path: two writers presenting the same plan
  token commit exactly once and the other is refused with the existing `execution.stale-token` CAS code,
  leaving one revision advance and one receipt.
- **The dispatch L1 gate reads branch ownership instead of the whole execution graph.** `worktreeL1Violations` called `readExecutionState` and then mapped every workflow's full state and plan payload down to the four facts `collectActiveLifecycleBranches` reads. `readActiveLifecycleBranchDocs` (engine) is that projection in one pass: the same registry membership, workflow headers and plan rows with the same refusals, but only `id`, `branch` and each row's `id`/`metadata`, so the cost follows the ownership question instead of the tokens, sessions, merge leases, frozen inputs and receipts nobody at that call reads. Every active lifecycle is still collected — dropping siblings would hide a cross-lifecycle `worktree.main.residency-switched` collision, which `tests/worktree-l2.spec.ts` now covers with a sibling-owned branch.
- Added **`readStoreAuthority(db)`**: one `store_meta` select returning the raw authority columns plus `missing`, so the seventeen domain sites that re-derived that shape now share one reader — including the restore inventory and the diagnostic export, which keep their own stricter `staged|active` validation on top of it. The reader never throws — each caller keeps its own refusal type, code and message.
- **Issue kind and severity are declared tuples** (`ISSUE_KINDS`, `ISSUE_SEVERITIES`) beside the disposition tuple; every validation map and browser filter derives from them through `vocabularyMap`, so adding a member is one edit and no consumer can silently skip it.
- Exported **`REVIEW_RUN_LEVELS`** and derived `ReviewRunLevel` from it.
- Pinned **Git probe subprocesses to the C locale**: a translated Git stderr no longer
  changes the fatal-128 classification, so a real repository still resolves under a
  non-English locale.
- **The send right is the ledger's, not a connection's.** The claim test now opens two independent store connections before the first claim: exactly one claim succeeds, the loser is handed the row the winner opened, and a push over the losing connection sends no second create.
- **Label discovery follows the listing cursor**: `discoverLabels` reads every page the
  provider advertises (`hasNextPage` + `cursor`) instead of trusting a single 250-row page, so a
  workspace with more labels than one page no longer reports a false `linear.label-unresolved`
  for a label that exists. The walk stops at 20 pages and refuses by that same
  `linear.label-unresolved` code when more pages remain, naming the bound rather than resolving
  items against a set it knows is truncated. A page that advertises another page without a usable
  cursor refuses as `linear.query-failed`, the same rule the issue listing applies to that defect.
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
- **A milestone write refused in the gateway envelope keeps only the transport's own code.** `milestoneWrite` now passes through the `gateway/*` family the transport emits (`gateway/internal` for a thrown handler, `gateway/cancelled` for an aborted carrier) and maps every other envelope code to `transport-error`, so the retry channel keeps the operation id instead of settling on a code it does not own. Engine refusals (`milestone.invalid-input`, `store.revision-conflict`, `milestone.not-empty`) are unaffected: they arrive as the method's value and are decoded there, messages included.
- **The branch-ownership projection refuses a plan row that carries a second authority.** `readActiveLifecycleBranchDocs` applies the same plan-level `state_json` guard `readWorkflowView` already applies: a row state carrying `coordination` or `execution_lease` is `store.corrupt` ("owned by `coordination_json`, not by the row state") instead of being read as the row.
- Removed three retired engine surfaces with their barrel exports and the tests that only pinned them: **`assertIndexRows`** (always returned a `compound.index.retired` violation), **`claimIntegrationMergeLease`** (no importer) and `renderReviewMarkdown`'s unused options argument with `ReviewRenderOptions` / `ReviewRenderSurface`. The committed ZCode hook bundles intentionally stay at their base revision until `bun run release:prepare` rebuilds them.
- **A close no longer blames the checkout for an unwritable `TMPDIR`.** When the delivery proof cannot create the scratch file its diff streams through, the refusal names that write and its path and tells the operator to point `TMPDIR` at a writable directory; the "Git availability requires a readable checkout" cause stays for a checkout Git genuinely cannot read. No fallback path and no retry were added.
- **A supplied clock now stamps every row `store init` writes.** `initializeStore` accepted a `now` clock, but only the two `activated_at` columns read it: the immutable migration SQL seeds `store_meta.created_at`, `execution_meta.root_updated_at` and `projection_meta.checked_at` with SQLite's own `now`, and each `schema_version.applied_at` row took a fresh ambient reading. One store could therefore record `created_at` later than `activated_at`. The creation transaction now reads that clock once: the version ledger is inserted from it directly, and the rows the immutable SQL seeded are re-stamped from the same instant, so a supplied instant is the only instant a fresh store carries. The shared migration runner uses the caller's clock when one is supplied and keeps its own ambient reading otherwise; the upgrade path supplies none, so its stamps are unchanged. No new clock option, no configuration, no schema change: a caller that passes nothing still gets the wall clock.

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
- Added **`mstar-doc-corpus`** — the standalone contract for the three-layer document corpus (layer boundary, specs skeleton, ADR record contract, knowledge document shape). It loads no lifecycle topic and needs no store; `mstar-knowledge/references/schema.yaml`, `category-mapping.md` and the track skeleton moved into it.
- `mstar-knowledge` keeps capture and maintenance only: the frontmatter field table is now a pointer, and its catalog step (Capture Phase 6, Maintain Phase 4) applies **only when the harness store is active** — with no store the result records `catalog: n/a (no store)`.
- `mstar-artifacts/references/knowledge-and-designs.md` now owns process artifacts only (iteration, plan, SDD, project references, residuals) and delegates the three layers; every inbound pointer was split accordingly.
- `packages/engine/src/roles.ts`: `lintLoadOrder` exempts `mstar-doc-corpus` from core-first by exact name — corpus authoring precedes, and must not require, lifecycle loading.
- `mstar lint --type adr`, `mstar lint --type specs` and `mstar compound validate <doc>` are unchanged and documented as **optional** validators that run without a store.
- **Scaffold bootstrap layout:** `mstar harness scaffold` now produces the layout the harness recommends. The canonical `.mstar` snippet ignores the process root as a whole and no longer lists `.mstarc`, so process artifacts stay local while the layout declaration travels with the repository. `scaffoldHarness` writes a tracked `.mstarc` at the harness dir's parent when no declaration is in scope and that parent lies inside the scaffold root (`harness_dir` plus `knowledge_dir` / `specs_dir` / `adr_dir` = `.agents/*`), creates `plans/` `iterations/` `sdd/` `reviews/` `projects/_default/` under the harness dir, creates the resolver-returned `.agents/knowledge|specs|adr` corpora instead of hardcoded `.mstar/knowledge` and `.mstar/specs`, and seeds the ADR tree with `README.md`, both templates and the four bucket directories (class directories are created by the first record). `harness.scaffold` writes the harness rule file at `.agents/AGENTS.md`, the only location tracked in both layouts. Reruns create and rewrite nothing, and an existing author-owned `.gitignore` or `.mstarc` is never touched.
- Updated `mstar-conventions` (path symbols, initialization steps, git-tracking contract, bootstrap layering), `mstar-roles/references/project-manager/plan-management.md` and the new ADR `docs/adr/implemented/architecture/2026-11-11-scaffold-result-layout.md`.
- **A historical iteration's missing compass no longer reads as a current failure, and the overview absence notice is a bounded summary.** The projection excludes a missing compass from its required source set only when the owning iteration is positively historical — catalog-archived/superseded, or its authoritative iteration workflow is terminal and no longer actively registered. An actively registered iteration still reports, unknown or not-yet-executing iterations stay required, and invalid/inaccessible compasses stay errors. The overview now states a distinct affected/missing source count, at most three named sources and how many are not named, in both locales; raw diagnostic messages, internal paths and unbounded lists never reach the notice.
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

- Added the optional Assignment field **`Write domain: control`** (`control` | `work`; absent = `work`) with its companion **`Control write paths`** listing the actual process targets the Assignment writes (absolute, or resolved against `Worktree path`; a trailing `/` declares a directory explicitly, so Git directory rules such as `!.mstar/notes/` apply, while any other entry is verified under **both** file and directory ignore rules and must be ignored in both — a file-path-only probe approves a location whose directory contents are still committed, e.g. `.mstar/notes` under `.mstar/**` + `!.mstar/notes/` + `!.mstar/notes/**`, so either committable shape refuses the target as `dispatch.control-write.target-committable`; `.mstar/plans/run.md` is ignored in both shapes under `.mstar/**`). An Assignment that writes only the control checkout's gitignored process targets may name `Worktree path` = control root with `Working branch` set to the branch that checkout currently has checked out (e.g. `main` on a default-main repo — `main` is an example, never a literal instruction) and is exempt from default-branch protection; all three branch forms stay valid, including `Branch policy: direct on <branch> — <reason>`. `mstar dispatch validate` verifies the worktree path equals the control root, the declared branch (any of the three forms) equals its checked-out branch, and probes **every declared target**: each must be Git-ignored in both shapes (a trailing `/` probes the directory only) and inside the control root — a repo whose `.gitignore` covers only `.mstar/plans/` passes for a target under `plans/`, while declaring a tracked target such as `.mstar/specs/…` is refused. Refusals are `dispatch.control-write.control-root-unresolved`, `dispatch.control-write.worktree-not-control`, `dispatch.control-write.branch-mismatch`, `dispatch.control-write.target-committable`, `dispatch.control-write.target-outside-control` and `dispatch.control-write.target-unverifiable`, each naming a recovery. The same validation now runs in the shared host dispatch gate (`composeDispatchGate`, OpenCode v2 / dsh / omp hard enforcement), so a host hard gate cannot be bypassed by declaring the field; an unverifiable control root keeps the dispatch refused with its recovery.
- **engine**: `parseAssignmentFields` parses `Worktree path` / `Write domain` / `Control write paths` through the same header grammar; `validateAssignmentFields` reports `assignment.field.write-domain-unknown`, `assignment.field.control-write-missing-worktree`, `assignment.field.control-write-missing-branch` and `assignment.field.control-write-paths-missing`; `dispatch.validate` and `composeDispatchGate` share `validateControlWriteAssignment`, which resolves the control root via `readMainWorktree`, requires `Worktree path` to equal it, compares the declared branch (any of the three forms) with its checked-out branch, and probes every declared target via `probePathOwnership` (a trailing `/` probes the directory only; every other entry is probed as both file and directory, and either committable shape refuses it); both skip `assertDefaultBranchProtected` for control-domain text, and an unresolvable control root or Git probe failure stays a refusal with a recovery rather than a silent pass.
- **cli**: `mstar dispatch validate` accepts a control-domain Assignment on `main` and prints the new refusal codes with their recovery.
- Updated `mstar-branch-worktree` (control-domain write subsection), `mstar-dispatch-gates` (Assignment field list) and `mstar-roles/references/project-manager/dispatch-and-assignment.md` (template + field table).
- **A stored `delivery.proof` block reads as history again.** An intermediate revision persisted that close-owned member, so a store written then failed persisted-state validation (`unknown member(s) proof`), which turned into `PHASE6_INVALID_SNAPSHOT` for the gate and an invalid workflow for `mstar status validate`. `storedDeliveryEvidence` now drops it like `pr` / `completion` / free-text `merge`, on every read path; the delivery-patch write still refuses all four.
- **The proof's ownership is stated in one place.** The §4f banner, the `verifyDeliveryEvidence` doc comment, the lifecycle transition's header comment and contract §4(g) now say what the code does: the terminal close runs the merge proof once, and the read-only Phase-6 gate reads the stored terminal facts.
- The merge-proof refusal no longer offers `mstar workflow reopen`, which refuses every terminal status this route can reach.
- **One tolerance, every reader.** The retired members are read as history by the store, the projection, the Phase-6 gate and the host file gates alike — a hand-written snapshot that already carries one stays valid and writable, because rewriting history is not a repair. What still refuses them is the delivery-patch write (`deliveryEvidenceMembers` + the strict delivery shape), so no verb records one; a whole-document path (a hand-written file, or a legacy import carrying the header verbatim) may still deliver one, and reading it back is history preservation.
- **`plan complete` derives the source and review commits from the recorded worktree.** `source_sha` and `review_head` were two names for the checkout `HEAD` the engine already re-read before accepting a completion: both are now optional in the evidence document, and the derived `HEAD` is what lands in the completion record.
- **`review_base` is optional provenance, not a required pin.** A supplied base is still verified as a commit of the checkout and an ancestor of the source; an omitted base records `null` instead of inventing a merge-base that is wrong once the target is merged into the branch.
- A supplied commit is verified, never trusted: `source_sha`/`review_head` must equal the worktree `HEAD` and a supplied `review_base` must be an ancestor, or complete refuses with `coordination.git-proof`; format is still checked for every supplied value. Iteration and report-only routes keep their existing proof/no-proof split.
- Updated `mstar-use-cli/references/plan-and-workflow.md` (complete payload) and `mstar-roles/references/project-manager/plan-management.md` (row completion routes).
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
- Added **`mstar path check [path]`**: read-only, Git-verdict-driven path-ownership check (exit `0` clean, `1` findings). Whether a path is ignored decides its owner, not its name: an ignored path outside the control checkout is `path.process-outside-control`, a committable path outside the caller's own checkout is `path.result-outside-worktree`, and a verdict Git cannot answer is `path.unverifiable` — all findings. The tracked-result domains (`specs` / `knowledge` / `adr`) also earn a **warning** rather than a failure when Git ignores them (`path.result-ignored`, exit `0`): the content can never be committed or shared, so a fully gitignored `.mstar/specs` correctly kept in the control checkout reports clean plus a warning pointing at `.agents/` or `.mstarc`. With no argument the envelope reports `trackedHarness` and `processHarness` separately, with `findings` and `warnings` kept apart; with a `path` it probes that one target under the same rules.
- **engine**: `resolveSpecsDir` gains `.agents/specs` between the harness dir and `docs/specs` (the full chain is now `.mstarc` `specs_dir` → `{HARNESS_DIR}/specs` → `.agents/specs` → `docs/specs` → root `specs` → legacy `designs`); `resolveKnowledgeDir` gains an `.agents/knowledge` candidate; new `resolveAdrDir` resolves `.mstarc` `adr_dir` → `{HARNESS_DIR}/adr` → `.agents/adr` → `docs/adr`. `.mstarc` gains the `adr_dir` key (`MstarcStringKey` `adrDir`). A repo whose `.mstar/` is gitignored wholesale can now resolve its tracked results under `.agents/`. The canonical `.gitignore` snippets re-include `adr/` symmetrically with specs and knowledge (`!.mstar/adr/` + `!.mstar/adr/**`, and the `.agents` pair), so a scaffolded repo can commit ADRs; an author-declared `.gitignore` is still left untouched. `resolveHarnessDir` gains an `ignoreEnvOverride` option so a caller can resolve checkout-local tracked results without `MSTAR_HARNESS_DIR` redirecting them.
- **cli**: `mstar path resolve` prints `knowledgeDir` and `adrDir` alongside the existing dirs. `mstar_path --action check` is classified root-free in the MCP harness-root contract (a `ROOT_FREE_COMMANDS` member with a launch-directory default subject), so it is callable on an unpinned connection and refuses per call when the invocation path would come from the host's launch directory; `path check` resolves its tracked-result harness from the caller's checkout with `ignoreEnvOverride`, so an `MSTAR_HARNESS_DIR` pointing at the control harness no longer redirects which checkout's tracked results are reported.
- Updated `mstar-conventions` (`{ADR_DIR}` symbol, the `.mstarc` `adr_dir` key, the specs/knowledge/adr resolution chains, the fully-gitignored `.agents/` rule and `mstar path check`), its `references/artifact-storage-paths.md`, `mstar-use-cli/references/checks-and-lints.md`, `mstar-artifacts/references/knowledge-and-designs.md`, and `docs/runtime-reference.md`.
- **Deleted `mstar sdd evidence capture|verify`.** No gate consumed the retained bundle: the record schema, input digests, tool fingerprints and reuse assessment are gone, together with the CLI capture runner and its MCP effects.
- Retaining a check's output is now a plain redirect to a file under `{SDD_DIR}/evidence/` with the path cited in the report; reviewers read the raw log and never re-run the command.
- The remaining `mstar sdd` verbs (`workspace`, `task-brief`, `review-package`, `check-context`) are unchanged.
- **Reduced the task-report lint to its verifiable claim.** `assertSddTddTriple` no longer scans for test-path, runner-token or output-token shapes, so `lint.sdd-tdd.missing-tests`, `missing-command` and `missing-output` are gone. It validates only the declared structure of the active verification round — one complete `Verification mode: scoped-check` block, and no bare `Tests: N/A` claim (now `lint.sdd-evidence.bare-tests-na`). A prose report no longer fails on formatting; PM/QC own applicability and evidence truth.
- **Inlined the MCP spawn stream bound.** The unused `allowTruncation` / `maxStreamBytes` parameters and the unreachable truncation branch are gone; oversized child output still rejects with `command.effect-unavailable`.
- **PR review admits defects, not polish.** Findings must identify an observable wrong outcome introduced or worsened by the change, with one narrow exception for diff-introduced, exemplar-cited, behavior-neutral convention `nit`s; test/document wrong-artifact restrictions still apply. Missing or weak tests, coverage requests, documentation polish, naming, formatting or abstraction preferences, and execution-dependent claims are excluded. Synthesis applies admissibility before evidence verification for `may-fix` and `nit`.
- **Removed the `unverified` result channel from the engine, commands family and CLI.** The `--unverified` flag, report key, tally bucket, score deduction and display row are gone. Runtime proof belongs to CI, QA and explicitly requested E2E; the review no longer retains or scores claims that need execution to settle.

- Version alignment with harness **4.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.4.0**.

## [4.3.0] - 2026-11-08

### Harness

- **Removed every byte-snapshot, digest-equality and hard-coded-content assertion from the test suites.** These assertions are unstable by construction — a read-only SQLite open leaves `-wal`/`-shm` beside the store, an unflushed write can live only in the WAL, build artifacts differ between bun versions, whitespace and key order vary — and they describe implementation bytes instead of the behavior under test. `AGENTS.md` now states the prohibition in the same terms, including that a hash may still be computed as an *input* but never be the thing an assertion compares.
- `MCP control-root admission class > an absolute harness B from a host launched in A touches only B` (I-001050) now asserts the store's `issues` and `store_operations` row counts instead of a directory snapshot. Verified red by pointing the capture at `A` (reports `issues: 1`).
- `prreview-execution-cli`, `sdd-evidence`, `migrate`, `projection`, `execution-ledgers`, `store-upgrade-minimal`, `execution-consumers`, `evaluation-integrity`, `review-advice`, `runtime`, `execution-host-inventory`, `prepare-release`, `core` and the skill-eval suites lost their digest and pinned-version assertions; each test keeps its behavioral assertions.
- A companion test pins the contract the new row-count assertion relies on: a read-only store open leaves those row counts untouched.
- `@mstar-harness/omp` no longer computes or returns the inventory digests: `historyExportBodyDigest`, `historyExportDigest` and `inventoryDigest` are removed, and `export` carries the document alone. Nothing in the repository read or compared them, and their only test expression was a digest comparison.

- Version alignment with harness **4.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.3.0**.

## [4.2.3] - 2026-11-06

### Harness

- **A running workflow's operation receipts are no longer count-capped.** `execution.receipt-retention-exhausted` and the exported `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` constant are gone, with no compatibility shim: a RUNNING workflow refused its next ordinary plan or workflow operation once it retained 256 receipts, and the only recovery it named was to close or adopt the workflow and start a new one — a route an unfinished lifecycle cannot take without discarding the work it still holds. Every receipt the current epoch can replay is a replay anchor, so the engine never evicts one to make room. Retention is therefore logical and lifecycle-scoped rather than numeric: each committed operation of the active lifecycle keeps one receipt row — its persisted replay metadata plus the recorded result payload where the writer stored one, while slim receipts persist the replay address and reconstruct the live state under the same epoch instead of recording a full result. That set grows with the operation count and the payloads actually stored until the workflow terminates, at which point the terminal mutation prunes it to exactly its own receipt. No supported in-place epoch advance bounds a running lifecycle's receipts: restore deliberately preserves prior-epoch receipt rows as history, outside the current epoch's replay scope, and the epoch delete in the create-only initializer can never remove receipts because that transaction refuses a non-empty execution domain. The terminal prune is a SQL `DELETE` that bounds what the store serves; it promises neither constant space nor a smaller SQLite file on disk. Exact replay, changed-intent conflicts, CAS, authorization and normal terminal behavior are unchanged.

- Version alignment with harness **4.2.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.3**.

## [4.2.2] - 2026-11-05

### Harness

- **PR review refuses an off-enum merge class instead of silently counting it as `nit`.** `computePrTally` now throws a `TypeError` for a finding whose `mergeClass` is not one of the four harness classes, matching the boundary posture of its other input guards; a misspelled class previously lost a blocking finding while the tally still looked consistent.
- Corrected the PR-review reference's surface matrix so a wrong `low`-band document is `may-fix`, stated the AC entry shape (`unsafeToShip` required boolean, optional `surface`) beside the tally, and re-measured the published MCP surface to pin it at 33,629.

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
- **Stored project correspondence on the read.** `SyncBindingDTO` gains two fields: `projectBindings` — the `project_id` → `remote_project` rows from `project_bindings`, read-only and ordered by project id — and `projectBindingsError`, the read's own failure or `null`. A store that opens but cannot answer (it predates migration 15, so there is no `project_bindings` table, or the database refuses the read) answers `[]` **plus** that error rather than pretending the correspondence is empty; the panel renders `unavailable` with the reader's reason. A store that cannot be opened at all still fails the view before the row read runs (`store.not-initialized`), so `projectBindingsError` covers the readable-store failure only. The binding view model turns the payload into three display records (identity, correspondence, readiness): a readiness state that arrives without a cause is refused rather than rendered, `not-probed` keeps its own cause so an unasked question stays distinct from a missing `[linear]` declaration, and no record carries a credential field.
- **Sync-binding screen.** The design system's `sync-binding` panel is now a product screen: `SyncBinding` renders the `.mstarc [linear]` identity, one correspondence row per stored binding (with an explicit empty state when the store holds none), and the probe's readiness state paired with the cause the read supplied. A null binding renders the reader's refusal (`bindingError`) verbatim in place of the identity fields; the readiness panel keeps its own pair, which is `not-probed` with the cause the read supplies when no probe result arrives. No issue row, no failure counter and no token reaches the panel. Exported from `@mstar-harness/ui`, with both locales complete.

- Version alignment with harness **4.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.2.0**.

## [4.1.6] - 2026-11-03

### Changed

- Added **`renderReviewMarkdown(review, { surface })`** to the engine: one layout owner for the `mstar.review/v1` envelope's body (verdict head, tally table, incomplete fact pair, `## 📋 Review`, `### Findings` in the envelope's impact order). Both `surface` values render that same template body — the option exists for caller compatibility, not to select a layout, because § Local report archive keeps the archived body identical to the posted one.
- The engine no longer **fabricates** a review summary. `summary_md` is an optional seat narrative: absent means no seat produced one, and a caller-supplied narrative is published verbatim — the engine neither strips nor duplicates it. A supplied value that is blank or not a string is a `TypeError` rather than a silent drop.
- Renamed the blank-narrative violation code **`review.missing-summary` → `review.blank-summary`**: a missing `summary_md` is legal now, so the code names the only condition it still reports (a present-but-empty value). Machine consumers keyed on the old code must switch.

- Version alignment with harness **4.1.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.6**.

## [4.1.5] - 2026-11-02

### Changed

- **Sync ledger substrate.** Store migration 15 adds `project_bindings`, `issue_sync_state` and `sync_cursor`, and `issue-sync.ts` adds the item state machine (`unbound → pending → applied | failed | skipped`) with revision-guarded transitions and operation replay. Each public verb commits its ledger row and its `store_operations` receipt in **one transaction**, so an interrupted sync retries instead of hitting a one-way door. Skips record their reason in a dedicated column (never as the ledger's last error), retries keep the recorded remote identity, and rewriting the cursor already recorded is a no-op. New refusal `sync.local-issue-missing` names a `localId` that is not an issue in the store. `issue capture` on a local source identity that collides with a mirrored row's synthetic identity is now refused as `issue.scope-refused`, so a local capture **by identity** can never append an occurrence to an imported row.
- **The sync watermark is split into copied and target.** Store migration 16 adds `pending_target` to
  `issue_sync_state`, because one column was carrying two meanings that disagree whenever a cycle is open: the revision
  whose fields were actually COPIED (what makes an import incremental) and the revision a re-plan cycle is TARGETING
  (what makes a replayed old page stale). `replanItem`/`planItem` now write only the target; `markApplied` promotes it
  to the copied watermark in the same commit as the fields and clears it.
- **A stale replayed page no longer closes the cycle.** Closing it recorded the target as copied, so when that
  revision finally arrived it read as zero-delta and the row kept stale content indefinitely. A page older than the
  open cycle is now skipped with the cycle left open, and the target revision is mirrored exactly once when it lands.
  The backup inventory carries the new column.
- **The authorization listener closes on every path.** A failed client
  registration, or a browser that could not be opened, used to leave the callback
  server listening and the CLI alive indefinitely; the timeout was a bare timer
  that a successful login never cleared, so a completed login kept the process
  running until it fired. The listener is now closed on failure, and the timer is
  cleared and unref'd so waiting on a human is never the reason a process stays up.
- **A store at the previous schema can be restored.** Adding `pending_target`
  unconditionally made every restore preview fail on stores that never had the
  column. The inventory reads it only when the schema says it exists.
- **Only a successful apply advances the copied watermark.** A failed or stale
  skip used to promote the planned target into the copied revision, so a copy that
  never happened looked recorded — and the caller's own revision now wins over the
  planned one, because a resumed cycle can copy a newer revision than it planned
  and recording the older one lets a page between them overwrite it.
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
- **Every authorization network call has a deadline.** Discovery, registration,
  the code exchange and the refresh are all round trips inside an interactive
  login; a black-holed endpoint used to leave the operator watching a spinner with
  no end. Each one now fails after 30 seconds with the reason instead.
- **The copied watermark cannot move backwards.** `replanItem` already refuses to
  open a cycle for an older revision, but the revision an apply records is the
  caller's own argument: recording one older than the watermark would make a
  replayed page look fresh again on the next run.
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
- **Settled retired claims record the authorization they were settled under.** A schema cutover that settles several retired plan-PM holders keeps ONE document-level `authorizationRef` (`retired-plan-pm-seat:` plus the sorted unique holders) and every tombstone copies it verbatim into `release_reason`, while `prior_holder` keeps the holder's identity — so each tombstone still matches the document that authorized it.
- **One stop row per settled holder.** A holder that left more than one integration claim is attested once: the settlement emits one stop row per holder in sorted order instead of one per claim.
- **The activation operator is required before the recovery point.** An activation that generates its own operator document now refuses a missing `--operator` before the backup is written, so a refused activation never leaves an orphan recovery point behind. The refusal keeps its code, message and recovery.
- **One transaction clock stamps the generated documents.** The settling transaction and `store activate` each read their injected `now` once, so the document they generate and every claim window they measure share one instant. Stamps the same transaction still takes from the ambient clock — `schema_version.applied_at`, and a supplied document's tombstone `released_at` (its own `attestedAt`) — are not moved by that injection. That clock is an engine-level injection point for tests and direct callers — the CLI exposes no flag — and `store init`'s own `activated_at` stamp still reads the system clock.
- **The `processFacts` seam is a recorded limit, not installed-consumer evidence.** It stays an optional direct-engine/test provisioning input that production CLI callers omit; the limit is documented at `ProvisionProcessFacts` and referenced from the activation barrier, with no second injection seam.
- **The store's append-only ledgers are bounded.** A RUNNING workflow now retains at most `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` (256) operation receipts: the cap is enforced in the same transaction that would insert a new non-terminal receipt, so overflow refuses `execution.receipt-retention-exhausted` and leaves no receipt, revision or effect behind. No replay key is ever evicted to make room — every retained operation id keeps its exact replay and changed-intent conflict behavior — and the refusal names its recovery (adopt or close the workflow under a new operation id, then start a new workflow). A terminal mutation stays exempt and its prune still keeps exactly the close receipt. Coordinator recovery (`recoverExecutionCoordinator`) is the other exempt non-terminal write, and for the same reason: it is the only way back from a stopped holder, so at the bound its receipt is still written and the workflow can then be closed instead of being stranded with no live binding to close it. The cap itself is published as `RUNNING_WORKFLOW_OPERATION_RECEIPT_LIMIT` from the package entry. The `notes.jsonl` ledger compacts at `WORKFLOW_NOTES_LEDGER_MAX_BYTES` (4 MiB) under the store's own `BEGIN IMMEDIATE` write lock, writing a same-directory temporary file, fsyncing, renaming atomically and fsyncing the directory; the newest complete lines that fit the read window are kept, the triggering note always survives whole, and a `workflow-notes-compaction` marker is written as the FINAL row with the dropped byte/line/record counts and the dropped prefix's sha256. Coverage reads a `WORKFLOW_NOTES_LEDGER_READ_BYTES` (1 MiB) tail window, drops the partial first line, and reports `readWindow: {offset, totalBytes, truncated}` plus `compaction` so a truncated read is disclosed instead of being reported as the whole ledger. The rewrite is published only while the ledger still holds the snapshot it classified: a lock-free peer frame that lengthened the leaf makes the compaction discard its temporary file rather than delete that frame, and the ledger is simply retried past the ceiling on the next such append. Every earlier marker is dropped too and counts toward the disclosed dropped bytes, so exactly one marker survives as the final row. That row stays inside the read window until later appends push the ledger past it; coverage then reports a truncated window with `compaction: null` rather than resurfacing the older disclosure. The codex `.bak` growth recorded beside these two surfaces was already bounded to one backup per install; no code change was needed there.

- Version alignment with harness **4.1.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.4**.

## [4.1.3] - 2026-10-30

### Changed

- Version alignment with harness **4.1.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.3**.

## [4.1.2] - 2026-10-29

### Changed

- Iteration dashboard reads now tell the execution truth: `IterationDTO` carries `executionLifecycle` (`active` / `completed` / `stopped` / `failed` / `none`), derived from the iteration workflow instead of the catalog row, and `projects` lists every linked project.
- Iteration plan membership is the union of the compass frontmatter `plans:` ids and the catalog `plan belongs-to iteration` links, de-duplicated and sorted; a declared plan missing from the catalog stays visible with its `catalog-missing` badge. No link-backfill migration ships — the read union is the membership record, and `mstar catalog reconcile` is unchanged.
- The projection now also covers terminal **iteration** workflows, so finished iterations answer their execution state instead of "no execution"; terminal plan workflows do not widen the projection and the workflows list keeps its active-registration membership. A projection format bump rebuilds the published generation on the next read (store schema gains migration 14, `compass-plan-membership`).
- `mstar iteration register --project` is repeatable: each occurrence publishes one `iteration belongs-to project` catalog link (the project must already be registered — the catalog refuses dangling relations), and the first value stays the snapshot's project record. Later add/remove uses the existing `mstar catalog link` family. Iteration registration now also registers its plan rows as catalog plan entities, because the membership links may not dangle.
- New engine writer `removeMilestone` removes an empty milestone and refuses `milestone.not-empty` (naming the reassignment recovery) while issues remain. No new CLI verb family.
- **Ledger resolve→append attribution drift closed (#550):** `appendDshWorkflowEvent` now re-reads the addressed session's coordinator seat inside its own write transaction: appending is authorized only while the source session still holds the ACTIVE coordinator seat of the addressed workflow at the selected epoch. `selectedGeneration` (storeId + epoch) alone could not see an epoch-preserving seat move — `recoverExecutionCoordinator` and a terminal adoption revoke the prior holder without advancing the epoch — so a resolved target could misattribute one in-window event. The refusal names the drift and its recovery (the ledger resolver re-runs on the next event); the refused row stays eligible, and a workflow with no coordinator rows at all (a pure host-state ledger) is appended to without the check. Scope boundary that stays open: a `selectedWorkflowId` move in dsh's own selection file while both seats remain active in the store is not engine-visible and can still misattribute the one in-window event; exposure ends at the next event, which re-resolves. Regression drives the mutation through the supported recovery producer and observes the named refusal, never a silent misattribution.

- Version alignment with harness **4.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.2**.

## [4.1.1] - 2026-10-28

### Harness

- **Engine leaf-seat admission guard (#548):** a trusted adapter can now attest `leafSeat: true` on its §3.1 execution identity; `validateExecutionIdentity` then refuses with the stable `coordination.leaf-seat` code before any coordinator registration, bind, recovery or adoption runs — even when the ambient identity would satisfy the call. The refusal names the leaf condition (session header origin "subagent" or `delegationDepth > 0`) and the recovery: the non-leaf coordinating session performs the registration itself. The dsh transport attests the leaf fact on the identity it hands the engine, from the shared `isLeafSeatHeader` session-header predicate, and the omp coordinator-identity adapter attests its host `leaf` fact on the tuple it hands the engine; both adapters refuse a leaf pre-admission first, so on those paths the engine refusal is defense-in-depth. A CLI process launched by a leaf under the parent's ambient identity carries no leaf signal yet — closing that needs a new signal channel and stays open.

- Version alignment with harness **4.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.1**.

## [4.1.0] - 2026-10-27

### Changed

- **One aggregated dashboard read answers "what is the state right now".** The engine gains an `overview` view (`/api/overview` on the dashboard transport): one store transaction returns the active workflows with their plans, open residuals by severity with a reconciling total, the resolved project's milestone grouping and latest iteration, and the dated issue flow. Every member is a three-state `OverviewMember` (`read` / `not-applicable` / `unavailable`), so a member the read could not produce carries the store's own reason — never an empty collection and never a `0`. The route accepts only the `project` query field.
- **The two iteration reads disclose facts the store already held.** `IterationDTO.gateStep` marks the furthest iteration lifecycle step the store proves (Start / Execute / Close / PR delivery; `null` when the iteration records no compass) — Merge ready is never marked because no store row records a merge — and `IterationListDTO.attribution` says whether any iteration is attributed to a project, so an empty project feature can be told apart from a feature with no source at all.
- The **issue detail screen now renders the six panels the prototype has and §8.1 had removed**: `Identity keys`, `Source`, `Occurrences`, `Disposition history`, `Relations` and `Provenance`. The data was never missing — `store-read.ts` already returned `occurrences`, `transitions`, `relations`, `provenance`, `provider` and `identityKey`; the view model forwarded sixteen fields and stopped. The screen is now the prototype's two columns (`detail-grid` at `1.15fr : 1fr`, measured identical at 1440 px and collapsing to one column at 720 and 375), and its nine blocks carry the prototype's `.sec` rhythm rather than a class name that appeared in no stylesheet.
- The **relation read joins the other end's title**, so the `Title` column is the joined issue's own title instead of a permanent dash, and an unknown project states `null` dates instead of empty strings that read as recorded blanks.
- **Four class names that no stylesheet defined are gone**: `fact-block` (the issue detail's nine blocks, which had therefore lost every separator), `detail-text` (four paragraphs), `screen-sub` (the overview subtitle) and `attribution` (the iteration list's note). A new `bun run --cwd packages/ui check:classes` scans every component for a `className` literal absent from `tokens.css`, `base.css` and `product.css` and fails on one.
- The **gate track names its five steps** (`Start · Execute · Close · PR delivery · Merge ready`) — `copy.gateStepLabels` existed in both dictionaries and was read by nothing, so the track printed `step 1 of 5 … step 5 of 5` — and the **milestone counts cell reads `retired of total · N open`** (`5/14 · 9 open`), where it had rendered `resolved of total` with no tail, understating progress on every milestone with retired-but-unresolved issues.
- **`mstar status validate` answers with current state, not history.** The two top-level terminal mirrors are gone (they duplicated `data.authority` byte for byte), and a closed lifecycle is published as an identity row `{ id, status, revision }` in `data.authority.terminalUnregistered[]` / `data.authority.terminalAdoptions[]`. The root token (`data.token`), workflow tokens (`data.workflows[].token`) and plan tokens (`data.authority.workflows[].planTokens[<planId>]`) are unchanged. On the reference control root the output fell from 172,762 B to 20,604 B and now grows with the terminal count instead of the recorded history.
- **`mstar catalog list` stops disclosing the filesystem per row.** `absolutePath` and `sourceHash` are projected out of a page (50 rows: 41,429 B → 32,213 B on the reference control root); `catalog show`, `catalog export` and the dashboard keep the full entity.
- **A terminal CAS expectation is derived, never published.** `mstar session recover --expect` is optional like `workflow reopen` and `workflow adopt-terminal`: an omitted expectation resolves the addressed header's current token inside the guarded transaction, so the Phase-6 held-lease release no longer needs a published token. The `workflow.reopen` contract text and the `PHASE6_DANGLING_LEASE` recovery name the identity row and the derived path.
- Updated the `mstar-use-cli` references (`status-and-registers.md`, `plan-and-workflow.md`) to the new token locations and the derived expectation.

- Version alignment with harness **4.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.1.0**.

## [4.0.9] - 2026-10-24

### Harness

- Added `scripts/dsh-contract-lint.ts` (run by the `drift-lint` CI job) — three machine gates over the tracked dsh host documents: review-seat `Budget` + `Return shape` bounding, carrier-field vocabulary, and the `packages/dsh` README language-pair pin. Each violation is one named `file:line` row.
- Exported `REVIEW_SEAT_ROLES`, `BUDGET_LABELS` and `RETURN_SHAPE_LABELS` from the engine dispatch module and source entry so the checker reads the same authorities the Assignment parser consumes instead of restating them.
- Fixed the dsh workflow-script seat templates: their `Budget (review / QC seats)` / `Return shape (review / QC seats)` labels are now bold, the only parenthesized form the engine parser accepts — the plain form was silently rejected at dispatch.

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

- Version alignment with harness **4.0.8**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.8**.

## [4.0.7] - 2026-10-23

### Changed

- **`plan_parallelism` has one authority.** The engine's `PLAN_PARALLELISM_VALUES` is now an `as const` tuple re-exported from the package entry, and the command transport builds its `--file` policy schema's `z.enum` from it instead of a hand-copied literal. `mstar schema --command workflow.execution-policy` still publishes exactly `serial` | `parallel` and still refuses any other value; the two values now have one spelling in the repository, so the transport and the engine's `execution-policy` re-validation cannot drift.
- **`mstar.review/v1` is a closed key set.** `validateMstarReviewV1` now refuses any key outside the envelope it documents — `schema`, `verdict`, `summary_md`, `findings`, `incomplete`, `tally`, `target` — and any key outside a provided tally's `PrTallyResult` members, reporting one `review.unknown-key` violation per offending key with its full path (`declaredScopes`, `tally.declaredScopes`). The key sets are derived from what the validator already reads and `synthesizeReview` already produces, so every previously valid envelope stays valid; a stray key is refused instead of persisted as an unreadable claim.
- **Two flaky suites now assert their own property instead of the store's wire image.** `packages/dsh/tests/native-commands.spec.ts` acquires one store connection per fixture root when the store is created or seeded, keeps it through the case's assertions and closes it in cleanup, so the clear and durable-slot reads meet an open store rather than the journal-less WAL shape a just-closed writer leaves for the next read-only open; the durable-slot reader also fails with the store's own reason instead of folding an unreadable store into "no record". `packages/engine/src/host-state-store.test.ts` proves a schema-refused read mutates nothing through logical content — the shared `store_meta.revision` and the recorded `dsh_status_emissions` row, compared across the read on one held connection — and names the element that changed, instead of comparing the store file's bytes before and after.
- Neither suite gained a retry, sleep or second attempt: the ordering that produced the failure is gone, not waited out.
- **A terminal workflow's held integration lease is now releasable through `mstar session recover`.** When a crash or a foreign writer leaves the lease held on a lifecycle that is already `completed` / `failed` / `stopped`, the existing recovery call takes the workflow token, the lease's recorded holder as `--prior-session`, and an attestation naming that holder as stopped/reloaded, then writes the released tombstone and its operation receipt. Nothing else moves: the terminal header keeps its bytes and revision, the snapshot, registry membership and every coordinator row stay as recorded, and no session is rebound or revoked.
- **The release is guarded, not a second writer.** A terminal workflow with no held lease keeps the previous closed-lifecycle refusal verbatim, a request that does not name the lease's recorded holder is refused, an attestation that does not cover that holder is refused, and a superseded workflow token is still the CAS. Every other terminal request is refused exactly as before.
- **The `PHASE6_DANGLING_LEASE` recovery text now names the route that exists.** It points at `mstar status validate` for the workflow token — published for both terminal shapes, in `data.terminalUnregistered[]` and in `data.terminalAdoptions[]` — and then at `mstar session recover` for the release, and states that only the lease is released; the previous "a terminal workflow cannot be recovered, record a residual" outcome is gone.

- Version alignment with harness **4.0.7**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.7**.

## [4.0.6] - 2026-10-23

### Changed

- **engine**: add `dashboard-view`, holding the generic dashboard request layer (`dashboardFilters`, `readDashboardView`, `dashboardFailure`) that every transport shares. `queryDashboard` / `withStoreRead` are unchanged.
- **commands**: the dashboard transport keeps only its URL route table and re-exports the shared layer from the engine — no second copy of the query validation.
- **dsh**: the workflow panel renders from the control-root `store.db` authorities instead of the last model-emitted engine-status payload, and polls a new `mstar/panelSnapshot` endpoint while its tab is visible. The panel now has three tabs — 任务迭代 / 项目路线图 / 事件记录: the agents tab, its page and its projection are removed, the two event partitions are merged into one chronological flow, and a new roadmap page renders the direction, goals and milestone↔issue membership with four distinct absence states. `mstar/engineStatus` no longer answers reads; the catalog emission, `mstar/selectWorkflow` and the durable selection are unchanged. The three catalog facts no dashboard DTO carries (iteration gate, knowledge digest, resolved selection) ride the snapshot as `retained` and disclose their own build instant, separate from the store-read time. The browser supplies only the session and its workspace: the workflow, iteration and project are resolved server-side, a workspace with no harness answers its own `no-harness` state instead of a degraded read, and a cancelled request stops the host read before its next view.

- Version alignment with harness **4.0.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.6**.

## [4.0.5] - 2026-10-22

### Changed

- Version alignment with harness **4.0.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.5**.

## [4.0.4] - 2026-10-20

### Harness

- **dsh delegation channels are capability-based, not `subagent`-only.** The engine `ToolSignal` vocabulary and the CLI `host.detect` token list accept the official Agent Teams carriers (`spawn_teammate`, `team_task_create`) next to `subagent`/`subagent_fork`, and `detectHost` reports `dsh` for any of them. Detection order is unchanged (cursor → opencode → omp → dsh → kimi → zcode → codex); the dsh row only gains accepted tokens, and every other row's verdicts stay identical.
- **The dispatch gate covers the Agent Teams tools.** A separate `TEAM_DISPATCH_TOOLS` map (fixed names, no new Config key) resolves each carrier's Assignment text — `spawn_teammate.prompt`, `team_task_create.description`, `team_task_update.description`, `send_message.message` — and routes it through the SAME gate core (shape guard, one hard resolution, advisory/veto vocabulary, lease + worktree + anti-recursion checks) as `subagent`. `DEFAULT_DISPATCH_TOOLS` stays exactly `['subagent','subagent_fork']`. The team branch is terminal for the names it owns, so a deployment that also lists a team name in `Config.dispatchTools` gets ONE decision and ONE ledger row per call, not two. Non-Assignment coordination text, a missing carrier (a status-only `team_task_update`) and a non-string/empty carrier stay silent pass-throughs. A renamed team tool stays out of reach until its fixed name is added (same documented caveat as renamed subagent instances).
- **The agent-flow ledger records team dispatches without a false settle.** A team carrier that produced a dispatch row is never settled at tool return: `spawn_teammate` returns once the member is created, `send_message` only means inbox acceptance, and task-board writes are not delegation completions. The member's own turn is the completion: the roster read resolves the model-facing member name to its child session and the verified `subagent/end` settlement records the mapped outcome (`completed → ok`, `aborted`/`refusal → denied`, `error`/`max-tokens → error`). Every other shape records an explicit `kind: 'continuation'`, `state: 'unresolved'` durable marker instead of a fabricated `ok`. The call pairing key now carries the tool name as well as the session, so a later non-gated call whose per-message id collides can never settle a team dispatch; every team post-execute consumes its entry (bounded state), the member-child map is capped with an explicit marker on eviction, and team calls reserve no call-window catalog slot. With the experimental team service absent, team tools record nothing at all and nothing throws.
- **Documentation**: `skills/mstar-host/references/dsh.md` now describes each delegation channel's shape and the corrected concurrency paragraph (no `run_in_background` requirement), and the new `skills/mstar-host/references/dsh-agent-teams.md` records the team protocol (roster naming, plan-row ⇄ task mirroring, wake discipline, capacity, creation-failure handling).
- **Upgrade notes**: no Config, state or session-format change; an installation without the experimental Agent Teams bundle behaves exactly as before (team-specific paths are optional and degrade to no-ops), and the subagent gate/ledger paths are unchanged. The unresolved-continuation marker is a durable ledger row only — the panel and model views keep their existing event kinds in this change.
- **An identity-locked MCP connection refuses identity override.** A server launched with `--identity-env` (a scoped per-agent mount) publishes no session selector on its tools and strips a caller-supplied `sessionId` before admission, so every call runs under the connection identity the launcher declared — a caller can no longer pass a valid foreign session id and act inside that identity's authority. Generic unbound connections keep the documented per-call `sessionId` selector. A locked connection always has a resolved identity: a declared channel whose variable is unset or blank resolves no session id, so that connection stays generic (the per-call selector remains its identity channel) and one launch-time line names the variable, the cause and both recoveries instead of locking a connection with no identity at all. A declared value the engine's safe-session-id rule refuses — not one safe path component `[A-Za-z0-9._-]+`, not `""`, `.`, `..` or a value containing `/` or `\`, or longer than the engine's `SESSION_ID_MAX_LENGTH` ceiling — likewise resolves no identity: it stays unlocked and warned rather than locking an identity no identity-consuming call could use, and its launch-time line states the rule and the correct-the-variable-or-drop-`--identity-env`-and-relaunch recovery without echoing the rejected value. The declared identity is resolved once when the connection is created, so the lock can neither outlive the identity it locks nor appear after the connection became generic. A locked connection's published tool metadata also omits the session selector everywhere — the input properties, `x-mstar-requirements`, the rendered `CLI:` usage token and the caller-supplied section — so the contract an agent reads never asks for a parameter the tool does not publish and silently strips; a generic connection still publishes it.
- **The `MSTAR_HARNESS_DIR` recovery works everywhere the refusal names it.** The engine's harness-root resolution honours a non-blank `MSTAR_HARNESS_DIR` before its linked-checkout refusal, so the recovery the MCP control-root refusal advertises also resolves on a linked checkout whose main worktree cannot be read.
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

- **Documented the tally `band` producer/envelope split on the published type** (requested by issue #504). The `PrTallyResult` doc now states that `computePrTally` always emits `band`, that an `mstar.review/v1` envelope tally carries the `MstarReviewTally` shape where `band` is optional, and that the envelope validator accepts a band-less tally as legacy-valid — so a consumer constructing a typed tally no longer has to infer the split from the schema description. Types, validator, schemas and generated bundles are unchanged.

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

### Fixed

- **The engine dist no longer carries a CommonJS interop shim.** `dist/engine.js` shipped `var __require = createRequire(import.meta.url)` plus `__commonJS(…)` wrappers around `debug@4` (reached from `micromark`), whose `require("tty")`/`require("util")` ran while the module graph initialized — a runtime without `import.meta.url` (workerd) failed at startup, so a Worker importing the engine could not deploy at all. The engine build now resolves `debug` to an engine-owned ESM module and the engine acquires `node:sqlite` through a lazy, function-scoped `require`, so neither artifact evaluates a Node require at module scope (#491).
- **`bun run --cwd packages/engine build` asserts the invariant.** The build fails on any `__require(`/`__commonJS(` call, and imports each artifact with every `import.meta.url` forced to `undefined`, failing if that throws — the property itself, so a banner, a module-scope binding, and a module-scope immediately-invoked acquisition all fail regardless of call shape. The guard runs in CI before the engine tests, which is the same step every consumer build already depends on.
- **A repeat `store upgrade` over an unchanged legacy source is an ordinary success again.** The execution importer's only replay path matched the caller's operation id, which the CLI mints fresh per invocation (`randomUUID()`) and never reports back, so a second upgrade of an already-imported tree always hit the native-id collision refusal and demanded `--ack-skip-workflow` for every already-imported id. The importer now also reads the store's **own retained import receipts**: every committed import already writes a `store_operations` row whose `result_json` carries the consumed `sourceDigest` and the `importedIds` it committed, and that table is never pruned. A colliding id a receipt for **these exact source bytes** already lists is a **proven replay** — the run imports nothing, requires no acknowledgement, and reports each such id in `dispositions` as already held by the native authority from an import of these exact bytes. This is the provenance policy the change settles: a same-ID match is a replay only when stored provenance proves the same source.
- **Unproven collisions are unchanged.** An unrelated workflow that merely shares the id, or a legacy source whose bytes changed after the recorded import (a different `sourceDigest`), still refuses `execution.migration-conflict` naming `--ack-skip-workflow <that id>`, and its unmatched-acknowledgement usage error (exit 2) is untouched. Receipt candidates are shape-validated in JS (an object whose `sourceDigest` string equals the current digest plus an `importedIds` array of strings) rather than trusted because the JSON happens to mention the digest, and the lookup is never keyed on the caller's operation id. Guard order is preserved: unmatched acknowledgement → unsafe-source refusal → collision handling.
- **A replay must now prove the input that SHAPED the rows, not only the bytes.** `sourceDigest` covers only the legacy bytes a run read, while `--delivery` declarations and `--ack-skip-compass` acknowledgements change what the conversion produces without touching those bytes — so a repeat over unchanged bytes could previously accept a *different* declaration and discard it silently, leaving the native row as the earlier import left it. The receipt therefore also records an `inputDigest` over the normalized declarations (sorted by lift id, fixed key order) and compass acknowledgements (sorted). A run carrying **neither** still replays on the byte proof alone, so receipts written before this field existed keep working; a run carrying **either** needs the receipt to record the same `inputDigest`, and otherwise the id stays an unproven collision. That refusal now states only what the evidence supports — the retained receipt does not prove the earlier import consumed this input, so this run does not treat the id as a proven replay and leaves the native rows unchanged — alongside the existing `--ack-skip-workflow <id>` recovery. No new refusal code, table, migration or flag.
- **`MinimalImportResult.verdict` is widened to `"upgraded" | "nothing-to-import"`** (additive), mirroring the DSH importer's existing vocabulary: a run that commits rows keeps reporting `upgraded` with its `imported` count, while a run that commits none but proves at least one replay reports the already-current state. `docs/commands.md` § Store CLI upgrade and recovery describes the proven-replay outcome and keeps `--ack-skip-workflow` for unproven collisions.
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

### Fix

- **Terminal adoption stamps fresh lifecycle timestamps on a header it terminalizes.** When `adoptTerminalWorkflow` settles an unregistered header that never closed, the adoption instant now becomes both `ended_at` and the snapshot's `updated_at`, instead of reusing an `ended_at` an imported non-terminal snapshot may still have carried and leaving `updated_at` at the import-time value. Projections and audits no longer read an end time that predates later recorded activity. An already-terminal header keeps its recorded `status`, `ended_at` and `updated_at` byte-for-byte, as before.
- **One severity vocabulary: `critical | high | medium | low | nit`.** The wrong `info` value had spread into the residual/issue severity axis — the engine SSOT, residual validation, CLI payloads and rollups, the dsh view/schema, and the `mstar-artifacts` reference — so every severity site names `nit` again and `info` is refused as an out-of-enum value.
- **Stored severities are converted by a new schema migration**, never by hand-edited rows: it rebuilds the `issues` table with the `nit` CHECK and rewrites the stored `info` values to `nit` while copying, preserving every row. Earlier migration statements and the `warning → low` legacy read normalization are unchanged.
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
- Split the CI `test-cli` job — measured at **594s** on run 37018503961, next-slowest job 249s — into four independent parallel jobs, so CI wall clock is the slowest shard instead of the sum: `test-cli-coordination` (`test/plan-coordination.test.ts`, 163.6s), `test-cli-ops` (the 8 next-heaviest files, ~190.4s combined), `test-cli-web` (the `web/` view-model batch), and `test-cli-suite` (the dynamic remainder).
- The remainder shard computes its own file list at run time — recursive package-wide `find` over `bun test`'s four documented filename classes (`*.test.*`, `*_test.*`, `*.spec.*`, `*_spec.*`, any extension), pruning `node_modules`/`dist`/`.git` and `web`, minus the 9 explicit paths — so a newly added test file joins it automatically, with no shard-list registry or guard script. Discovery is fail-closed: an empty remainder hits an explicit guard that exits 1 with a self-explaining error, never a bare `bun test` that would silently re-run every other shard; the `web/` batch uses the same discovery and passes with a notice when empty.
- Each shard keeps the retired job's setup chain verbatim and now builds the CLI explicitly (`bun run cli:build`, equivalent to the package `build` script the old `bun run --cwd packages/cli test` performed itself), documented in the workflow header.
- Re-split the CLI test shards from four jobs to six (`test-cli-ops` → `test-cli-ops-a` + `test-cli-ops-b`; `test-cli-suite` → `test-cli-suite-a` + `test-cli-suite-b` with the dynamic remainder dealt out by alternating rows of the `LC_ALL=C`-sorted discovery list), capping CI wall clock near ~3 min after both shards drifted past 5 min; full-suite coverage and the fail-closed empty-selection guard are unchanged.
- Organized **CLI subprocess tests by command owner**, retiring the historical `slice4-cli.test.ts` container while retaining all groups, parameter rows, assertions, and fixture content. Moved groups share the CLI spawn harness and package-local assertion/content support; existing skill, lease, and worktree coverage remains alongside its distinct sibling groups.
- Raised the timeout for the `CLI init --target dsh` adapter cases: each spawns `bun run src/index.ts` (a cold TypeScript start plus the adapter's own subprocess work), and the default 5s budget sat close enough to the CI runner's cost that a single slow start failed the suite.
- Removed the reintroduced duplicate `binding` test group (a byte-identical 420-line copy) from `packages/engine/test/coordination.test.ts`; the eight binding contracts remain owned by `packages/engine/test/coordination-bind.test.ts`, and production coordination code plus shared fixtures are unchanged.
- **Isolated actor-only CLI regressions:** check close, triage, supersede, and link in separate active-store fixtures so independent subprocess workflows do not consume a single test's timeout. Preserve all state assertions and default time limits; CLI behavior is unchanged.
- **Remediated three lint backlogs** covering roughly 480 sites across Rule #341 refusal recoveries, help reachability, and frozen-invariant hash-gate structure.
- **Made the gates enforceable:** refusal-quality and help-reachability now pass with empty allowlists, and the hash-gates CI step blocks on violations. Hash-gates reports 3 authorized gates and 11 replay-allowed sites separately from violations.
- **Defined explicit marker semantics:** `// reachability: manual — <reason>` records a site-specific manual recovery only when its reason is non-empty; `// hash-gate: authorized — <reason>` authorizes the adjacent invariant gate only with a non-empty rationale. These markers classify their own sites and do not suppress sibling findings.
- No machine-local store identifiers were added to tracked content.
- Added an **over-design lint family** enforcing the frozen #341/#365 contracts in CI: `lint:refusal-quality` (structured-channel cause/recovery presence) and `lint:help-reachability` (recovery text must name reachable verbs/flags), alongside the now-CI-wired `lint:hash-gates` (`continue-on-error` pending tracked triage of pre-existing main findings). Bounded allowlists reference real tracking issues.
- Added a **QC judge lens** (`overdesign-judge.md`, required on engine/commands diffs): the rules AST cannot decide — gate necessity vs the declared operating model, gate-vs-contract agreement, self-written-output classification, protocol sizing — advisory by design so the judge never becomes a new over-gate.
- Added a **known-answer backtest suite** proving the family catches its historical instance classes from #340/#341, with honest not-covered rows routed to judged examples.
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
- **The legacy importers state their trust boundary instead of implying a security one.** Both leaf readers (`execution-minimal-import.ts`, `host-state-import.ts`) now document that they assume the control root is trusted and defend against **accidental** symlink traversal. The execution importer's device/inode comparison rejects a leaf swap but is defeated by an ancestor directory replaced **before** its probe; the DSH importer checks only its parent directory's type, so a parent or higher ancestor replaced after that check can lead the open to a different regular file. Where a supported flow imports a tree the operator does not trust, the correct shape is a staged, re-validated private copy — not descriptor anchoring.
- **The guard's reach is described, never implied.** `O_NOFOLLOW` and `O_NONBLOCK` are applied as `?? 0` and degrade independently: a runtime omitting `O_NOFOLLOW` loses only the final-symlink refusal, and one omitting `O_NONBLOCK` loses only the non-blocking open; the regular-file `fstat` refusal (and the execution reader's device/inode comparison) remain in both cases. No Windows CI runs today. `docs/commands.md` carries the boundary and guard-reach paragraph beside the existing `--ack-skip-workflow` recovery. No read path, refusal text or exit code changes.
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
- **Smallest complete implementation:** distilled Ponytail's affected-consumer/data-risk scope, first-working reuse ladder, readable minimal solutions, preserved safeguards, and concise actual-check/unchecked-risk reporting into `mstar-coding-behavior`, with small API/data, house-component, and recovery responsibilities in developer/ops roles; existing presets and `simplify:` conventions remain unchanged.
- **Evidence-led audit and review:** strengthened expected-load and connected-flow reasoning, reachable finding cases, meaningful regression-test gaps, and minimal responsibility-based fixes in `mstar-audit` without changing read-only boundaries, scope budgets, severity, or report schemas. Full-audit prompts hand off canonical load/reportability rules and the finding template; generated PR-seat prompts hand off shared investigation rules and concern lenses. `ATTRIBUTION.md` records the three pinned source skills, target surfaces, and complete upstream MIT notice; no external runtime skill or command family is added.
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
- **Gate path resolution is single-sourced in the engine**: `@mstar-harness/engine` now owns the landing-path resolver (`landedPathOf`, the chained form) and the case-folded authority naming/classification, and the OpenCode v1, OpenCode v2, omp, dsh and ZCode write gates import it instead of keeping hand copies. The copies had drifted — four of them followed a single symlink hop while v2 followed the chain — so a two-link alias chain to a harness authority file (`store.db` / `-wal` / `-shm`) bypassed the gate. Every gate now resolves the chain (8-hop bound, cycle/overflow refuses fail-closed with `write.symlink-resolution-refused`) and classifies case-variant authority names identically; each host keeps its own refusal envelope (#442).
- Added the **fault tolerance and discoverability first** working rule to `AGENTS.md`: agent-authored mutations must stay revisable through ordinary public operations, every parameter is optional except a minimal required set with safe defaults, and capabilities must be discoverable from `--help` and refusal text. Principle anchor: #365.
- Add a maintenance policy rule requiring every user-facing refusal to name the actual cause and an exact recovery reachable through a supported, documented interface. A gate with no paired recovery, a refusal that leaves the operator with nothing to do, and a generic blocked message that masks an identifiable cause are all defects; a new hard limit must ship with its recovery and a test.
- Added **architect design minimality through ablation**: remove proposed components unless their removal breaks a named, confirmed requirement (including the approved long-term target state or recorded non-functional constraints); record one evidence line for each non-obvious retained component. Keep the smallest design aligned with the long-term target state, not a temporary hack.
- Authorized **architecture template pruning**: mark sections inapplicable at the task's scale as `N/A — <one-line reason>` in both Prepare & Plan and Architecture Spec outputs instead of inventing filler; reference `mstar-coding-behavior` § Decision Rules for the implementation-level playbook.
- **Standalone coding behavior:** compact `mstar-coding-behavior` around original user outcomes, first principles, Occam/YAGNI, surgical diagnosis, and scoped evidence. Remove mandatory harness loading, repeated templates, and engine preflights; retain concise dependency justification, bounded-shortcut markers, and conditional workflow authority.
- **Agent-facing design:** prioritize discoverable commands and recovery, minimal required input with safe defaults, revisable public mutations, and faithful errors and partial outcomes; reject speculative features and gates without weakening required safeguards.
- **Narrow load contract:** exempt only exact `mstar-coding-behavior` from mandatory Load Order/core-first validation. Preserve other topic and roles-hub checks, align the existing loading prose with exact-identity exemptions, add behavior regressions, and align the Cursor PM routing scenario.
- **Behavior-focused drift checks:** remove repository-wide document-count and closure-prose pins that rejected valid skill compression. Keep malformed-command regressions, real load-order behavior checks and executable corpus validation; do not repin incidental totals or wording.
- Plan templates use three direct coordinator completion routes: iteration proves its actual serial integration; standalone development proves registered source and keeps its delivery tail; standalone report-only records matching policy fulfilment before Done without invented Git/PR.
- Updated `mstar-artifacts/templates/plan.main.md` (Engine lifecycle block) and `mstar-artifacts/references/plan-quality-bar.md` (item 8, Engine lifecycle ownership) to match the authority.
- Sparse intended actions derive the acquired coordinator's own context where unambiguous. Explicit scope/token/operation constraints still validate; missing source facts use revisable prepare, not per-row bind/claim or universal repair.
- Replaced the `mstar-use-cli` decision rule that refusals are mutation-free with action-local refusal semantics: a refusal's commit state is read from its receipt — the engine's coordinated plan-route refusals are transactional (no row, receipt or counter change), action-local partial receipts preserve already-committed components, and only the documented remaining action is replayed; a stale explicit token recovers by re-reading and retrying fresh.
- Removed the stale decision rule that the argument parser can exit 1 for a missing required argument: a probe of the current built CLI answers a missing positional argument with the usage envelope (`command.invalid-input`, exit 2).
- Aligned `mstar-use-cli/references/preconditions.md`'s active-route identity and token guidance with the verified transport: the CLI/MCP transports carry no ambient identity, so the independently acquired caller identity is supplied per call as the verbs' own `--session-id`/`sessionId` (never read from a session file, never carried by or derived from the session reference); plan mutations keep the execution token only as an explicit constraint — omitted, the engine derives the current token from the plan's own read — while a fresh active bind and the workflow-level active writes (registration, evidence) state the full execution token themselves: the fresh bind together with the independently acquired session identity, the workflow and the caller-owned operation id, registration and evidence with the explicit expectation, the operation and the main session identity (evidence additionally its session reference).
- Aligned `mstar-use-cli/references/plan-and-workflow.md` with the same transport: plan mutations keep the execution token only as an explicit constraint (omitted, the engine derives it) while workflow-level writes and the fresh active bind state the full execution token as `--expect` (the pre-activation bind stays token-free); every active call supplies the independently acquired `--session-id`/`sessionId`, so an omitted `--expect` on plan mutations and an active `--session-id` are no longer usage errors, and the "refusals are mutation-free" blanket became action-local commit-state semantics.
- Reconciled the remaining `mstar-use-cli` references with the probed behavior: `checks-and-lints.md` drops the parser exit-1 caveat — as probed on the current built CLI, a missing required argument answers `command.invalid-input`, exit 2 — and `status-and-registers.md`'s plan-scoped capture entry states the same explicit-constraint token rule.
- Aligned the **harness skill corpus and iteration commands** with the ACTIVE `store.db` execution authority: workflow/plan rows, root register, leases, sessions and branch anchors are store-backed, and root `status.json` / workflow `snapshot.json` / `sessions/*.json` instructions remain only as explicit pre-activation or engine-absent fallbacks.
- Replaced retired residual-register and README index duties with **store issues and catalog operations** (`mstar plan issue-add`, `mstar issue add`, `mstar catalog discover/import/link`), preserved append-only workflow notes and authored plan/assignment surfaces, and removed duplicated lease-protocol prose from `mstar-iteration`.
- Clarified store `init`/`upgrade`/`activate` versus the pre-activation bootstrap template in `mstar-conventions` / `mstar-artifacts`, completed the `mstar-use-cli` command-family and execution-refusal indexes, and centralized findings-cleanup semantics at the artifacts authority.
- Aligned `.cursor/skills/mstar-routing-eval/` gate fixtures with the same split: ACTIVE store-transaction/execution-lease arbitration wording, file-flock cases labeled pre-activation (case IDs and expected routes unchanged).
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
- Remove environment-controlled projection churn and authority-read failures, and replace activation/retirement test seams with explicit test-owned hooks.
- Replace the store open/migration test seams with explicit parameters: `openStore`/`initializeStore` take an optional bounded-wait value, and the init/migration failure injections are test-owned callbacks — no invocation environment can select native store behavior.
- **Terminal adoption no longer requires a recorded stop reason.** `adoptTerminalWorkflow` no longer refuses a stopped/failed header whose `state.stop_reason` is missing — nothing in the engine ever writes that field, so the guard stranded every normally stopped workflow's ACTIVE coordinator session row behind a hand-edited SQLite row. Registry membership, revision CAS, self-settlement refusal, adoption-record read-back and per-header ACTIVE-session coverage are unchanged, and the retired recovery branch is gone from the CLI refusal vocabulary.
- **An unregistered header is adopted by registry membership, not by its own status.** Eligibility is now "this header is not ACTIVE registry membership", so a header that left the registry without ever reaching a terminal value — reachable only by importing an unregistered snapshot — is adopted instead of refused with "no supported exit exists". The adoption terminalizes it to `stopped` with an `ended_at` in the SAME transaction as its adoption record and its settled session rows, so no committed state pairs an adoption with a still-running header; an already-terminal header keeps its recorded status, `ended_at` and `updated_at` untouched. The registered-row guard, revision CAS, attestation validation, non-self-settlement refusal, per-header ACTIVE-session coverage and whole-transaction rollback are unchanged, and the "capture an issue with `mstar issue add`" dead end left the CLI refusal vocabulary with the refusal.
- **A terminal plan header without a registered `delivery_kind` is accepted history, not an unclearable violation.** The read-only Phase-6 gate consulted `consultDeliveryEvidence` for a completed lifecycle and reported `PHASE6_DELIVERY_KIND_UNREGISTERED` as an actionable `high` — yet the kind is fixed at registration, so no operation can add it, and the recovery text's only remedy (close as failed, register a replacement) needs an ACTIVE lifecycle. On a `completed`/`failed`/`stopped` header the condition now emits nothing; the ACTIVE paths (registration-time evidence and a completion-time close, which pass a non-terminal header) keep the violation, its wording and its remedies unchanged, and the completion branch still refuses an incomplete-delivery completion.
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

- Version alignment with harness **4.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **4.0.0**.

- Workflow-entry refusals for missing `branch.base`, `branch.target` or `branch.integration` now direct operators to confirm authority with `mstar status validate` and register a correctly anchored iteration; they no longer recommend Prepare or integration-worktree mutations that cannot edit those anchors.

## [3.11.2] - 2026-09-19

### Changed

- Version alignment with harness **3.11.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.2**.

## [3.11.1] - 2026-09-18

### Harness

- **Host session identity now reaches the engine on OMP**: the `@mstar-harness/omp` model-handoff extension revises every `bash` tool call of its session to carry the host session id in `MSTAR_HOST_SESSION_ID` — overwriting any caller-supplied value under that name, `bash` only, nothing injected for a host session with no id, and no engine or harness write, notice or state — and a fresh `mstar plan bind` resolves its identity **`--session-id` → `MSTAR_HOST_SESSION_ID` → the engine-generated id** — the injected variable is the fallback (trimmed; empty or whitespace-only counts as absent) — so the engine session id and the host session id are one identifier for the readiness and start-authority comparisons. The generated default and every comparison are unchanged: an absent or foreign association still refuses (the readiness `binding-invalid` code, the existing start-authority codes), and `--resume` never re-identifies — it refuses `--session-id` as a usage error.
- **`bindPlanSession` adopts a caller-supplied `sessionId`** on both fresh-bind variants (coordinator and plan scope), keeping `randomUUID()` when none is supplied. The id names the session envelope's file, role-scoped at `{WORKFLOW_DIR}/<workflow-id>/sessions/<role>-<session-id>.json` (`<role>` ∈ `coordinator` / `plan-pm`) — so one host session may hold the coordinator envelope and a plan-pm envelope of one workflow under the same shared id — and is therefore validated as a single safe path component (non-empty, no separator, not `.`/`..`, at most 128 characters) and refused with the new, additive `coordination.invalid-session-id` before any write; a re-used id is still refused by the exclusive envelope creation with the existing `coordination.session-mismatch`.
- Updated `skills/mstar-host/references/omp.md` with the anchor-side session-identity association contract.

- Version alignment with harness **3.11.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.1**.

## [3.11.0] - 2026-09-18

### Harness

- Audit scaffold findings files now preserve what the auditor supplied: the CLI parser maps `description` → `impact`, keeps explicit `confidence` and `evidence` (previously discarded), and accepts optional `fingerprint`, `trace`, and `severity` metadata plus structured `{file, line?, description}` evidence locations, with documented absent-field defaults (`MED` confidence, `[]` evidence). A new deterministic engine gate `validateAuditFindingGates` (fingerprint grammar/uniqueness/ordering, `severity.overall ≤ severity.impact`, trace topology, safe typed paths, visible-text predicates, credential rejection on opaque fields) runs inside `scaffoldAuditPlan` before any file is written; invalid findings exit 2 with field-path diagnostics and no partial output. Legacy string-evidence input remains supported. The durable field contract is published in `skills/mstar-audit/references/finding-format.md` (§ Machine-readable findings file), the scaffold engine-check callout in `references/codebase-audit.md` was updated for the real gates and their limits, and the five-state attack wording in `mstar-audit` SKILL.md was tightened to its four actual dispositions.
- Added **`registerIterationWorkflow`** to the engine: a sibling of `registerPlanWorkflow` that creates the `type: "iteration"` snapshot (compass ref, three branch anchors, Todo plan rows with §1.5-derived `iteration_refs` / `spec_integration_branch` / `merge_target` metadata) plus the root `status.json` entry inside one create-only, root-lock section — version-exact rollback, byte-preserving orphan recovery, and no change to the standalone plan producer.
- Added the **`mstar iteration register`** CLI verb so an iteration can be registered from any checkout with no engine import (exit `0` ok / `1` engine refusal / `2` usage); `mstar workflow register` is unchanged.
- Made the new path discoverable: `mstar-iteration` §1.5 now names the verb instead of a bare engine call, and `mstar-use-cli` indexes the iteration-registration family (its `mstar-harness-core` topic-index row was already wired in d7aca2f6).

- Version alignment with harness **3.11.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.11.0**.

## [3.10.3] - 2026-09-17

### Changed

- Added a **route-specific standalone completion path**: a `type: plan` / `development` workflow now reaches row `Done` from its own registered `branch.source` / `branch.target` instead of requiring an integration branch, while the iteration route keeps its mandatory integration anchors and the delivery-evidence ordering gate is unchanged.
- Added the guarded, identity-only **`plan repair-delivery-source`** operation: it corrects a pre-existing snapshot whose registered delivery source is wrong, deriving the replacement only from that row's accepted handoff and changing nothing else — never `Done`, never delivery evidence, statuses or leases.
- Gave the **QA seat the same budget-stop and truncation contract as the QC seats** (`Truncated coverage:` emitted only when the bound actually stopped expansion) and one mandatory report-landing obligation that reads identically in the role reference and the review-bundle naming table.
- Bound the **L2 task-review output** to an always-on `${SDD_DIR}/task-N-review.md`, distinct from and never overwriting the implementer's `task-N-report.md`, and aligned every named producer and consumer on that basename.
- Published both completion routes and the legacy-only repair across the CLI reference, the runtime lifecycle contract, the state/residual reference and the PM plan-management reference.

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

- Removed the dead refusal codes `coordination.not-implemented` and `coordination.lock` from `COORDINATION_ERROR_CODES`; both had zero throw sites, no test assertions, and were never part of the public export surface, so the registry now contains only live codes.
- Plan-session coordination scope resolution no longer re-derives the harness root through Git when the session already carries a validated root, so a Git-less environment surfaces `coordination.git-unavailable` from the Git read instead of a misleading scope mismatch; added subprocess regression coverage classifying nonzero, timeout and missing-git failures.
- Migration archive, notes and roadmap targets are now **raw-byte ownership-guarded**: identical targets converge untouched, divergent targets refuse with `coordination.version-conflict` (root stays v1, earlier additive outputs recoverable), and absent targets are created exclusively without overwriting.
- Added the presence-only **Task budget (implement / ops rounds)** gate to the Assignment validator: implement/ops-round assignments without the header (or with an empty/`N/A` value) now fail validation with `assignment.field.task-budget-missing` (severity high); review/audit rounds and read-only orientation keep their existing complement semantics.
- Close now **consults the registered delivery kind's evidence before writing the terminal snapshot** (seam S3): a `development` workflow without its compound disposition, PR identity or PM-recorded verified-merge evidence, and a `verification/report-only` workflow without the fulfilment of its registered completion policy, refuse the close with zero writes — the workflow stays `running`, registered and resumable. The read-only Phase-6 gate runs the same consultation, so gate and close never disagree.
- Added the authorized recording seam `mstar workflow evidence --workflow <id> --file <payload.json> [--session <path>]` plus the snapshot `delivery` evidence block: stage-by-stage recording under the snapshot lock, coordinator-gated exactly like the close (a coordinated workflow is written only for its own bound envelope) and idempotent — re-recording identical evidence rewrites nothing.
- SDD admission accepts only an **active registered row** as registration evidence: a plan id retained solely in a terminal snapshot is now refused with `sdd.context.plan-not-registered` like an unregistered one, so a completed plan id can no longer be reused by riding its own history. Roots without a v2 register keep the legacy standalone policy.
- `mstar workflow register --branch-source` now records **`branch.source`** instead of `branch.base`; `branch.base` keeps its protected-base semantics (cleanup Rule 2 protected refs, L1 main-worktree residency fallback), so a standalone plan's delivery branch is no longer pinned as an undeletable protected ref.
- `mstar migrate --delivery-kind` declares exactly **one** lifted lifecycle: a v1 tree whose lift would stamp that single declaration onto 2+ ACTIVE standalone plans is refused as usage (exit 2, plan ids listed, zero writes) and migrates in **batches of one declared plan**. The declaration is one delivery identity (kind + delivery anchors + completion policy), so it can no longer be copied onto lifecycles it does not describe; terminal (`completed`) lifts stay exempt from the count, as before.
- `mstar workflow evidence --declare-kind` now **fills a MISSING delivery anchor only**: a supplied `--branch-source`/`--branch-target` equal to the registered value restates it (idempotent), while a conflicting value is refused with the field named (`branch.source` / `branch.target`) and zero writes. The one-time backfill of a historical kind-less snapshot can therefore never re-point it at a different delivery than the anchors it already registers.
- Added the **plan-level workflow lifecycle seams** (frozen contract `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`): `mstar workflow register` creates a `type: plan` snapshot + root entry create-only under one lock (audit-promotion primitives, exact-version rollback, crash-retry recovery); SDD admission refuses never-registered development plans on a register-governed root (`sdd.context.plan-not-registered`, fail-closed on an unreadable register) while iteration rows and verification-kind workflows keep today's behavior; the phase-6 close gate consults registered delivery-kind evidence for terminal plan snapshots with three stable refusal codes. Audit promotion, iteration creation and coordinator bind are unchanged.
- Added the guarded **Prepare workflow amendment** (`showPrepareWorkflow` / `amendPrepareWorkflow`; CLI `mstar workflow show-prepare` / `amend-prepare`) — a coordinator-only entry that appends approved unique Todo plan rows and records the reviewed integration checkout plus the sole editable `execution_policy.plan_parallelism`. Both raw-byte CAS tokens (snapshot and reviewed compass) are required even on the first amendment, refusals are mutation-free with `coordination.prepare-amendment.{stale,invalid-patch,not-prepare,execution-started,duplicate-plan,invalid-plan,compass-mismatch,invalid-worktree}`, every existing row and unknown field is preserved by value, and there is no force or replacement-snapshot path.
- Documented the entry in `docs/cli.md` (flags, patch payload, refusal codes, exit codes, stop conditions) with pointers from `mstar-artifacts` and `mstar-iteration`.

- Version alignment with harness **3.10.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.10.0**.

## [3.9.4] - 2026-09-15

### Changed

- Fixed the protected-write boundary: `canonicalTarget` now resolves the nearest existing ancestor and re-appends the missing tail instead of falling back to the lexical path, so a `json` alias through a symlinked parent can no longer create a not-yet-existing `snapshot.json` / `status.json` / `residuals.json` outside the protected classification.

- Version alignment with harness **3.9.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.4**.

## [3.9.3] - 2026-09-15

### Changed

- Added a **provenance-citation finder** to the engine: `findProvenanceCitations` reports dated plan/iteration id tokens and dated local-harness deeplinks in tracked text. Example slugs, version tokens, placeholder shapes, plain dates and undated layout lines are never reported, and sdd deeplinks stay owned by the existing ephemeral-citation check.
- Exposed the scan on the CLI as `mstar lint --type provenance <target>`: an explicit-only content type (inference never selects it) that applies the finder to the target file or the directory walk's calibrated text face (`.md`/`.ts` — ordinary-named docs like `README.md` are collected too), with unchanged exit semantics (1 = citations found, 2 = usage). `docs/cli.md` registers the new `--type` value.

- Version alignment with harness **3.9.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.3**.

## [3.9.2] - 2026-09-14

### Harness

- Added a **round-bounding dispatch gate**: when `Execute as` is a review seat (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`, `code-reviewer`, `qa-engineer`) or `Task category` is `audit`, the Assignment must declare both **`Budget (review / QC seats)`** and **`Return shape (review / QC seats)`**. `mstar dispatch validate` now fails such an Assignment when either field is absent, empty, or `N/A`, naming the missing field; implement / ops / docs rounds are unaffected. Only field **presence** is checked — the field values are prose and are never parsed.
- Added **`validateQcReport`** (`@mstar-harness/engine`) and **`mstar qc validate-report <report.md>`** for plan-QC seat reports. The gate checks that the report opens with `---` frontmatter carrying the required `qc` fields, that the frontmatter `verdict` is an enum member and agrees with the body verdict line, that each `## Summary` tally matches the number of entries in its `## Findings` section, that the verdict follows from those counts (no `Approve` with an open Critical or Warning; any `Unconfirmed` count requires the `Unconfirmed` verdict), and that a present `Truncated coverage:` line is never reported as `Unconfirmed` — a cap stop is a scope cut, not a failed evidence channel. Undecidable cases stay silent rather than guessing.
- The report gate reads the **last** verdict line, and `## Summary` is the report's **single current count** — an in-place revalidation refreshes `## Summary` and `## Findings` rather than appending a second tally, so a revalidated report is judged on its current state and every count rule shares one source.
- Both gates read only the Assignment **header region** / the report's **frontmatter**: the dispatch gate stops at the first `## Task` heading, `---` rule or single-`#` heading, so field lines quoted in the task body neither satisfy it nor disable it (a body `**Execute as**: scout` no longer turns the writable gate off); the report gate reports `qcreview.report.unclosed-frontmatter` (high) when the opening `---` is never closed, since the body would otherwise be read as frontmatter and the field and body rules could not be decided.
- Wired the checks into the runtime skills: one Engine-check callout in `mstar-review-qc` § 席位预算与截断, pointers from `qc-specialist-shared.md` and the QC report template, and the round-bounding bullet in `mstar-harness-core` § 定向执行与验证边界 now names both required Assignment fields.
- No audit-chain behaviour, verdict vocabulary, severity semantics, register schema, or existing report contract was changed.

- Version alignment with harness **3.9.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.2**.

## [3.9.1] - 2026-09-14

### Changed

- Version alignment with harness **3.9.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.1**.

## [3.9.0] - 2026-09-13

### Fixed

- Escaped remaining Unicode literals in worktree validation, SDD discovery and evidence diagnostics without changing runtime text or matching behavior, restoring the ASCII source gate.
- Added the **Phase 6 post-merge close engine gate** (`evaluatePostMergeClose`): a pure, additive local-state check over the terminal snapshot shape, leftover leases and root-status unregister, with stable `PHASE6_*` codes; `mstar iteration gate --phase 6 --workflow <id>` evaluates it without `--compass`.
- The Phase 6 gate now validates the root `status.json` with the full v2 root validator (`validateStatusV2`, structure-only): a malformed registry (non-v2 version, missing `updated_at`, malformed `workflows[]` entries) fails closed as `PHASE6_INVALID_ROOT` instead of false-PASSing when the workflow id is absent; `/iteration-start` and the README commands table now state the auto-continue completion at Phase 6 post-merge close (same Done definition as `/iteration-drive`).
- Added a **pure SDD test-evidence contract** in the engine: record schema + validation (`validateSddEvidenceRecord`), artifact verification (`verifySddEvidence`), deterministic two-pass input snapshot digests (`evidenceInputDigest`) and first-match reuse applicability (`assessSddEvidenceReuse`) that keeps integrity, process outcome, input applicability and coverage as four separate outputs — unknown dependency/runtime/environment scope stays uncertain and is never silently a reuse candidate.
- Added scoped **`mstar sdd evidence capture|verify`** CLI commands: one recorded execution of an already-authorized check retains literal argv (no shell), separate raw stdout/stderr logs, the tagged outcome and bounded input/tool/environment fingerprints under `{SDD_DIR}/evidence/<run-uuid>`; every retry gets a new run id. Read-only verify never re-runs the recorded child, reports integrity-only without `--target`, and emits a candidate/changed/uncertain verdict with `--target`. Capture supports POSIX linux/darwin in v1 with bounded logs, inputs, snapshots and timeout; the old `sdd exec` and manual scoped-check reports are unchanged.
- Wired the handoff into the skill corpus: PM publishes the fixed capture request, developers capture authorized checks, QC reviews code/coverage without executing, and QA maps acceptance criteria to the retained record (with an explicit AC/run/integrity/outcome/applicability/coverage/gap table) instead of repeating child commands.
- Added the **guarded `mstar worktree cleanup` verb** with the pure `planWorktreeCleanup` engine planner: dry-run by default prints `verdict | kind | ref | reason` per worktree/branch candidate; `--apply` removes eligible worktrees (ordinary `git worktree remove`, never force), re-probes/re-plans, then deletes newly unchecked-out branches (`git branch -d`, never `-D`) and runs expected-OID `--force-with-lease` remote compare-and-delete. Active leases, branches checked out anywhere and foreign ownership refuse; protected refs are never removed (default and `branch.base` refs are kept, non-terminal owners refuse); merged evidence is a hard precondition (squash-only residue is retained and reported, never force-deleted).
- Wired the two cleanup timing lanes into the skill corpus: a new **`mstar-branch-worktree`「Worktree / branch cleanup」** contract home (ownership from snapshot row metadata/retained track Assignments or verified `--worktree` assertions — never naming inference), a same-round post-merge call in `mstar-iteration` Phase 2 (a Done plan is eligible while its parent iteration still runs), and the Phase 6 §6.4 call after terminal close + PR merged.
- Worktree dirtiness now counts ignored files: an ignored-content worktree (e.g. a local-only `.env`) is refused (`cleanup.refuse.dirty-worktree`) instead of being removed.
- `--apply` defers the branch-deletion cwd host (typically the terminal integration worktree) to a last removal pass: other eligible worktrees are removed first, then `git branch -d` runs from the evidence-base checkout, and the deferred integration worktrees are removed last — plan branches merged only into the integration branch (squash-merge era) now delete instead of refusing on the main worktree.
- Unify active lifecycle branch checks across hosts, retain parallel track ownership, bound SDD Git probes, and preserve integration-cwd workflow selection.

- Version alignment with harness **3.9.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.9.0**.

## [3.8.3] - 2026-09-12

### Changed

- Scope local verification and review to changed behavior, parallelize independent work, and keep routine QA on targeted unit evidence; full local suites require explicit user authorization.
- Accept explicit `scoped-check` evidence for documentation and policy changes without invented test files, while preserving executable-change test evidence.
- Add the independent `mstar-e2e` workflow and `/amazing-e2e-check` entry, including Codex project command installation, for explicitly requested browser, device, and installed-deployment scenarios.

- Version alignment with harness **3.8.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.3**.

## [3.8.2] - 2026-09-12

### Changed

- **`dsh-llm-fallbacks` upgraded `0.4.1` → `0.5.2`** (the line adapted to `@deepseek-ai/dsh-*` `^0.1.5-rc.2`): the dsh devDependency, the new `@mstar-harness/engine` `DSH_LLM_FALLBACKS_VERSION` export, and the CLI `init --target dsh` install spec are the EXACT `0.5.2`. Two hand-written literals only (`packages/dsh/package.json` + the engine export); the CLI adapter and the dsh tests import the export, and a lockstep test fails if the two ever drift.
- **The 0.5.x role-identity delivery composes with mstar's own persona channel.** The plugin resolves the Assignment `**Execute as**:` role and delivers that role's persona on the child's start; mstar already delivers its native `SubagentStartRequest.persona`, and an explicit caller-set `request.persona` WINS in both (each side returns early when a persona is already present) — an Assignment-header persona is never replaced after the bump.
- **Upstream preset roles shrank on this line.** `presetRoles` no longer bundles `designer` / `librarian`: 5 preset ids, so the seeded taxonomy union is 13 mstar ids + 5 presets = 18 (was 20). The coexistence and boot-order drift anchors follow the installed upstream value, so the next preset change fails those suites instead of drifting silently.
- 0.5.2 provides its `llm-fallbacks` service INSIDE `ctx.inject(['settings'], …)` — a composition without a `settings` service applies the plugin but registers no service (the real dsh app always composes `dsh-settings-file`). The consumed nine-key service surface is unchanged.
- **The dsh `init` / `doctor` install surface is version-aware for the fallbacks row.** A profile whose `dsh-llm-fallbacks` install is not the pinned version (an operator `link:` checkout from the previous line included) is reported `drifted` by `doctor --target dsh` (exit 1, both versions named) instead of `mounted` + healthy, and `init --target dsh` re-adds the pinned spec instead of reporting `skipped-existing` — the upgrade path from the previous pin, documented in `INSTALL.md` / `docs/cli.md`.

- Version alignment with harness **3.8.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.2**.

## [3.8.1] - 2026-09-11

### Changed

- Version alignment with harness **3.8.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.1**.

## [3.8.0] - 2026-09-10

### Changed

- Version alignment with harness **3.8.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.8.0**.

## [3.7.3] - 2026-09-10

### Changed

- Version alignment with harness **3.7.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.3**.

## [3.7.2] - 2026-09-09

### Changed

- Version alignment with harness **3.7.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.2**.

## [3.7.1] - 2026-09-09

### Changed

- **Worktree gates now distinguish Git checkout identity from physical path nesting.** A real linked worktree created inside the control checkout (the documented `.worktrees` layout) passes the L1 pre-dispatch check and the bound SDD execution context; the same control checkout, a plain subdirectory of it, or a symlink alias of it is refused — even when the declared branch equals the control branch. Git-probe failure fails closed with the existing bounded timeout.
- **The control checkout root is derived by git probe, not `dirname(harness)`.** `resolveSddExecutionContext` resolves the real repository top-level of the declared harness root (`git rev-parse --show-toplevel`, bounded and fail-closed), so a `.mstarc`/override nested harness like `<control>/state/.mstar` gates the same-checkout isolation identically in standalone and active-lease contexts; an unresolvable root fails closed.
- **One shared checkout-identity predicate.** `l1PreDispatchCheck`, `assertControlVsFeaturePath` and `resolveSddExecutionContext` (the `sdd.context.feature-in-control` gate) share `isDistinctCheckout` (canonical per-worktree git dir comparison) — no `.worktrees` name special-case, no duplicated containment rule, and the control-harness-inside-feature, path-escape, lease and branch protections are unchanged.
- **ZCode coordination-write gate**: new engine-backed PreToolUse (`Write|Edit`) process hook `hooks/mstar-write-gate.mjs` — hard-enforced repos block writes to harness coordination documents (status.json, workflow snapshots, project registers) with exit 2 plus an actionable stderr reason (stdout stays empty); soft-mode and non-harness writes pass silently; disable per session with `MSTAR_WRITE_GATE=off`.
- **Edits validate the reconstructed post-edit result (ZCode host)**: deterministic Edits (`old_string` + `new_string` with a unique match, or `replace_all`) are validated against the reconstructed content instead of the pre-edit on-disk state — a deterministic corrupting edit now blocks under hard enforcement; ambiguous or non-reconstructible edits keep the pre-edit fallback.
- **Oversized coordination docs are now a violation on the ZCode host**: content or on-disk targets beyond the 2 MiB validation budget yield `status.oversized` (hard-mode block naming the escape hatch instead of a silent pass; omp keeps the default silent pass).
- **omp hook lazy loaders removed (versioned divergence)**: the engine is inlined at build, so a stale engine dist now fails the omp build instead of silently degrading; Gate-1 block/pass decisions and reason strings are unchanged (golden fixture matrix).

- Version alignment with harness **3.7.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.1**.

## [3.7.0] - 2026-09-08

### Changed

- SDD handoffs now carry an absolute destination contract: fresh/resume/reviewer prompts cite the absolute control harness root, feature worktree/cwd, plan, brief/report and context file; native hosted subagents observe pwd/branch before writing, and the handoff states explicitly that a later deliberate `chdir`, absolute-path write, or host-native edit tool (`apply_patch`) is not blocked.
- New bound SDD execution surface (spec A3): `mstar sdd exec --context <context.json> -- <argv>` launches CLI children with cwd bound to the feature worktree (no shell, exit 1 gate / 2 usage / 127 not-found / 128+n signals); `mstar sdd check-context` gates `source|artifact|launch` seams; `task-brief`/`review-package` accept `--context` to validate destinations before mkdir/write and emit absolute paths. A causal replay suite reruns the historical relative-source write raw (wrong-primary reproduced) vs bound (feature-only) on disposable fixtures.
- Engine exports: `resolveSddExecutionContext`, `checkSddAction`, `runInSddContext` — bounded action checks reusing the existing lease/branch/path machinery; no new global hardening and no sandbox claim.
- **One skill-lint classification policy across hosts**: CLI `mstar skill lint`, dsh skill-lint gate and drift Guard 5 now consume the shared Engine classifier `classifySkillLint` (exact `mstar-harness-core` → five-question exempt, `mstar-skill-authoring` → strict authoring, other `mstar-*` → runtime aliases, everything else → strict authoring). Identity is the resolved skill-directory basename — never the YAML `name` — so shipped runtime skills no longer receive conflicting dsh/CLI judgments; frontmatter and ephemeral-citation checks stay active in every profile and dsh content-blind repair behavior is unchanged.
- **Real-corpus parity + drift sensitivity evidence**: before/after lint decisions recorded on the shipped corpus (pre-fix dsh failed 15/20 `mstar-*` skills in authoring mode; candidate dsh, CLI and Guard 5 all pass the 18 runtime skills with 0 violations), plus red probes proving an intentionally mismatched classification or a removed real heading fails the corpus guard.
- Made **`mstar-roles` the single load-selection authority**: the roles hub owns the `Skill presets:` decision (identity-first; explicit `none` / omitted-standard / named preset / trivial routes; unknown preset refuses instead of guessing), and `mstar-harness-core` remains the lifecycle/authorization authority while pointing to the hub instead of mandating universal core reads.
- Made `Skill presets: none` coherent: role identity, the shared leaf safety boundary, and role-owned QC/QA evidence obligations stay reachable without optional topics; `none` never grants delegation or waives gates.
- Removed duplicated preset-interpretation prose from role references (each now lists only its preset members) and narrowed the Engine `lintLoadOrder` contract: the roles-hub bootstrap is the single recognized exception — arbitrary topic exemptions still fail.

- Version alignment with harness **3.7.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.7.0**.

## [3.6.3] - 2026-09-06

### Changed

- Replaced static synthetic credentials in security tests with locally generated disposable values (random tokens, locally signed JWTs, in-memory RSA and OpenSSH keys), preserving every detection and redaction assertion without requiring an OpenSSH executable. CLI coverage now also asserts a tracked token is found and its value never printed.
- Reworded the placeholder-masking comment in the engine audit source and the mstar-audit prompt-injection rules to state the invariant without quoting attack phrasing; paired before/after classification checks keep the defensive behavior identical.

- Version alignment with harness **3.6.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.3**.

## [3.6.2] - 2026-09-05

### Changed

- Added a **`collectFolded` seat-prompt option** to `prReviewSeatPrompt` (Stage-2 only; a Stage 1 seat combined with it throws): one fold bullet after the `## Budget` block tells a deep-tier domain seat to do its own collection — pinned diff pack first, then in-domain changed files, within the budget block; reachable from the CLI via the new `mstar pr-review seat-prompt --collect-folded` flag (engine guards surface as command errors).
- Deep PR review now runs **two waves by default when the pinned diff pack exists** — the Stage 1 collect wave folds into the Stage 2 domain seats (`collectFolded`), and the collect wave is kept only in the exceptions (no `diffFile` snapshot, PM judgment), declared in the report `- notes:` as `collect wave folded (pack)` / `collect wave kept (no pack / PM judgment: <reason>)`; the independent cross-domain security seat is never folded.
- Tightened **pack-first bounded seat reads**: seats read the pinned diff pack first, then targeted in-domain opens within `fileOpenCap`, and `deep` fan-out wording stays consistent across the `mstar-audit` prose and the `/amazing-pr-review` command.
- Hardened **`collectFolded` fail-loud guards** (mirroring the Stage-1 contradiction guard): `collectFolded` now requires a pinned diff snapshot (`diffFile`) and is refused on the independent cross-domain security seat (never folded) — both throw `TypeError`; `prReviewSizing.collectSeats` / `mstar pr-review size` docs carry the kept-wave qualifier (collect seats apply only when the deep collect wave is kept), and the deep-tier glosses in `pr-review.md` were reconciled with the fold default.
- PR review synthesis now uses a **tiered three-way vet**: must-fix / should-fix findings get the full attack (counter-example, simpler explanation, evidence verifiability); nits get evidence-verify only (open the cited file, confirm `file:line` supports the claim). Domain seats keep their full three-way attack — tiering applies to the main-agent synthesis pass only.
- Stage 2 domain seats now return a **fixed findings block per finding** in the result payload — field names verbatim from `finding-format.md`, `Merge class` immediately after `Confidence` (lint-enforced), a one-line `Fix sketch` — staying lint-compatible with the single validator (`mstar lint --type finding --pr-variant` → `validateFindingDoc`), and declare truncated coverage in the payload tail when a budget cap stopped expansion.
- The posted review body gains a **soft cap (~150 lines)** triggering degradation ③ of the time-budget ladder: past the cap, nits fold into the summary body (display only — findings are never dropped) and the fold is declared in the report `- notes:`.
- Added an **optional `elapsed` field** to the PR-review report frontmatter: `validatePrReviewReport` accepts a non-negative integer minutes value (absent = valid for legacy reports; malformed = violation), and the `/amazing-pr-review` command records the start time at worktree-setup and writes the measured wall-clock minutes into the frontmatter.
- Added a **PR review time-budget system**: engine constant table `PR_REVIEW_TIER_BUDGETS` (wall-clock target + per-seat caps per tier) is the numeric SSOT, rendered as a budget block in `prReviewSeatPrompt` seat prompts.
- Added a **`mstar pr-review budget`** CLI command printing the per-tier budget table (`quick`/`default`/`deep`) for humans and drift checks.
- Added a **Budget column and a time-budget degradation ladder** (①read-depth ②seat topology ③display, with a never-degrade list) to `mstar-audit` PR-review prose and the `/amazing-pr-review` command.

- Version alignment with harness **3.6.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.2**.

## [3.6.1] - 2026-09-03

### Changed

- Version alignment with harness **3.6.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.1**.

## [3.6.0] - 2026-09-03

### Changed

- Version alignment with harness **3.6.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0**.

## [3.6.0-alpha.4] - 2026-09-03

### Changed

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

### Changed

- Version alignment with harness **3.6.0-alpha.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.6.0-alpha.1**.

## [3.5.1] - 2026-08-28

### Changed

- Version alignment with harness **3.5.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.5.1**.

## [3.5.0] - 2026-08-28

### Harness

- Added a pluggable **ArtifactStore** for JSON coordination docs: `status.json`, workflow snapshots, and project residuals now persist through `ArtifactStore.put` / `get` (default `FsStore` keeps the existing `{HARNESS_DIR}` paths and atomic-write semantics). Integrations can mount their own store in-process via `setArtifactStore` or per-command via `MSTAR_STORE_MODULE` / `--store` — filesystem paths only, URI schemes are rejected before `import()`.
- Added `mstar-harness persist <kind> --key <key> [--file <path>|--stdin] [--store <module>] [--schema <id>]` and `mstar-harness persist get <kind> --key <key> [--store <module>]` for `status` / `snapshot` / `residuals` / `review` / `json`, running the existing kind validators before put.
- Added a first-class **review JSON kind** (`mstar.review/v1`): `synthesizeReview` folds vetted findings into a validated envelope (verdict/tally from `computePrTally`), `mstar-harness persist review` validates the envelope before put (inspector M1 vocab rejected), and `pr-deep-review` / `amazing-pr-review` Stage 3 must persist the envelope — the Markdown report is the optional human copy.
- Made `FsStore.put` **fail loud on unpersistable envelope schemas**: a doc carrying an envelope `schema` id is now rejected with a canonical error instead of being silently dropped (FsStore persists `doc.payload` only); payload-internal `schema` fields are unaffected.
- Added optional **`ArtifactStore.list?(kind)`** enumeration: stores that cannot enumerate decline by omitting the member (callers probe `typeof store.list === "function"`, same pattern as `delete?`); `FsStore` implements it via the single kind→path table (missing backing file → `[]`, keys sorted ascending, every listed key round-trips through `get`, `json` kind throws the canonical usage error).
- Added the **`persist list <kind>`** CLI face: prints stored keys only (one per line, ascending, no header); `json` is rejected as a usage error before enumeration, and an injected store without `list` exits 2 (probed, never a TypeError).
- Added **`persist get --validate`**: reuses the put-gate validators on the fetched payload — stdout stays payload JSON only; notes (`validation: ok` / `json: parse-only`) and violations go to stderr; a miss or an invalid document exits 1.
- Added the **`persist delete <kind> --key <key>`** CLI face: idempotent (absent key is a no-op, exit 0, prints `deleted <kind>/<key>`), no confirmation prompt; an injected store without `delete` exits 2.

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

### Harness

- Deterministic static checks from the audit security review are now mechanical engine code with CLI entry points: `mstar audit secret-scan [path]` walks git-tracked files read-only through `scanSecrets` and prints `{file, line, type}` findings (never values), exiting 1 on any hit; patterns cover provider key shapes (AKIA/ASIA, sk-ant-, ghp_/github_pat_, sk_live_, sk-, xox[baprs]-, JWT, private-key blocks), never-commit filenames (`.env*`, `*.pem`, `*.key`, `id_rsa`, credentials/service-account JSON, git-credentials), CI/IaC leak shapes (Actions plaintext `env:` map entries and same-line assignments, Docker `ENV`/`ARG`, Terraform `password =`), while safe placeholders (`${ENV_VAR}`, `process.env.X`) are excluded. `mstar audit supply-chain [path]` runs `supplyChainChecks`: lockfile-missing / lockfile-duplicate across the known lockfile set, `action-unpinned` (`@main`/`@latest`, trailing-comment tolerant, SHA pins clean), and `pull_request_target-head` PR-head checkout; reachability triage stays with the reviewer.
- Credential patterns now have a single source of truth: `WHOLE_MATCH_PATTERNS` / `VALUE_PATTERNS` in `packages/engine/src/audit.ts` back both `redactSecrets` and `scanSecrets`, reconciling the engine-vs-prose drift — the engine table gained fine-grained GitHub PATs (`github_pat_`) and Stripe live keys (`sk_live_`). `scaffoldAuditPlan` wires `redactSecrets` over finding evidence/description so scaffolded plans honor the redaction promise, and `security-review.md` §6 collapses its duplicated pattern list to an engine-check pointer at `mstar audit secret-scan`, keeping only discipline prose.
- Programmatic deferred-PR backlog registration: `mstar status backlog-register` / `mstar status backlog-close` replace the hand-rolled python lock protocol in `skills/mstar-audit/references/pr-review.md`. The engine `appendProjectRegisterEntries` / `closeProjectRegisterEntry` run inside `withStatusWriteLock` with atomic temp+rename writes (crash-safe, fail-loud validation); same-day key bump (`-2`, `-3`, …) and entry-id uniqueness are enforced inside the lock (B-9).
- PR-review deterministic arithmetic and naming contracts moved from LLM hand-computation into tested engine code, exposed as the new `mstar pr-review` command group: `tally` (locked-formula tally/verdict/score + verbatim two-line chat header from accepted findings JSON), `report-path` (local-report/evidence filename resolver with same-day `-r2`/`-r3` collision escalation and never-fabricated SHAs), and `validate-report` (saved-report frontmatter validation: verdict-from-tally, score recompute, comments tri-state). `mstar-audit/references/pr-review.md` § Tally / § Local report archive naming / § Output shape now carry engine-check callouts pointing at these commands.
- PR-review external side effects became tested engine code behind new `mstar pr-review` commands: `post` (builds the GitHub Review plan via `planReviewPost` — owner/repo parsed from the PR url only, never `headRepository`; `event` locked to the literal `COMMENT`; `commit_id = headRefOid`; at-most-once 422 fallback folding exactly the rejected inline comments into the body), `worktree-setup` / `worktree-cleanup` (collision-free branch naming via `pickReviewBranchName`, explicit-refspec fetches, `preflightChangeset` gates where untracked-only changesets count, sidecar-guarded cleanup that removes the tree, prunes and deletes exactly the recorded review branch behind the report-saved gate), `size` (`prReviewSizing` ~100/~300/~1000 bands + Stage-1 seat plan, split advice, file-size watch) and `seat-prompt` (`prReviewSeatPrompt` skeletons: Hard Rules 4/5 verbatim, payload-return contract, no-verdict/no-post clauses, `<domain>-<seat>` slugs). Finding docs gained a programmatic hook: `mstar lint --type finding` backed by `validateFindingDoc` (`### [CATEGORY-NN]` numbering, category/effort/risk/confidence enums, evidence `path:line` shape; Merge-class presence/enum/placement with `--pr-variant`).

- Version alignment with harness **3.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.4.0**.

## [3.3.0] - 2026-08-25

### Changed

<!-- CN block intentionally omitted — engine/cli changelogs are EN-only; root bullets reused per .changes/README.md -->
- **Audit index security dispositions in `scaffoldAuditPlan`** (engine): the README index renderer now emits the documented **Needs verification** and **Hardening & checked notes** sections (new `needsVerification` / `hardeningChecked` options). On re-runs without those options, previously rendered entries are carried over from the existing README, so hand-added or earlier-run security leads, hardening notes, and checked-and-clean records survive the index rebuild instead of being silently dropped.
- **`mstar audit scaffold` accepts security dispositions** (cli): the findings file now also accepts an object form `{findings: [...], needsVerification?: [{lead, how, evidence?}], hardeningChecked?: [{kind, text}]}` (bare array still supported) and passes the dispositions through to the engine renderer, so CLI-scaffolded audit indexes include the security sections exactly as documented in `mstar-audit/references/security-review.md`.
- Added **`mstar harness scaffold [path]`** (default cwd): one-shot harness bootstrap — engine `scaffoldHarness` now also prebuilds `projects/_default/` (`roadmap.md` with valid `validateRoadmap` frontmatter + `## Direction` placeholder, and an empty `residuals.json` passing `validateProjectRegister`); the CLI appends the canonical `.gitignore` snippet when absent, writes a minimal `.mstar/AGENTS.md` when absent, and prints a created/skipped summary. Idempotent — re-running on an initialized tree only creates missing pieces.
- `mstar harness scaffold` is now `.mstarc`-aware: it scaffolds into the `.mstarc`-declared `harness_dir` (or the `MSTAR_HARNESS_DIR` override), lands `projects/_default/` under the resolved `project_dir`, and prints the resolved harness/project dirs. The canonical `.gitignore` snippet is appended only for the default `.mstar/` layout — custom harness layouts skip it. The fence now splices `.mstar/**` BEFORE existing `!.mstar/…` re-includes when the broad rule is missing (gitignore last-match-wins), keeping the re-includes effective.
- `mstar path resolve` failure guidance now points to `mstar harness scaffold` instead of `mstar init`.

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

- Hoisted the shared plan-output contract out of `references/codebase-audit.md` into the `mstar-audit` SKILL.md core as **`## Plan output (all variants)`**: write-only-on-selection boundary, `{PLAN_DIR}/audit-<date>/` layout (README index + numbered plan files), `plan.main.md` + plan-quality-bar enrichment, Status-block fields + status values, `git rev-parse --short HEAD` commit stamp, and the four handoff steps (promote / state machine / fast-track Prepare / SDD or inline dispatch). Both variants (`codebase-audit`, `pr-review`) and both commands (`/codebase-audit`, `/pr-deep-review`) now cite the core section; `pr-review.md` § Plan output carries no `codebase-audit.md` cites. Engine audit Status-block and scaffold validators repoint their spec cites to `mstar-audit SKILL.md § Plan output`, and `pr-review.md` § Evidence rules now cites `finding-format.md` § What disqualifies a finding. Closes residual R1 (hoist when a third variant arrives — that condition is now met by the `pr` variant) early.
- Renamed `mstar-plan-conventions` → **`mstar-conventions`** and `mstar-plan-artifacts` → **`mstar-artifacts`**: the two skills are general harness conventions (paths, artifacts), not plan-specific, so the `plan-` prefix was dropped. All live surfaces swept (`skills/**` load orders, index rows and cross-cites, `commands/**`, `AGENTS.md`, `README.md` + `README_CN.md` skill tables, `docs/cli.md`, `.cursor/` routing-eval fixtures + local validation, `scripts/` guards, engine/dsh/cli source comments and path literals, dsh test expectations). Historical changelogs and engine test-fixture prose are untouched — old names there are correct as historical record.

- Version alignment with harness **3.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.2.0**.

## [3.1.3] - 2026-08-23

### Harness

- **Engine public surface**: `redactSecrets` is no longer re-exported from the `@mstar-harness/engine` barrel (breaking for downstream imports of the bare package); the audit-module utility is now reachable via the new `@mstar-harness/engine/src/audit` subpath, and the `RedactResult` / `SecretFinding` types stay in the barrel. Barrel importers must migrate to the subpath.
- **dsh**: the audit seam (`packages/dsh/src/gates/seams.ts`) now imports `redactSecrets` from the `./src/audit` subpath instead of the barrel.

- Version alignment with harness **3.1.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.3**.

## [3.1.2] - 2026-08-21

### Harness

- **Anti-recursion fails closed on an empty host binding**: `dispatch.antiRecursionPrecheck` now returns a **critical** `dispatch.anti-recursion.empty-binding` violation when the host role-binding field (`omp task entry agent` / opencode `subagent` / cursor `subagent_type` / dsh `dispatchBinding`) is empty, omitted, or whitespace-only — the host cannot prove the dispatching agent is not recursing, so the dispatch must not proceed as if the NEVER red line held. `composeDispatchGate` no longer skips the precheck for empty bindings (the `if (agent !== "")` skip is removed); the precheck is the single decision point and runs for every Assignment-shaped text, including read-only (scout/explore) Assignments (no carve-out). A set binding equal to `Execute as` keeps the existing critical `dispatch.anti-recursion.self-type`; a set binding with an empty `Execute as` stays ok on the anti-recursion leg (field presence remains `validateAssignmentFields`' job).
- **OpenCode surface**: `validateDispatchAssignment` (via `composeDispatchGate`) now warns `dispatch.anti-recursion.empty-binding` at critical severity when the task tool carries no `subagent` / `subagent_type` key; under the Assignment's own `**Enforcement**: hard` the empty binding hard-blocks (`hardBlocked: true`). No `src` change — the hook already flows the default `""` binding through the engine composition.
- **dsh surface**: `dispatchGateCore` passes `config.dispatchBinding ?? ''` into the engine composition, so an unset binding now emits `dispatch.anti-recursion.empty-binding` (critical) on every Assignment-shaped dispatch — advisory in warn mode, `PreToolDecision { kind: 'deny' }` under hard. The boot-time warn string no longer claims the precheck is "skipped": an unset `dispatchBinding` under hard enforcement now fails closed until the binding is set. The Zod `dispatchBinding` schema is untouched.
- **Plan-Writing Path Gate closes the symlink-escape gap**: `assertPlanWritingPath` now compares the canonical path of an **existing** plan file against the canonical `{PLAN_DIR}` (the plans dir itself may legitimately be a symlink). A plan path that lexically sits under `{PLAN_DIR}` but `realpath`s outside it now returns a **high** `plan-path.symlink-escape` violation instead of `plan-path.ok`; internal aliases (`plans/alias.md` → `plans/real.md`) and whole-dir `plans/` symlink layouts still pass. Missing files (first write) stay lexical-only, and unexpected fs errors (EACCES etc.) degrade to the lexical verdict — the gate never throws. `plan-path.outside-plan-dir` and `plan-path.no-harness` semantics are unchanged.

- Version alignment with harness **3.1.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.2**.

## [3.1.1] - 2026-08-20

### Changed

- Version alignment with harness **3.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.1**.

## [3.1.0] - 2026-08-20

### Harness

- **Project-scoped research corpus**: theme research (surveys, epic roadmaps, third-party notes) now lives under `{PROJECT_DIR}/<id>/references/` — named as current by `mstar-project-governance` (Scope table), `artifact-storage-paths.md` (new path-SSOT row), and `knowledge-and-designs.md` (boundary: research ≠ specs ≠ knowledge ≠ iteration guides).
- **Engine filename listing**: `PROJECT_REFERENCES_DIR` + `listProjectReferenceFiles(projectDir)` in `packages/engine/src/project.ts` — sorted relative paths (root files + one-level subdirectory files; skips `roadmap.md` / `residuals.json` strays; missing dir → `[]`); directory metadata only, never file bodies, never a markdown schema.

- Version alignment with harness **3.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.1.0**.

## [3.0.1] - 2026-08-20

### Changed

- Version alignment with harness **3.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.0.1**.

## [3.0.0] - 2026-08-20

### Harness

- Harness dir is uniformly `.mstar/` across the repo: maintenance docs moved under `.mstar/docs/`, the legacy maintenance root is gone, and probe/override docs no longer reference a legacy root name. `harnessDir` / `MSTAR_HARNESS_DIR` semantics unchanged — explicit override wins; probe order stays `.mstar/` → `.agents/` → `.plans/`/`plans/`.
- `drift-lint` roadmap-citation exemption now recognizes `.mstar/`-prefixed citations (gitignored roadmap/ADR docs); engine/dsh/opencode source citations updated to the new path.
- `.mstarc` now supports every harness directory symbol under `[config]`: `plan_dir`, `sdd_dir` (per-plan base), `iteration_dir`, `knowledge_dir`, `specs_dir` (authoritative — skips the candidate chain) alongside `harness_dir`. The engine resolvers (`resolvePlanDir` / `resolveSddDir` / `resolveIterationDir` / `resolveKnowledgeDir` / `resolveSpecsDir`) honor them from the nearest `.mstarc` at the harness dir or its parent; `mstar_path_resolve` reports the knowledge dir too.
- `.mstarc` `[config] enforcement=hard|soft` declares the repo hard-gate policy (invalid values ignored). Precedence: explicit Config > Assignment `Enforcement: hard` header flag (dispatch only) > `.mstarc` > iteration compass > warn-only — `.mstarc` `soft` is a local rollback against a hard compass, `hard` hardens flag-less dispatches and gates. New engine `resolveMstarcEnforcement` / `resolveRepoEnforcement`; dsh gates, opencode hook and omp hook now compose the repo policy.
- New gitignored repo-local config **`.mstarc`** (`[config] harness_dir=<dir>`) lets repos with a non-default harness root declare it programmatically — `resolveHarnessDir` honors it above probing (explicit `opts.harnessDir` / `MSTAR_HARNESS_DIR` still win), `sddWorkspace` follows, and the canonical `.gitignore` snippets (engine / CLI init fence / plan-conventions) ignore `.mstarc` by default. Resolution order SSOT updated in `mstar-plan-conventions` § {HARNESS_DIR} 解析顺序.
- Tracked `*.ts` / `*.md` files no longer cite gitignored harness artifacts (paths under `.mstar/` — status.json, plans/, sdd/, iterations/, knowledge/, references/, archived/, docs/): engine/host/test comments and docs now reference `{HARNESS_DIR}` / the consumer default or drop the local path; the drift-lint `.mstar/`-citation exemption is removed (the guard now enforces the rule), and AGENTS.md codifies it.
- **v3 workflow lifecycle schema (engine)**: lifecycle state moved from root `status.json` `plans[]`/`residual_findings` into per-workflow snapshots (`{HARNESS_DIR}/workflows/<id>/snapshot.json`, `validateWorkflowSnapshot`) and project registers (`{HARNESS_DIR}/projects/<id>/residuals.json`, `validateProjectRegister`); the v2 root keeps only `version` / `updated_at` / active `workflows[]`. New dir resolvers `resolveWorkflowDir` / `resolveProjectDir`.
- **`mstar migrate` (CLI)**: one-shot v1→v2 tree migration (`migrateHarnessTree` / `applyMigratePlan`) — archives the v1 root to `archived/status.v1.json`, lifts every lifecycle into `workflows/<id>/snapshot.json`, seeds the project register + roadmap, replaces the root with the v2 commit point; idempotent re-run no-op; `--dry-run` prints the step plan and surfaces apply-time validator violations as warnings; exit codes 0/1/2; `--path` defaults to the resolved `{HARNESS_DIR}`.
- **CLI/tools/hook hard cutover to v2 inputs**: `status validate` (v2 root or snapshot), `status tech-debt` / `status findings-cleanup` (project register), `lease verify` / `lease verify-integration` / `iteration gate` / `worktree check` (workflow snapshot via `--workflow <id>`), `path resolve` (+ workflow/project dirs); `status archive-residuals` removed (error stub names the register close flow); `tools/mstar_*` and the omp/opencode Gate 1 hooks validate the three v3 coordination documents, with lazy-loaded P1-only engine exports so a stale published engine degrades to a warning instead of dropping the hook/tool.

- Version alignment with harness **3.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **3.0.0**.

## [2.4.1] - 2026-08-17

### Changed

- Version alignment with harness **2.4.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.4.1**.

## [2.4.0] - 2026-08-17

### Changed

- **Five-question lint runtime mode**: `lintFiveQuestion(body, mode?)` now supports `mode: "runtime"` (default `"authoring"`, non-breaking) with a locked `RUNTIME_HEADING_ALIASES` table — heading synonyms (e.g. `process`/`playbook` for Workflow, `hard rules`/`门禁` for Decision Rules, `output format`/`证据` for Evidence, `dependencies`/`关系` for References) that count as the canonical sections for shipped topic skills. `mstar skill lint` selects runtime mode for `mstar-*` skill dirs except `mstar-skill-authoring` (always authoring/strict); `mstar-harness-core` prints an explicit **exempt** row for the five-question checklist. Greenfield (authoring) lint still demands canonical headings.
- **Runtime corpus alignment**: 15 shipped `mstar-*` topic skills gained minimal annotations/thin sections (Evidence ×13, Workflow ×9, References ×6, plus `mstar-host`'s load-order/decision-rules gaps) derived from existing material — every runtime skill now passes runtime-mode five-question lint; `mstar-audit` needed zero edits. `skills/mstar-skill-authoring/SKILL.md` documents the alias map (runtime-mode semantics stay SSOT: aliases exempt mechanical lint, not content).
- **drift-lint Guard 5 (five-question corpus smoke)**: `bun run validation:drift` now loads every shipped runtime `skills/mstar-*/SKILL.md` (excluding `mstar-harness-core` and `mstar-skill-authoring`), strips frontmatter, and runs `lintFiveQuestion` in runtime mode — deleting a Step-3 aligned heading or losing runtime alias coverage fails CI (audit finding 5).
- **`mstar-skill-authoring` strict self-lint**: the fence-aware heading scan exposed the standard's own `SKILL.md` as a fence false-green (five-question coverage came only from the `## 默认 Body 结构` template code fence), so real `## Workflow` / `## 6 条作者原则（Decision Rules，必须遵守）` / `## 验证门控（Evidence，原则 4 + 6）` sections now answer the five questions honestly and `mstar skill lint skills/mstar-skill-authoring` passes strict (authoring) mode.

- Version alignment with harness **2.4.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.4.0**.

## [2.3.0] - 2026-08-16

### Harness

- **SDD fix-round mechanics**: `mstar-sdd` gains four mechanical rules for PM fix-wave dispatch and close-out — an **unverified round counts** (a fix round without verification evidence — reviewer not confirmed / report not on disk — is not clean; re-check and count the round, never enter the convergence branch), **full re-entry** (the next fix dispatch carries all open findings, including last round's unverified items; never slice a subset), **capped cross-round excerpt** (from round ≥2 the dispatch brief carries an excerpt of prior rounds' findings and dispositions — advisory ~500 words/round, ~1500 total, suggested values not hard limits), and **honest non-convergence** (open findings at wave close are listed in detail with an explicit re-feed-to-next-round or transfer-to-residual disposition — never silently closed). Folds Candidate C5 into `mstar-sdd` SKILL.md "After all tasks" + `references/file-handoffs.md` cross-reference (the per-task fix loop applies the same mechanics).
- **Residual fail-loud handoff contract**: `mstar-plan-artifacts` `status-and-residuals.md` now requires findings to pass engine validation before R# registration — `validateResidual` per entry and `validateStatus` for the whole file; malformed entries (non-object, missing any of the nine required fields id/title/severity/source/scope/decision/owner/target/tracking, or severity outside the enum) are **rejected** — fix and rewrite, never silent pass-through, downgrade-write, or write-then-patch. Folds Candidate C6; the architect-verified D-3 branch (covered-but-untested) is closed by backfilled non-object rejection regression tests in `packages/engine` at both the `validateResidual` level and the `validateStatus` aggregate level (engine suite 658 pass / 0 fail) — zero source diff, no new public API.
- **CLI `dispatch validate` non-ASCII literal fix**: bun-executed CLI bundles misdecode raw multi-byte UTF-8 in regex/string literals, so a legal `Branch policy: direct on main — <reason>` (em-dash) was reported as two false violations. Source literals across 20 `packages/engine` + `packages/cli` src files are escaped to `\uXXXX`, a post-build dist escaper guarantees bundle-level ASCII (bun build re-normalizes string escapes), a bundle-smoke regression test covers em-dash + ASCII separators, and `bun run lint:ascii-literals` plus a CI step guard against recurrence. The guard covers `packages/engine` + `packages/cli` source and the CLI dist bundle; the opencode dist bundle is not wired to the escaper — it is not run as a large bun bundle.
- **Regression-fixation paired-evidence reference**: new `mstar-skill-authoring/references/regression-fixation.md` — real artifact as test subject (built bundle / command sequences, not a source import), mock host hooks, dual-path assertion consistency, and fix solidification (reproduce → FAIL → fix → PASS → into the regression set); zero external dependencies, explicitly an optional heavy weapon (default stays P6 before/after + application case). SKILL.md gains the References pointer and syncs its verdict enum to the 4-value SSOT (Approve | Request Changes | Needs Discussion | Unconfirmed).
- **Ephemeral-citation lint (engine)**: new `findEphemeralCitations` scans skill text for short-lived citations — concrete task artifacts (`task-<digits>-(brief|report|fix-report|diff)`, incl. dot form `task-N.diff`) and SDD deeplinks (`.mstar/sdd/` / `.agents/sdd/` + concrete first segment) — while discriminating placeholder forms (`task-N-report`, `<plan-id>`, `{SDD_DIR}/…`, `.mstar/sdd/**` path globs): zero false positives on the current `skills/` corpus.
- **CLI `skill lint`**: third checklist `skill lint (ephemeral citations)` wired into `mstar skill lint` after the five-question checklist; each citation reports as a `skill.ephemeral.<kind>` violation (line + match + placeholder rewrite fix) and sets exit 1.
- **drift-lint guards**: docs audit-enum set-equality (docs/cli.md `<category>` row and README category-focus lists vs the engine `AUDIT_CATEGORIES` — catches fabricated tokens like `deps` and omissions like `bug` / `direction`), README.md / README_CN.md same-commit bilingual pairing over the push range, and a skills-corpus ephemeral guard reusing `findEphemeralCitations`; plus a `citesKnowledgeConventions` exemption for harness-local knowledge citations.

- Version alignment with harness **2.3.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.3.0**.

## [2.2.0] - 2026-08-13

### Changed

- **engine**: `resolveHarnessDir` now stops at the workspace root (roadmap §7c defect fix) — the upward probe keeps walking only while `dir` is at or below `opts.workspaceRoot`, so a harness dir above the workspace (e.g. the global `~/.mstar` CLI-install root) is never returned. The default boundary is the git top-level of the start dir (sync `git rev-parse --show-cdup`; non-git start falls back to the start dir itself — probes only itself, never upward; deliberate tightening). Explicit overrides (`opts.harnessDir` / `MSTAR_HARNESS_DIR`) short-circuit before the boundary and keep their authority.
- **Sync upstream v2.1.1**: merged the upstream `mstar-harness` v2.1.1 line into the dev-dsh branch — adds the `code-reviewer` role (read-only L2 SDD task reviewer / audit executor; replaces `generalPurpose` as the SDD per-task review seat, with generic fallback only when the role agent is absent on the host), ships the canonical default-ignore harness `.gitignore` format (`.mstar/**` + tracked re-includes `AGENTS.md` / `knowledge/` / `specs/`) across the engine, CLI `init` fence and bundled skills, and aligns all 11 version surfaces to 2.1.1.
- **engine**: `emitGitignoreSnippet` / `validateGitignore` / `HARNESS_PROCESS_GITIGNORE` now emit the default-ignore + re-include format instead of the flat per-directory ignore list; `ROLE_MAPPING` grows to 14 ids with `code-reviewer`.
- **bundle-assets**: re-synced `packages/dsh/harness-skills` / `harness-commands` from the merged `skills/` tree — the 6+ upstream-touched bundled skills and all `mstar-host/references/*.md` host adapters (cursor/kimi/omp/opencode/zcode) now carry the v2.1.1 wording (SDD task reviewer → `code-reviewer`).

- Version alignment with harness **2.2.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.2.0**.

## [2.1.1] - 2026-08-12

### Harness

- Canonical `.gitignore` snippet now default-ignores the whole harness dir (`<dir>/**`) and re-includes only the tracked results (AGENTS.md, knowledge/, specs/) — new process subdirectories are ignored automatically.

- Version alignment with harness **2.1.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.1.1**.

## [2.1.0] - 2026-08-12

### Harness

- Added a **`code-reviewer` role** (L2): a read-only seat for SDD per-task review and `Task category: audit` / `mstar-audit` execution. PM entry stays `/codebase-audit`; large-repo fan-out uses read-only `scout` / `explore` via Assignment `Delegation: allowed (scout/explore only, read-only)`.
- Wired `code-reviewer` into SDD per-task dispatch (named L2 reviewer id, `generic` fallback), audit routing (`mstar-harness-core`, `commands/codebase-audit.md`), engine `ROLE_MAPPING` (13→14), and the bilingual README role tables; `qc-specialist*` (L3) / QA (L4) semantics unchanged.

- Version alignment with harness **2.1.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.1.0**.

## [2.0.6] - 2026-08-10

### Changed

- Version alignment with harness **2.0.6**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.6**.

## [2.0.5] - 2026-08-10

### Changed

- Version alignment with harness **2.0.5**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.5**.

## [2.0.4] - 2026-08-09

### Changed

- Version alignment with harness **2.0.4**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.4**.

## [2.0.3] - 2026-08-09

### Changed

- omp plugin: in-process engine binding — model-callable mstar_* validator tools + blocking tool_call gate hook (Enforcement: hard only; commands shell-out stays as fallback).
- engine: `iteration.parseCompassFrontmatter` moved from CLI (shared single parser; CLI re-imports from engine).

- Version alignment with harness **2.0.3**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.3**.

## [2.0.2] - 2026-08-08

### Changed

- Version alignment with harness **2.0.2**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.2**.

## [2.0.1] - 2026-08-08

### Changed

- Version alignment with harness **2.0.1**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.1**.

## [2.0.0] - 2026-08-08

### Changed

- Added the **`@mstar-harness/engine`** package scaffold: a version-aligned workspace library (`zod` + `ajv`, `node:*` only, no `bin`) with a typed `ValidationResult` + `readHarnessVersion()` placeholder core, wired into the release surface list (10 → 11), changelog assembly, and root workspaces.
- **Engine hardening (QC fix wave, slice 1)**: lease location/orphan/dual-write verify (`lease.verify.*`) moved into `@mstar-harness/engine` (CLI `mstar lease verify` is now a thin wrapper); `archiveResiduals` gained a plan-id path-traversal guard, the status write lock, and append dedup; `withStatusWriteLock` gained an ownership guard (never removes another writer's lockdir), a `holder.pid` crash-diagnosis file, and fast-fail reentrancy detection; `readHarnessVersion` reads the module's own manifest first (published installs no longer regress to `0.0.0`); `tech-debt-rollup` parity now mirrors jq `//` exactly (`false`/`0` edges tested against the bash oracle); residual closed-lifecycle completeness (`closed_at` + `closure_note`) and plan-row `Done` ⇒ no-lease invariants added. Release prep now ensures the `@mstar-harness/engine` registry row + package-history link in root changelog heads.
- **Harness Workflow Engine positioning (iteration v2.0.0)**: unified engine-first descriptions across the 7 plugin manifests and the 4 package manifests; added `workflow-engine` / `workflow-enforcement` / `deterministic-workflow` / `harness-workflow` keywords to the root plugin manifest; re-framed README.md / README_CN.md around deterministic workflow gates enforced by a TS engine (not prompts alone) with judgment staying in `mstar-*` skills, plus a What-ships table (Harness Workflow Engine / mstar CLI / `mstar-*` skills / host adapters).
- **Engine zero-dependency**: pruned the phantom `ajv` runtime dependency (declared but never imported) and dropped `zod` by hand-rolling the compass frontmatter schema validator in `iteration.ts` (behavior preserved — same field semantics, violation codes, and messages; covered by the existing `validateCompassFrontmatter` suite); `@mstar-harness/engine` now has zero external runtime dependencies (`node:*` only), shrinking the install tree for CLI and OpenCode consumers.

- Version alignment with harness **2.0.0**.

See root [CHANGELOG.md](../../CHANGELOG.md) **2.0.0**.

### Added

- `design-md` module — `validateDesignTokenFrontmatter` (token-group/type checks per design-md-spec §1.5, `{path}` ref resolution), `assertLightDarkParity` (same key sets across light/dark), `completenessLevel` (MVP/Standard/Production with placeholder-driven upgrade suggestions).
- `audit` module — `validateAuditStatusBlocks` (Priority/Effort/Risk/Category/Depends on/Planned at enums), `redactSecrets` (conservative credential-pattern scan → `[REDACTED type@line in file]`, mstar-audit Hard Rule 4), `scaffoldAuditPlan` (audit-<date>/ README index + numbered plan files, monotonic numbering across re-runs).
- `compound` module — `validateSchemaYaml` (knowledge frontmatter vs schema.yaml rules embedded as constants, incl. category-mapping consistency), `referenceExists` (file-path existence + module-file heuristic for symbol refs), `assertIndexRows` (README.md index obligations), `scopeGuard` + `compoundRefreshScope` (compound-refresh scope SSOT).
- `roles` module — `validateRoleMapping` (13 role ids → `references/<role>.md` existence, shared-family contract for `fullstack-dev*` / `qc-specialist*`, parameter-table contract: reviewer_index exactly {1,2,3} with matching focus / `qc<index>` report_suffix), `lintLoadOrder` (every `mstar-*` topic skill declares `mstar-harness-core` in its Load Order / First action section).
- `host` module — `detectHost` (mstar-host ordered table cursor → opencode → omp → kimi → zcode → codex from tool-shape signals, `ambiguous` fallback), `resolveSkillRoot` (per-host skill-root resolution strings), type-only `HostAdapter` contract (optional `beforeStatusWrite` / `beforeDispatch` / `beforeMerge` + required `log`; no concrete adapters — pi/dsh deferred).
- `skill-authoring` module — `lintFrontmatter` (alias of `lint.lintSkillFrontmatter`, single parser), `lintFiveQuestion` (5-question body sections: Load Order / Workflow / Decision Rules / Evidence / References), `resolveAssetPath` (skill-relative asset-path instruction per host).
- `dispatch.parseAssignmentFields` exported (single Assignment header grammar, list-bullet acceptance folded in).
- `dispatch.parseAssignmentBranchForms` + `dispatch.parseBranchPolicyDirectOnBranch` — engine-owned branch-form grammar shared by CLI and host hooks (qc1 F-001).
- `dispatch.isReadOnlyAssignmentRole` — scout/explore read-only role detection (qc3 F-1).
- `worktree` git probes: bounded timeout (10s default, `MSTAR_GIT_PROBE_TIMEOUT_MS` env / per-call `timeoutMs`), fail-closed into `branch-probe-failed` on timeout (qc3 F-4).

### Changed

- `dispatch.validateAssignmentFields` keeps `assignment.presence.*` codes as aliases on the three core-field violations — one violation per missing field, single parser (qc1 F-002).
- `dispatch.validateAssignmentFields` flags dangling create-form typos (`create <new> from` / `create from <base>`) as `assignment.field.branch-missing-base` (qc2 S-1 / qc3 F-5).
- `dispatch.executionModeToN('targeted')` dedupes listed seats before counting — N = distinct seats (qc2 S-3).
- `worktree` L1 lease-equals-control, L2 track-path-collision and `assertControlVsFeaturePath` compare normalized paths (`path.resolve`) (qc2 S-4).

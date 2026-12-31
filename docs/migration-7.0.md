# Migrating to Morning Star 7.0

This guide covers the operator path from the 6-series line to 7.0. It lists the breaking changes, default changes, exact commands and refusals, and the recovery steps that apply after you upgrade. The durable command contract is [commands.md](commands.md) and [runtime-reference.md](runtime-reference.md); the decision bundle contract is [decision-bundle.md](../skills/mstar-prepare/references/decision-bundle.md). For the previous cutover and store backup mechanics, see [Migrating to Morning Star 6.0](migration-6.0.md).

## At a glance

| Item | Consequence | Section |
| --- | --- | --- |
| Legacy QC stack retired for Strict Review-Once | QC seat selection commands, exports, and role shells are removed. PR-bot repositories run zero local static review seats after writing; other repositories may run one optional `code-reviewer` round. `mstar init` moves recognized retired managed shells to `.bak` files; `mstar doctor` reports any remaining shell. | [Legacy QC stack retired for Strict Review-Once](#legacy-qc-stack-retired-for-strict-review-once) |
| Full skill exposure by default and core opt-in | Default installs expose every bundled skill, including the orchestration entries and topic skills. The `core` tier is an explicit opt-in (`--level core`, omp's `skillTier` setting, or `MSTAR_SKILL_LEVEL=core`). | [Full skill exposure by default and core opt-in](#full-skill-exposure-by-default-and-core-opt-in) |
| CLI-first default with 0 MCP tools | Default `init`, `setup`, and host plugin packages expose no MCP tools. Opt in with `--with-mcp`. | [CLI-first default with 0 MCP tools and explicit opt-in](#cli-first-default-with-0-mcp-tools-and-explicit-opt-in) |
| Direct Contract by default | Single-PR and single-write-track work runs without mandatory execution-store, plan-row, SDD-workspace, or acceptance-file ceremony. The Coordination Ledger activates only for multi-writer, stacked, or cross-session work. | [Direct Contract by default and the Coordination Ledger](#direct-contract-by-default-and-the-coordination-ledger) |
| Execution `store.db` retired for file-native `mstar run` | The `plan`, `workflow`, `session`, `iteration`, `sdd`, and `persist` command families and the execution `store.db` stack are removed with no aliases. Runs are file-native ledgers under `{HARNESS_DIR}/runs/<run-id>/`. Existing 6-series local or mirror `collaboration.db` lanes run a one-time `mstar store upgrade --operator <name>` (`v13 -> v14`); remote caches rebind through a reviewed `mstar store collaboration remote bind`. | [Execution store retired for file-native runs](#execution-store-retired-for-file-native-runs) |
| Top-level `mstar planboard` and three-tier memory | `{HARNESS_DIR}/planboard.md` is managed by top-level `mstar planboard show\|add\|done\|prune`; dated notes and `collaboration.db` form the other two memory tiers. | [Top-level planboard and three-tier memory](#top-level-planboard-and-three-tier-memory) |
| Decision bundle SSOT and cross-round Clean Cut | `goal-contract.md` frontmatter `decisions[]` owns authored Owner questions. Round N+1 requires cleaning terminal and abandoned items, bumping `revision`, and superseding prior receipts by canonical `decisionId`. | [Decision bundle SSOT and cross-round Clean Cut](#decision-bundle-ssot-and-cross-round-clean-cut) |
| Scoring V2 single delivery score | Gate Card head and metadata print one `0–100` delivery score (`scoring-v2.0-beta.4`). Sufficiency caps limit the score to `85` or `80` instead of multiplying by confidence; `Gate <floor> passed` requires a non-incomplete `ship it` verdict. | [Scoring V2 single delivery score](#scoring-v2-single-delivery-score) |
| Decision OS v2 and four-corpus governance | Tracked `{DECISIONS_DIR}` joins specs, knowledge, and ADRs as the fourth corpus. `mstar harness init --decisions` seeds the static `project-decision` router; lint, audit, and `skill-draft promote` validate and route normative decisions. | [Decision OS v2 and four-corpus governance](#decision-os-v2-and-four-corpus-governance) |
| Frontend visual delivery chain restored | `mstar-design-md` and `mstar-design-system` remain in the bundled skill set; `mstar verify` enforces visual captures, tracked fixtures, Owner waiver receipts, and offline `visual-compare/index.html`; `mstar view` renders `Prototype vs CP` comparisons. | [Frontend visual delivery chain restored](#frontend-visual-delivery-chain-restored) |
| Retired `design-md` command | `mstar design-md validate` is removed with no alias; use `mstar lint --type design-md <dir>` instead. | [Retired design-md command](#retired-design-md-command) |

## Legacy QC stack retired for Strict Review-Once

### Removed commands, exports, and shells

The legacy QC seat stack is removed with no compatibility alias:

- `qcreview.ts` and the QC seat exports `QC_SEAT_IDS`, `QC_REVIEWER_PARAMS`, `selectReview`, `assertDualIdentity`, `executionModeToN`, and `assertQcAlignment` are removed from the engine. `decideDelegation` remains exported.
- `mstar review seats`, `mstar review validate-qc-report`, and `mstar worktree qc-alignment` are removed. Invoking a retired command fails as an unknown command with exit `2` and code `command.invalid-input`. Use `mstar review --help` to list the remaining `review` actions, and [commands.md](commands.md) for the current command catalogue.
- Retired role shells and documents are gone: `agents/qc-specialist*.md`, `agy/agents/qc-specialist*.md`, `codex/agents/qc-specialist*.toml`, `skills/mstar-review-qc/`, `skills/mstar-roles/references/qc-specialist*`, and `packages/dsh/workflows/mstar-qc-dual.js`.

### Review lenses and Strict Review-Once

The review lenses now live in `skills/mstar-audit/references/` as [deep-review-lenses.md](../skills/mstar-audit/references/deep-review-lenses.md), [deep-module-vocabulary.md](../skills/mstar-audit/references/deep-module-vocabulary.md), and [overdesign-judge.md](../skills/mstar-audit/references/overdesign-judge.md). They are wired into [code-reviewer.md](../skills/mstar-roles/references/code-reviewer.md) and [pr-review.md](../skills/mstar-audit/references/pr-review.md).

Strict Review-Once applies to post-write review:

- **PR-bot repositories:** zero local static review seats after writing. Do not run a local static re-review of bot-fix deltas after the PR opens.
- **Repositories without a PR bot, or offline repositories:** you may optionally run one unified `code-reviewer` round.

### `mstar-inspector` compatibility

The `mstar-inspector` review contract is unchanged. `MSTAR_REVIEW_V1_PAYLOAD_SCHEMA` remains exported from `@mstar-harness/engine/review-qc`. The engine modules `prreview.ts`, `prreview-scoring.ts`, `pr-checks.ts`, and `audit.ts` and the `review` command family remain, minus the two removed `review` actions listed above.

### Retired managed role shell cleanup

On Codex and Antigravity (`agy`), `mstar init` moves recognized retired managed shells (`qa-engineer`, `product-manager`, `qc-specialist`, `qc-specialist-2`, and `qc-specialist-3`, as applicable to the host) to UUID-suffixed `.bak` files outside discovery. `mstar doctor` reports any remaining managed shell and names the matching `mstar init` command. Unrecognized, customized, and symlinked files are preserved in place and reported rather than moved.

Preserve your own recovery copies before upgrading. There is no automatic rollback for retired role shells beyond the preserved `.bak` files.

## Full skill exposure by default and core opt-in

Default skill exposure is the `full` tier: every bundled skill, including `orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`, and the remaining `mstar-*` topic skills, is exposed out of the box with no `mstar init` step.

The `core` tier is an explicit opt-in. It contains only:

- `CORE_ENTRY_SKILLS`: `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, and `drt` (6 skills).
- `COMPANION_SKILLS`: `bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, and `why` (9 skills).

Hosts apply the opt-in differently:

| Host | Default and core registration |
| --- | --- |
| OpenCode | Registers the single `harness-skills/` tree by default. Set `MSTAR_SKILL_LEVEL=core` to filter to the core tier at load time. |
| omp | Ships all skills in `skills/` and exposes `full` by default. Run `omp plugin config set @mstar-harness/omp skillTier core` (or set `MSTAR_SKILL_LEVEL=core`) to hide non-core Morning Star skills from the listing; `/skill:<name>` and `skill://<name>` stay loadable. `mstar init --target omp` no longer writes project `.omp/settings.json`. |
| dsh | Mounts its single `harness-skills/` corpus on every level and records explicit `--level core` in an init note only. |

To opt into the smaller core tier:

```bash
mstar init --target <host> --level core
```

## CLI-first default with 0 MCP tools and explicit opt-in

Default `mstar init` and `mstar setup` installs, and default host plugin packages, expose **0 MCP tools** and ship no `mcp.json` or `mcpServers` wiring. Use the CLI and bundled skills by default.

Default 0 MCP tools applies to fresh installs and default host package wiring. An upgrade preserves an existing MCP launcher: `mstar init` without `--with-mcp` does not remove a previously configured `mcpServers` entry, such as OpenCode's `mcp.servers["morning-star"]` with its pinned CLI version, so the host keeps exposing tools through that older launcher. To stay at 0 MCP tools, remove the existing launcher from the host configuration yourself. To refresh it to the new CLI version, rerun `mstar init --target <host> --with-mcp` (with optional `--mcp-profile runtime|full`). Confirm the reported state with `mstar doctor --target <host>`.

To opt in to MCP wiring on `init`, pass `--with-mcp` and optionally `--mcp-profile`:

```bash
mstar init --target <host> --with-mcp
mstar init --target <host> --with-mcp --mcp-profile full
```

`--mcp-profile` accepts `runtime` (default) or `full`. Passing `--mcp-profile` without `--with-mcp` is refused with `error: --mcp-profile requires --with-mcp.`; add `--with-mcp` or drop `--mcp-profile` and rerun. `mstar setup --with-mcp` reports the MCP opt-in in its readiness report without writing host files.

`mstar mcp` remains directly usable from a shell or a manual host launcher:

- Default profile `runtime` publishes six folded tools: `mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view`, and `mstar_schema` (covering `status`, `run`, `planboard`, `verify`, `view`, and `schema` command ids). Start it with `mstar mcp` or `mstar mcp --profile runtime`.
- `--profile full` adds the other MCP-published families and maintenance actions (`mstar mcp --profile full`).
- CLI-only `store.*`, `view.decide`, and `skill-draft.*` commands stay off MCP on both profiles. Run them from a shell.

`mstar doctor --target <host>` checks default 0-MCP installs and names `mstar init --target <host> --with-mcp` as the recovery when MCP is expected.

## Retired design-md command

`mstar design-md validate` is removed and has no alias. Validate design tokens, parity, and completeness with `mstar lint --type design-md <dir>` instead.

## Direct Contract by default and the Coordination Ledger

Direct Contract is the default for single-PR and single-write-track work. Its sequence is:

1. Write the Goal Contract and Pre-impl Falsifiers.
2. Lock the failing black-box tests.
3. Implement the change.
4. Run one bounded read-only `verifier` pass on the host or session default model.
5. Finish with Review-Once as described in [Strict Review-Once](#review-lenses-and-strict-review-once).

Direct Contract requires zero mandatory execution-store, plan-row, SDD-workspace, or acceptance-file ceremony. Locking verification on the same model never skips the `verifier` pass.

The Coordination Ledger activates only when you have two or more writers (`N >= 2`), stacked iterations, or cross-session recovery. It owns writer ownership, interfaces, merge order, Steering Memos, and checkpoints for those cases.

Skill triggers apply in both modes:

- [mstar-prepare](../skills/mstar-prepare/SKILL.md) triggers before any non-trivial feature, change, or fix, including direct units.
- [mstar-coding-behavior](../skills/mstar-coding-behavior/SKILL.md) and [mstar-verification](../skills/mstar-verification/SKILL.md) state their own implementation and post-implementation verification scope.

## Decision bundle SSOT and cross-round Clean Cut

`goal-contract.md` YAML frontmatter `decisions[]` is the single source of truth (SSOT) for authored Owner questions. The full field and precedence rules are in [decision-bundle.md](../skills/mstar-prepare/references/decision-bundle.md).

Each item supports:

- `key` and `kind` (`choice` or `lock`) are required. `title` defaults to `key` and `prompt` defaults to an empty string. A `choice` item without a usable option is omitted; a `lock` needs no options.
- Optional fields: `rationale`, `status`, and per-item `revision` or `target_revision`.
- `options`: an array of `{ id, label, recommended }` objects. Plain string arrays are accepted and receive deterministic slug ids; an option object without `id` derives its id from `label`.

Items whose `status` is `resolved`, `decided`, `closed`, or `archived` (case-insensitive) are skipped by extraction and never appear as pending.

### Keep frontmatter and chat aligned

A decision receipt consumes only the exact `decisionKey` and `targetRevision` it names. Align the bundle and your chat questions on every round:

1. Write or edit frontmatter `decisions[]` in `goal-contract.md` first.
2. Run `mstar view decisions --pending --bundle <id>`.
3. Mirror exactly those pending items in chat, including each item's `decisionKey`, `targetRevision`, prompt, and options. Ask no extra chat-only Owner questions and leave no stale item active in frontmatter.

### Cross-round Clean Cut before Round N+1

Before asking Round N+1 questions, clean the bundle from Round N:

1. Mark decided items `status: resolved`, or move them with their outcomes into `## Settled Decisions` in the body and remove them from `decisions[]`.
2. Remove abandoned questions.
3. Bump `revision`, and bump `prototype_revision` as well when the prototype changed.
4. Re-run `mstar view decisions --pending --bundle <id>` and confirm it lists only the Round N+1 questions and current package cards.

### Cross-round supersession and API reads

When an earlier-round active receipt exists for the same decision key, pending items from `mstar view decisions --pending --bundle <id>` and `GET /api/decisions` expose `supersedesDecisionId` and `priorRevision`. Pass the canonical `decisionId` (not the `receiptId`) to supersede the prior receipt:

```bash
mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action> --supersedes <decisionId>
```

Add `--option <id>` when the action selects one option. The API field `supersedesDecisionId` maps to the receipt field `supersedes`.

Submitting a decision key that already has an active receipt without `--supersedes` refuses with `view.unknown-supersedes`. Submitting a decision that is not pending at `--revision` refuses with `view.stale-decision`. Both refusals direct you back to `mstar view decisions --pending` to read the current `supersedesDecisionId` and `targetRevision`. Changing a revision alone does not supersede an earlier-round receipt.

`GET /api/packets` and `GET /api/decisions` accept `?refresh=1` to invalidate cached responses. If the file watcher fails, the workbench falls back to directory reads. In the Chinese UI, the `request-changes` label is unified as `要求修改` across buttons, receipt history, and chrome.

## Scoring V2 single delivery score

Scoring V2 moves to `scoring-v2.0-beta.4` (`SCORING_V2_SCORE_VERSION`) with one delivery score. The review payload schema stays `mstar.review/v1`: the change is additive and requires no D1 database migration.

On Gate Cards, the card head and metadata line print only the single `0–100` delivery score. The side-by-side confidence percentage no longer appears in the head or metadata. The exports `computeReviewConfidence`, `confidenceTitleTier`, `readTallyConfidence`, and `evaluateReviewGate` remain exported with unchanged behavior.

`computeDeliveryScore` applies soft caps through `DELIVERY_SUFFICIENCY_CAP_CEILINGS` instead of multiplying `score × confidence`:

| Cap code | Score ceiling |
| --- | --- |
| `quick-depth` | `85` |
| `truncated-scopes` | `85` |
| `context-incomplete` | `85` |
| `partial-seat-coverage` | `85` |
| `high-risk-unverified` | `80` |
| `incomplete-verdict` | `80` |

When several caps are active at once, the lowest ceiling applies. `DeliveryScoreResult.caps` lists the active cap codes in canonical `SCORING_V2_CAP_CODES` order, and the score band is recomputed from the capped score.

The collapsed `Score breakdown` section keeps the 4-dimension table and the confidence and calibration notes. It adds one line, `Delivery score cap: <ceiling> (see confidence limits).`, only when caps are active on a capped score version.

### Gate head Override Invariant

`renderVerdictHead` enforces an Override Invariant: the `Gate <floor> passed` suffix renders only when `verdict` is `ship it` and `incomplete` is undefined. A `needs fixes`, `blocked`, or `incomplete` review never renders `passed`, even when its score meets the floor. Callers may pass `RenderReviewMarkdownOptions.gatePassed` (for example `evaluateReviewGate(...).pass`) to supply a computed gate decision; a non-`ship it` or incomplete review still never renders `passed`.

## Decision OS v2 and four-corpus governance

The document corpus now has four tracked layers: knowledge (`{KNOWLEDGE_DIR}`), specs (`{SPECS_DIR}`), ADRs (`{ADR_DIR}`), and decisions (`{DECISIONS_DIR}`). `{DECISIONS_DIR}` carries the normative tie-breakers, subsystem goals, autonomy tiers, and boundary precedents; [mstar-doc-corpus](../skills/mstar-doc-corpus/SKILL.md) owns the layer boundaries. Resolution order is `.mstarc` `[config] decisions_dir`, then `.agents/decisions/`, then `docs/decisions/`; a non-empty `docs/decisions/` wins when the `.agents/` default is absent or empty. Resolve the path with `mstar harness paths` before writing.

`mstar harness init --decisions` opts in to the corpus. It seeds the fixed, read-only `.agents/skills/project-decision/SKILL.md` router and `{DECISIONS_DIR}/` starter documents (`principles.md`, `goals.md`, `autonomy.md`, `precedents/README.md`), pinning only unpinned opening `sync_commit` frontmatter on rerun. `--compass` and the retired `.agents/skills/{design-principles,project-goals}/SKILL.md` seeds are removed with no alias; `mstar lint --type repo-skills` treats `project-decision` as a static built-in router skill.

| Command | What it does |
| --- | --- |
| `mstar lint --type decisions` | Validates the resolved `{DECISIONS_DIR}` corpus: frontmatter `kind`/`sync_commit`/`covered_paths`, balanced fences, zero local-harness leaks, `sync_commit` drift, the subsystem goals table, `L0`/`L1`/revocation declarations, precedent filename and frontmatter, and a non-blocking 80-line advisory. Symlinked paths refuse `decisions.symlink-refused`. |
| `mstar audit health [--project-dir <abs>] [--harness <abs>]` | Read-only decision-corpus and subsystem health miner: checks `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` and active `precedents/*.md` for `sync_commit` drift, line budget, autonomy tiers, and subsystem goals; advises `decisions.router-missing` when the router is absent and refuses `audit.health.decisions-missing` when the corpus is absent; summarizes active `owner-decisions.md` overrides and `planboard.md` counts, and emits zero-write `mstar planboard add` suggestions. |
| `mstar audit decision-eval init\|lint\|score` | File-native close-call decision calibration evaluation. `init` scaffolds blind `packets/` separated from `sealed/` ground truth (optional `--from-overrides`, `--force`); `lint` runs read-only leakage, schema, and balance pre-flight checks; `score` scores Arm B (`--arm-b <file>`, required) and optional Arm A (`--arm-a <file>`). `--dir <abs>` defaults to `{HARNESS_DIR}/evals/decisions`. |
| `mstar audit drift --include-decisions` | Scans `{HARNESS_DIR}/{notes,evidence}` for active `owner-decisions.md` overrides, revisions, and sanitized notes and emits `decisionOverrides[]`; target sketches point at `{DECISIONS_DIR}/precedents/` or the core files. |
| `mstar skill-draft promote` | CLI-only: re-lints and budget-checks a draft, then writes it only to an explicit destination — `--to precedent` (`{DECISIONS_DIR}/precedents/`, requires `--principles <P1,P2>` and `--source-type <owner-decision\|override\|adr\|pr-disagreement>`), `--to knowledge` (`{KNOWLEDGE_DIR}/`), `--to workflow-skill` (`.agents/skills/<name>/`), or exclusive `--target <dir>`. Omitting both refuses `skill-draft.destination-required`; an existing target requires `--force`. For `--to knowledge`, `--category` and `--severity` default to the draft frontmatter or `best-practices` / `low`, and an invalid category or severity refuses `skill-draft.knowledge-path-invalid` against the 10-category allowlist (`api-design`, `architecture-patterns`, `best-practices`, `conventions`, `design-patterns`, `developer-experience`, `documentation`, `testing-patterns`, `tooling-decisions`, `workflow-patterns`). |

`mstar skill-draft generate --name <slug>` accepts one structured source in place of repeatable `--input <file>` (the four input modes are mutually exclusive): `--from-drift <json-file>` (a drift candidate from an `mstar audit drift` JSON report, with `--key <rootCauseKey>` selecting one candidate when several exist), `--from-issue <id,id,...>` (comma-separated issue IDs read read-only from `collaboration.db`), or `--from-knowledge <doc-path>` (a regular `.md` document verified inside resolved `{KNOWLEDGE_DIR}`). For precedent promotion, `mstar skill-draft promote` also takes optional `--reconsider-trigger <text>`, `--subsystems <csv>`, and `--covered-paths <csv>` (which pins `sync_commit` to `HEAD`), and for knowledge promotion optional `--module`, `--category`, and `--severity` (category and severity default to the draft frontmatter or `best-practices` / `low`; an invalid value refuses `skill-draft.knowledge-path-invalid`).

`mstar harness sync-agents [--project-dir <abs>] [--apply]` previews (default dry-run) or writes (`--apply`) the idempotent `<!-- mstar:repo-skills:start/end -->` index block in root `AGENTS.md` from regular `.agents/skills/*/SKILL.md` directories (rejects symlinks, includes no plugin skills, never touches `CLAUDE.md`). A missing `AGENTS.md` is created (`mode: "create-file"`) and a markerless file has the block appended (`mode: "append-block"`); only duplicated, unbalanced, or reversed markers refuse `harness.sync-agents.markers-invalid`. `mstar harness init` only scaffolds harness/corpus files and returns its report; run `mstar harness sync-agents --apply` and `mstar setup --check` afterward as separate follow-up steps.

## Execution store retired for file-native runs

The execution-state `store.db` stack is removed with no compatibility shim or alias. Execution state is now file-native under the resolved runs root `{RUNS_DIR}` (default `{HARNESS_DIR}/runs/`, overridable by `.mstarc` `[config] runs_dir`), one directory per run at `{RUNS_DIR}/<run-id>/`:

- `ledger.json` — machine-readable run id, base, target, mode (`single` | `multi` | `stack`), optional linked plan id, track list (worktree, branch, owned paths, predecessors, status, PR, head, landing proof) and archive record.
- `ledger.md` — generated human-readable summary; never hand-edit it.
- `merge.lock` — short-lived `O_EXCL` lock (`{pid, trackId, acquiredAt, host}`) held while `mstar run land` or `mstar run archive` writes.

Five top-level verbs replace the retired families:

| Verb | Purpose |
| --- | --- |
| `mstar run init` | Create a run ledger (`--id`, `--base`, `--target`, `--mode`, optional `--plan`). |
| `mstar run track` | Add or update a track; mechanically refuses overlapping `worktree`, `branch`, or owned paths with `run.ownership-conflict`. |
| `mstar run status` | One-command cold resume: aggregates the ledger, live Git state, open `mstar verify` Steering Memos, and pending `mstar view` decisions. |
| `mstar run land` | Acquire `merge.lock`, enforce stacked predecessor order (`run.stack-order-violation`), prove the track landed in Git through `proveLandedDelivery` (ordinary merge, ancestry, squash tree equality, or accepted-snapshot path content), and record the landed SHA. |
| `mstar run archive` | Mark the run terminal (`--outcome completed\|stopped\|failed`, `--reason`); refuses an active live lock with `run.merge-lock-active`. |

Stale-lock recovery is explicit: `--force-stale-lock` recovers a dead holder and still refuses a live same-host holder (`run.merge-lock-live`). Direct Contract single-track work never creates `runs/`.

### Removed surfaces and replacements

| Removed | Replacement |
| --- | --- |
| CLI families `plan`, `workflow`, `session`, `iteration` (including `iteration.planboard`), `sdd`, `persist` | Unknown commands (exit `2`, `command.invalid-input`). Use `mstar run`, top-level `mstar planboard`, `mstar verify`, `mstar issue`, and `mstar milestone`. |
| `{WORKFLOW_DIR}` / `workflows/` | `{RUNS_DIR}` / `runs/`. |
| `mstar verify --workflow <id>` | `mstar verify --run <id>` (every verify verb that carries the run selector). |
| MCP `mstar_plan` tool | `mstar_run`; runtime profile also publishes `mstar_planboard`. |
| `@mstar-harness/engine/workflow` subpath export | `@mstar-harness/engine/run`. |
| `mstar_coordinator` / `mstar_plan_bind` / `mstar_execution_clear` host tools | Removed; host plugins and hooks use stateless gates (`evaluateHostWriteGate`) and host-local file state under `{HARNESS_DIR}/evidence/`. |
| Cross-authority 2PC (`cross-authority-move`, `collaboration-operations`, `store composite-abandon`, `issue move`) and pre-5.0 combined-store cutover branches | Removed. `collaboration.db` keeps `local`/`mirror`/`remote` modes, issues, milestones, and GitHub/Linear `issue-sync`; `issue-sync`, `issue`, `milestone`, `store upgrade`, `store backup`, and `store collaboration adopt|restore|bind|show|withdraw|remote` remain. |

### Recovery and what is preserved

- **Collaboration data is preserved across a schema upgrade.** Take a verified collaboration backup with `mstar store backup --out <abs-manifest>` before upgrading. Issues, milestones, and provider bindings in `collaboration.db` are preserved, while 7.0 advances the local and mirror collaboration schema from `v13` (the 6-series schema) to `v14` (lightweight remote clean cut; `packages/engine/src/kernel/collaboration-v14.ts`). After installing 7.0, ordinary reads (`mstar issue list`, `mstar milestone list`) on a pre-7.0 (`v13`) local or mirror lane fail closed with exit `1` and code `collaboration.upgrade-required` until you run `mstar store upgrade --operator <name>` once (pass `--harness <abs>` when selecting a non-default control harness). After upgrading (`fromVersion: 13` -> `toVersion: 14`, `authorityState: "active"`), existing issues, milestones, and provider bindings read cleanly. A remote cache is derived observation state and is never upgraded in place: replace a pre-7.0 cache with a reviewed `mstar store collaboration remote bind --harness <abs> --input <file|->` followed by a fresh observation.
- **Execution state is disposable and is not migrated.** Finish in-flight work on the 6-series CLI or restart it under file-native `mstar run`; a leftover earlier-line `{HARNESS_DIR}/store.db` is never read by 7.0 (host write gates refuse direct writes to it). Move it aside once you no longer need it as history.
- **Refusals name the way out.** A retired invocation fails as an unknown command; `mstar --help` lists the surviving families, and `mstar schema --family <name>` prints each family's current actions.

## Top-level planboard and three-tier memory

`{HARNESS_DIR}/planboard.md` is managed by a top-level command family with no execution-store dependency:

| Verb | Purpose |
| --- | --- |
| `mstar planboard show` | Read the board and report pointers and drift (`malformed`, `stale`, `missing`, `overdue`, `unverified`). Writes nothing and exits `0` for every finding class. |
| `mstar planboard add` | Add one captured issue pointer (`--issue <id>`) or candidate (`? <text>`), creating the board with a default `review_after` when absent; `--evidence` is optional. |
| `mstar planboard done` | Remove one entry by line number, issue id, or unique substring; refuses an ambiguous selector and lists matching lines. |
| `mstar planboard prune` | Remove stale (`closed`/`resolved`/`waived`/`duplicate`/`superseded`) and missing captured entries in one shot (`--dry-run` reports only). |

The three memory tiers are distinct homes:

1. **Short-term working memory** — `{HARNESS_DIR}/planboard.md` answers "what should I do right now?"; add and clear entries as you work.
2. **Long-term dated notes** — `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` holds research, drafts, and daily notes; it is not the single to-do entry.
3. **Structured collaboration** — `collaboration.db` owns repository Issues and Milestones plus GitHub/Linear sync.

The retired `iteration planboard` subcommand has no alias; use `mstar planboard`. `## Captured` pointers are checked strictly against `collaboration.db` (or the remote observation snapshot); `## Candidates` notes may omit evidence.

## Frontend visual delivery chain restored

The frontend visual delivery chain returns to the default install and gains hard verification gates:

- **Design and visual skills stay bundled:** `mstar-design-md` and `mstar-design-system` are in `CORE_ENTRY_SKILLS` alongside `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, and `drt`, plus the nine companion skills, and are part of the default `full` exposure.
- **Verification flags:** `verify init` and `verify packet` accept `--surface <visual|behavioral|none>`; `verify init`, `verify packet`, and `verify record` accept `--fixture-file <abs-path>`; `verify packet` also accepts `--owner-waiver-receipt <OD-NNN|dec-...>` (with optional `--owner-decision-file`). Under the visual surface with a confirmed prototype, both prototype and CP renders are required (`verify.visual-captures-missing`); a fixture must be readable and tracked (`git ls-files`; a newly staged file passes; else `verify.fixture-not-tracked`); an in-slice or `--deferred` prototype waiver needs an active Owner decision receipt (`verify.prototype-waiver-unattested`, scanned on both `--in-slice` and `--deferred`).
- **Verification closed-loop hardening:** `verify packet` rejects `code-review.md`, diff/review/source extensions, and prior-verdict text (`verify.packet-contaminated`) and redacts secrets; `verify record` requires canonical `--packet` provenance and `--packet` for `on-track` on visual/behavioral surfaces (except `verify journey`); `verify resolve-memo` requires a post-failure on-track attempt for `fixed-and-reverified` (no `--reason` bypass) or a non-empty `--reason` plus matching Owner receipt for `owner-waived`, and does not waive checkpoints on `plan-reopened`; `verify resolve-memo` / `verify unlock-tests` refuse leaf seats (`verify.leaf-seat-forbidden`); `mstar run land`, `mstar run archive`, and `mstar pr merge-gate` refuse while an open Steering Memo exists (`coordination.steering-unresolved`); shared host write gates refuse tamper-locked paths (`write.tamper-lock`, `write.tamper-lock.manifest-invalid`) and protected verification state (`write.verification-state-protected`). Details live in [docs/commands.md](commands.md) and [docs/runtime-reference.md](runtime-reference.md).
- **Blind packets** carry deterministic `## Visual Captures` sections and a self-contained offline `visual-compare/index.html` comparison bundle.
- **`mstar view`** renders native `Prototype vs CP` side-by-side and curtain comparisons with EN/ZH labels.
- **Conditional design-system skill seeding:** `mstar harness init` seeds `.agents/skills/design-system/SKILL.md` only when `DESIGN.md` or `design-system/` exists (backend and CLI repositories receive no file). `mstar design-md init-skill [--project-dir <abs>] [--force]` seeds or refreshes that read-only, zero-CLI skill with `sync_commit` set to `HEAD` and refreshes only the interior of an existing root `AGENTS.md` `mstar:repo-skills` marker block (never `CLAUDE.md`).
- **Design-system CSS checks:** `DESIGN.md` frontmatter `designSystem.generatedStylesheet` and `designSystem.consumerRoots` make `mstar lint --type design-md` resolve custom properties declared in the generated stylesheet (inheriting `:root` tokens into the dark theme), scan consumer files for dangling `var(--*)` and Tailwind `bg-(--*)`, and refuse missing, unreadable, or symlink-escaped stylesheet declarations with recovery text. `.mstarc` `[config] design_system_check=<cmd>` records a repo-owned check command that lint surfaces and never auto-executes.

## `mstar view` visual-compare fixes

- Evidence comparison is contained (`.ev-stage` overflow guard, `min-width: 0` containers, wrapping path chip) and replaces the flat button strip with a compact searchable, grouped scenario selector.
- Initial selection prefers `Prototype vs CP` pairs with the latest captured CP, and the title reflects the actual pair (`Prototype vs CP` or `Base vs CP`).
- `visual-compare/index.html` (root and `cp-N/<attempt>/`) is indexed as a non-prototype `report` file, served through a packet-scoped sandbox capability in a contained iframe, and never enters prototype slots; `mstar view serve --file` can preview it.
- Sidebar and right-dock content stays contained at 1440×900 and 1280×800.

## Skill corpus slimming and clean cut

- 27 runtime skills were slimmed and cleaned to the file-native surface (`mstar run`, top-level `mstar planboard`, `mstar verify --run`, `{RUNS_DIR}` ledgers, and the three-tier memory architecture).
- `mstar-artifacts` deleted `workflow-close.md`, `plan-management.md`, and `plan-workflow-lifecycle-contract.md`, replaced `status-and-residuals.md` with `severity-and-findings.md`, and merged close-out into `plan-files-and-reports.md`.
- `mstar-sdd` is three files, and `mstar-iteration` is roughly half its former size; `mstar-use-cli` and `mstar-conventions` were rewritten around the current surface.
- Browser verification prefers `ego-browser`; when falling back to `agent-browser` or headless Chromium, every session must be closed before exit so no orphaned browser process remains.
- PR review triage is Goal-Contract-first: fix real bugs, and decline and resolve threads that demand retired shims, aliases, or `store.db` fallbacks.

## Verification and rollback

After updating the CLI and host plugins, restart or reload each host and verify the install:

```bash
mstar doctor --target <host>
mstar run status --run <id>
mstar planboard show
mstar view decisions --pending --bundle <id>
```

- Run `mstar init --target <host> --level core` if you want the smaller `core` skill tier (see the host table in [Full skill exposure by default and core opt-in](#full-skill-exposure-by-default-and-core-opt-in) for how each host applies it).
- Run `mstar init --target <host> --with-mcp` if you want MCP wiring, then rerun `mstar doctor --target <host>` to confirm the reported state.
- Run `mstar view decisions --pending --bundle <id>` before mirroring Owner questions in chat or passing a `--supersedes` id.
- Run `mstar planboard show` and `mstar status snapshot` to confirm the file-native surface is readable; `mstar verify status --run <id>` reports open Steering Memos.
- Repositories upgrading an existing 6-series local or mirror `collaboration.db` must run `mstar store upgrade --operator <name>` once before `mstar issue` or `mstar milestone` reads; remote caches are replaced through a reviewed `mstar store collaboration remote bind --harness <abs> --input <file|->` followed by a fresh observation.

Retired role shells have no automatic rollback beyond the UUID-suffixed `.bak` files that `mstar init` preserves. Keep your own recovery copies of host configuration and customized role files, and a verified collaboration backup (`mstar store backup`), before running the 7.0 upgrade. For prior-line release notes and store backup rules, see [migration-6.0.md](migration-6.0.md) and [migration-5.0.md](migration-5.0.md).

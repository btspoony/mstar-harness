# Migrating to Morning Star 7.0

This guide covers the operator path from the 6-series line to 7.0. It lists the breaking changes, default changes, exact commands and refusals, and the recovery steps that apply after you upgrade. The durable command contract is [commands.md](commands.md) and [runtime-reference.md](runtime-reference.md); the decision bundle contract is [decision-bundle.md](../skills/mstar-prepare/references/decision-bundle.md). For the previous cutover and store backup mechanics, see [Migrating to Morning Star 6.0](migration-6.0.md).

## At a glance

| Item | Consequence | Section |
| --- | --- | --- |
| Legacy QC stack retired for Strict Review-Once | QC seat selection commands, exports, and role shells are removed. PR-bot repositories run zero local static review seats after writing; other repositories may run one optional `code-reviewer` round. `mstar init` moves recognized retired managed shells to `.bak` files; `mstar doctor` reports any remaining shell. | [Legacy QC stack retired for Strict Review-Once](#legacy-qc-stack-retired-for-strict-review-once) |
| Pure method `core` skill tier by default | Default installs expose 13 core and companion skills. Orchestration and topic skills require `--level full` or package path reads. | [Pure method core skill tier by default](#pure-method-core-skill-tier-by-default) |
| CLI-first default with 0 MCP tools | Default `init`, `setup`, and host plugin packages expose no MCP tools. Opt in with `--with-mcp`. | [CLI-first default with 0 MCP tools and explicit opt-in](#cli-first-default-with-0-mcp-tools-and-explicit-opt-in) |
| Direct Contract by default | Single-PR and single-write-track work runs without mandatory `store.db`, `plan run`, `sdd workspace`, or `pm-acceptance.md` ceremony. The Coordination Ledger activates only for multi-writer, stacked, or cross-session work. | [Direct Contract by default and the Coordination Ledger](#direct-contract-by-default-and-the-coordination-ledger) |
| Decision bundle SSOT and cross-round Clean Cut | `goal-contract.md` frontmatter `decisions[]` owns authored Owner questions. Round N+1 requires cleaning terminal and abandoned items, bumping `revision`, and superseding prior receipts by canonical `decisionId`. | [Decision bundle SSOT and cross-round Clean Cut](#decision-bundle-ssot-and-cross-round-clean-cut) |
| Scoring V2 single delivery score | Gate Card head and metadata print one `0–100` delivery score (`scoring-v2.0-beta.3`). Sufficiency caps limit the score to `85` or `80` instead of multiplying by confidence. | [Scoring V2 single delivery score](#scoring-v2-single-delivery-score) |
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

## Pure method core skill tier by default

Default skill exposure (`--level core`) is the pure method tier plus companion skills:

- `CORE_ENTRY_SKILLS`: `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, and `drt` (4 skills).
- `COMPANION_SKILLS`: `bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, and `why` (9 skills).

Together these 13 skills form the default `core` tier. `orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`, and the remaining `mstar-*` topic skills ship only at `--level full`, though a host or script can still read them from the installed package by path.

Hosts expose the `full` tier differently:

| Host | Core and full skill registration |
| --- | --- |
| OpenCode | Registers `harness-skills/` for `core` and `harness-skills-full/` for `full`. Select `full` with `MSTAR_SKILL_LEVEL=full`. |
| omp | Registers `skills-full/` when you run `mstar init --target omp --level full`. |
| dsh | Mounts its single `harness-skills/` corpus on every level and records `--level` in an init note only. |

To expose the full skill set on a host that supports tier selection, run:

```bash
mstar init --target <host> --level full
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

- Default profile `runtime` publishes five folded tools: `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view`, and `mstar_schema` (23 command ids). Start it with `mstar mcp` or `mstar mcp --profile runtime`.
- `--profile full` adds the other MCP-published families and maintenance actions (`mstar mcp --profile full`).
- CLI-only `store.*` commands stay off MCP on both profiles. Run them from a shell.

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

Direct Contract requires zero mandatory `store.db`, `plan run`, `sdd workspace`, or `pm-acceptance.md` ceremony. Locking verification on the same model never skips the `verifier` pass.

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

Scoring V2 moves to `scoring-v2.0-beta.3` (`SCORING_V2_SCORE_VERSION`) with one delivery score. The review payload schema stays `mstar.review/v1`: the change is additive and requires no D1 database migration.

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

## Verification and rollback

After updating the CLI and host plugins, restart or reload each host and verify the install:

```bash
mstar doctor --target <host>
mstar view decisions --pending --bundle <id>
```

- Run `mstar init --target <host> --level full` if you want the `full` skill tier (see the host table in [Pure method core skill tier by default](#pure-method-core-skill-tier-by-default) for how each host applies it).
- Run `mstar init --target <host> --with-mcp` if you want MCP wiring, then rerun `mstar doctor --target <host>` to confirm the reported state.
- Run `mstar view decisions --pending --bundle <id>` before mirroring Owner questions in chat or passing a `--supersedes` id.

Retired role shells have no automatic rollback beyond the UUID-suffixed `.bak` files that `mstar init` preserves. Keep your own recovery copies of host configuration and customized role files before running the 7.0 upgrade. For prior-line release notes and store backup rules, see [migration-6.0.md](migration-6.0.md) and [migration-5.0.md](migration-5.0.md).

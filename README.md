<div align="center">

<img src="assets/logo.svg" alt="Morning Star Harness" width="96">

# [Morning Star](https://github.com/btspoony/mstar-harness)

Harness Workflow Engine · Agent Plugin

English / [中文](README_CN.md)

<a href="https://github.com/btspoony/mstar-harness">GitHub</a> · <a href="https://github.com/btspoony/mstar-harness/issues">Issues</a>

[![CI](https://img.shields.io/github/actions/workflow/status/btspoony/mstar-harness/ci.yml?branch=main&style=flat-square&label=CI&labelColor=black)](https://github.com/btspoony/mstar-harness/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)](LICENSE)
[![Version](https://img.shields.io/github/v/release/btspoony/mstar-harness?include_prereleases&sort=semver&label=version&style=flat-square&labelColor=black&color=c4f042)](https://github.com/btspoony/mstar-harness/releases) [![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-c4f042?style=flat-square&labelColor=black)](INSTALL.md#prerequisites)
[![Last commit](https://img.shields.io/github/last-commit/btspoony/mstar-harness?color=c4f042&labelColor=black&style=flat-square)](https://github.com/btspoony/mstar-harness/commits/main)
[![dshfind](https://dshfind.com/api/badge/btspoony/mstar-harness?lang=en)](https://dshfind.com/zh/plugins/btspoony/mstar-harness?ref=badge)
[![Greptile: The War on Bugs](https://www.greptile.com/badge.svg)](https://www.greptile.com/?utm_source=oss_badge&utm_medium=readme&utm_campaign=greptile_for_open_source)

[![npm: cli](https://img.shields.io/npm/dt/@mstar-harness/cli?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20cli)](https://www.npmjs.com/package/@mstar-harness/cli)
[![npm: dsh](https://img.shields.io/npm/dt/@mstar-harness/dsh?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20dsh)](https://www.npmjs.com/package/@mstar-harness/dsh)
[![npm: omp](https://img.shields.io/npm/dt/@mstar-harness/omp?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20omp)](https://www.npmjs.com/package/@mstar-harness/omp)
[![npm: opencode-v2](https://img.shields.io/npm/dt/@mstar-harness/opencode-v2?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20opencode-v2)](https://www.npmjs.com/package/@mstar-harness/opencode-v2)

</div>

Morning Star is a deterministic multi-agent delivery harness for supported AI coding tools (`dsh`, `omp`, `OpenCode`, `Cursor`, `Kimi Code`, `StepCode`, `Devin`, `ZCode`, `Codex`, `Qoder`, `Antigravity CLI (agy)`, and `Claude Code`). Turn one Wish into parallel `pm` / `mgr` / `drt` tracks and specialized subagents delivering layered PRs across worktrees and repositories.

![Morning Star architecture: one Wish flows through orchestrator, parallel pm, mgr, and drt tracks, specialized subagents, and deterministic gates into layered PRs across supported AI coding tools](assets/hero.svg)

## Goal + Checkpoints + Verification

- **Goal** — start from a Wish and lock a falsifiable `Goal Contract`, prototype baseline, and acceptance tests (with optional tamper-lock protection) before writing code.
- **Checkpoints** — pick the verification cadence (`final`, `sync-checkpoint`, `async-sidecar`) matching risk; run `mgr` in detached worktrees to surface drift early while layered PRs progress in parallel.
- **Verification** — direct single-track work defaults to Goal Contract, locked failing tests, one bounded read-only `verifier`, and `Review-Once`; deterministic engine validation, runtime hooks, optional autonomous `Stop` loops, and CI/`CODEOWNERS` backstops keep `PM Acceptance` on real evidence, and the Coordination Ledger activates only for `N >= 2` writers, stacked iterations, or cross-session recovery.

## Install

Install through each host's native plugin manager, or run `@mstar-harness/cli init` where CLI initialization applies. After host install, run `@mstar-harness/cli setup` for the repo-local readiness report and host-agnostic Git hooks in `.mstar/hooks`. Skills default to the `full` tier (all bundled skill directories, including the orchestration entries `orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`, and the `mstar-*` topic skills); opt into the smaller 15-skill `core` tier explicitly (`--level core`, omp's `skillTier` plugin setting, or `MSTAR_SKILL_LEVEL=core` for opencode-v2 or omp), keeping hidden skills loadable by path. The `core` tier holds six entry skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, and `drt`) plus nine companion skills. Default installs expose 0 MCP tools; opt in with `--with-mcp` (optional `--mcp-profile runtime|full`). See [`INSTALL.md`](INSTALL.md) for prerequisites, scopes, and full verification steps.

| Host | MCP (opt-in) | Role Subagents | Runtime Hooks & Gates | Cross-Session `orche` | UI |
| --- | :---: | :---: | :---: | :---: | :---: |
| **dsh** | 🔧 Profile | ✅ Agent Teams | ✅ Native gates | 🔧 External | ✅ Sidebar |
| **omp** | ✅ | ✅ | ✅ Coordinator | 🔧 External | — |
| **OpenCode** | ✅ | ✅ | ✅ Tool gates | 🔧 External | — |
| **ZCode** | ✅ | ✅ | ✅ CLI hooks | 🔧 External | — |
| **Cursor** | ✅ | ✅ Resumable | — | 🔧 External | — |
| **Codex** | ✅ | 🔧 CLI init | — | 🔧 External | — |
| **Antigravity (`agy`)** | ✅ | 🔧 CLI init + /swarm | — | 🔧 External | — |
| **Kimi Code** | ✅ | 🔧 Built-in + Swarm | — | 🔧 External | — |
| **StepCode** | 🔧 Manual | 🔧 Roles / generic | — | 🔧 External | — |
| **Devin** | 🔧 Manual | ✅ CLI / Cloud | ✅ VM isolation (no manifest hooks) | 🔧 External | — |
| **Qoder** | 🔧 Manual | ✅ | ✅ CLI hooks | 🔧 External | — |
| **Claude Code** | 🔧 Manual | 🧪 Pending | — | 🔧 External | — |

Legend: ✅ host supports opt-in MCP (`--with-mcp`; default installs expose 0 MCP tools) · 🔧 setup/CLI/external `orche` channel (table below) · 🧪 pending verification · — shared `mstar view` workbench & CI backstop.

### Cross-Session `orche` Channels

| Channel | Kind | Detect / Address | Supported Hosts | Notes |
| --- | :---: | --- | --- | --- |
| **Tern (`tern`)** | 🔧 Terminal mux | `TERM_PROGRAM=tern` / `$TERN_PANE` | All supported (CLI) | `tern split` / `tern new` returns block id; `send paste` + `send keys enter`, `capture` / `wait` / `process`, `close` only the created block |
| **tmux (`tmux`)** | 🔧 Terminal mux | `$TMUX` / `$TMUX_PANE` | All supported (CLI) | `$TMUX` first, else Tern; `split-window` / `new-window -P -F '#{pane_id}'`, literal `send-keys -l` + `Enter`, `capture-pane`, `kill-pane` (split-window) or derive `window_id` via `display-message -p -t <id> '#{window_id}'` then `kill-window` (new-window), only the created one |
| **Herdr (`herdr` / `herdr-core`)** | 🔧 Terminal mux | `HERDR_ENV=1` / `$HC_TERMINAL_ID` | All supported (CLI) | Pane / background jobs (`hc run --bg`), `read` / `wait` / `get` |
| **Rex (`rex`)** | 🔧 Terminal mux | `$REX_BLOCK` / `rex whoami --json` | All supported (CLI) | Split panes, `block.event` paste / `rex send`, OSC 7501 status |
| **Orca (`orca`)** | 🔧 Runtime | `$ORCA_TERMINAL_HANDLE` / `TERM_PROGRAM=Orca` | All supported (`agent launch` / CLI fallback) | Dual-plane: chat + terminal, mail-first (`orchestration send`), optional `worker-start` |

Quick install per host (full options in [`INSTALL.md`](INSTALL.md)):

- **dsh**
  - CLI: `npx @mstar-harness/cli init --target dsh`
  - Native: `dsh plugin --profile web add @mstar-harness/dsh`
- **omp**
  - CLI: `npx @mstar-harness/cli init --target omp`
  - Native: `omp plugin install @mstar-harness/omp`
- **OpenCode**
  - CLI: `npx @mstar-harness/cli init --target opencode`
  - Native: add `@mstar-harness/opencode-v2` in [`opencode.json`](INSTALL.md#opencode) and restart
- **ZCode**
  - CLI: `npx @mstar-harness/cli init --target zcode`
  - Native: add `https://github.com/btspoony/mstar-harness` as marketplace and install **morning-star-harness**
- **Cursor**
  - CLI: `npx @mstar-harness/cli init --target cursor`
  - Native: `git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness`, then reload
- **Codex**
  - CLI: `npx @mstar-harness/cli init --target codex`
  - Native: `codex plugin marketplace add btspoony/mstar-harness --ref main`, then `codex plugin add morning-star-harness@mstar-repo`
- **Antigravity (`agy`)**
  - CLI: `npx @mstar-harness/cli init --target agy --scope project`
  - Native: `agy plugin install https://github.com/btspoony/mstar-harness`
- **Kimi Code**
  - Native: `/plugins install https://github.com/btspoony/mstar-harness`, then `/plugins reload`
- **StepCode**
  - Native: `/plugin marketplace add btspoony/mstar-harness`, then `/plugin install morning-star-harness`; restart
- **Devin**
  - Web: add `btspoony/mstar-harness` in **Customize > Plugins**
  - CLI: `devin plugins install btspoony/mstar-harness`
- **Qoder** — download the ZIP from [Releases](https://github.com/btspoony/mstar-harness/releases) ([Qoder setup](INSTALL.md#qoder))
  - Desktop: import the ZIP in **Extensions → Plugins → Add Plugins**
  - CLI: extract the ZIP, run `qoder plugins install <dir>`, then `/plugins reload`
- **Claude Code**
  - Native: `/plugin marketplace add btspoony/mstar-harness`, then `/plugin install morning-star-harness@mstar-local` ([Claude Code setup](INSTALL.md#claude-code))

## Use

> **Start with `drt` for one bounded unit, or `orche` for cross-session supervision:** describe a wish or goal to receive a read-only Wish Report first, then launch and patrol parallel `pm` / `mgr` / `drt` tracks across worktrees and repositories. Use `pm` for one plan or hotfix, and `drt` for one bounded unit.

| Identity | Entry | Owns |
| --- | --- | --- |
| `orche` | `orche` skill | Faces the Owner: produces Wish Reports, launches and patrols parallel `pm` / `mgr` / `drt` tracks, aggregates progress and evidence, steers on confirmed drift, relays bounded messages, and issues opt-in Owner-delegated PR merge sign-off over passed deterministic gates. |
| `mgr` | `mgr` skill | Persistent multi-`drt` orchestration for independent verification, async shadow checks, multi-seat codebase/PR audits, multi-scenario E2E, and cross-repo research. |
| `pm` (entries: `pm`, `pm-iteration`) | `pm` or `pm-iteration` skill | Software delivery lifecycle: Prepare, Goal Contract, worktrees, structured execution dispatch, `Review-Once` verification, PM Acceptance, layered PR delivery, file-native `mstar run` ledger and Run Close Out, and Done. |
| `drt` | `drt` skill | Single-seat execution of one bounded unit, completing at a report, `AC \| Evidence \| Result` table, or authorized verification report. |

### Delivery lead entries

| Entry | When |
| --- | --- |
| `pm` skill | One request or hotfix — clarify gaps, lock a plan, implement on a feature branch, and drive one bounded read-only `verifier`, PM Acceptance, and Done. Iteration-sized scope hands off to `pm-iteration`. |
| `pm-iteration` skill | Selects the `pm` identity for a full iteration — lock direction in Phase 1 (or run autonomously with explicit opt-in or scale `S`/`M`/`L`/`XL`), ship layered PRs, and finish through iteration-close and Run Close Out. |

### Direct entries

`drt` runs one bounded unit in the receiving session; `/amazing-*` runs read-only analysis; `/codebase-*` applies repository-writing governance.

| Command | When |
| --- | --- |
| `/amazing-audit [keywords]` | Read-only prioritized findings report; narrow by category focus (`bug`, `security`, `perf`, `tech-debt`, …) or `prompt` / `harness` model-fit audit. |
| `/amazing-pr-review [pr\|branch\|scope] [quick]` | Single-seat pre-merge review ending in one verdict: `ship it`, `needs fixes`, `blocked`, or `incomplete`; `default`/`deep`, multi-seat review, and posting run under a lead round (posting requires Owner authorization). |
| `/amazing-test-audit [scope] [quick\|deep] [campaign]` | Read-only audit of the test surface producing plans to prune, repair, consolidate, or relocate tests. |
| `/amazing-wish [product\|goal] [constraints]` | Rewrites one product desire into a bold 10×/100× wish with the cheapest falsifying experiment and a reusable prompt. |
| `/amazing-e2e-check [environment] [scenarios]` | Runs explicitly requested browser, device, or installed-deployment scenarios inside a separate `external-e2e` workflow. |
| `/amazing-help [question\|topic\|symptom]` | Read-only state-aware manual and entry/skill/troubleshooting router. |
| `/amazing-impact-check [pr\|branch\|scope]` | Read-only non-grep change-impact analysis with a 5-rung safety proof ladder. |
| `/amazing-perf-check [vet\|forensics] [target\|artifact]` | Read-only benchmark anti-gaming checklist, mantras, and trace/live forensics. |
| `/codebase-comment-cleanup [path\|subsystem] [dry-run]` | Triages comments into delete / ADR / issue / keep-with-shape; the per-PR ratchet checks touched comments. |
| `/codebase-arch-governance [path\|subsystem] [dry-run] [rounds N]` | Converges the codebase in closed verified batches: one lowest-complexity change per batch, migrating every caller and retiring replaced paths. |
| `/codebase-test-rebalance [path\|subsystem\|--domain <name>] [dry-run] [rounds N] [--from-audit <report>]` | Rebalances tests in closed batches toward black-box contracts, hermetic E2E, invariants, and static checks, with vertical-domain deduplication and anti-accretion V2 governance. |
| `/codebase-skills-improve [path\|subsystem] [dry-run]` | Audits and trims agent-facing text, lifting each requirement to its strongest carrier. |

Lead review rounds publish GitHub `COMMENT` reviews upon explicit Owner authorization; `/amazing-e2e-check` runs upon explicit request and environment authorization. Arguments and owning skills live in [`docs/commands.md`](docs/commands.md), and `mstar-feedback` exports one sanitized task feedback report on request ([roles and skills](docs/runtime-reference.md#roles-and-skills)).

### Bundled auxiliary skills

Nine standalone zero-ceremony auxiliary skills load on demand with no plan row, lifecycle, or store (referenced in standard workflows where useful):

| Skill | When to use |
| --- | --- |
| `grill-me` | Stress-test a plan or design branch by branch until shared understanding is reached. |
| `bro` | Restate the last message in plain human language with no jargon. |
| `ketchup` | Catch the Owner up on what changed in this chat, plus every pending decision. |
| `teach` | Walk through a change, module, or subsystem plainly so a reader actually understands it. |
| `why` | Return cited rationale and tradeoffs for why code, a decision, or a threshold exists. |
| `reframe` | Teach expert vocabulary from neighboring fields, then rewrite the problem description with it. |
| `sharpen` | Make a task deeper rather than bigger, then rewrite its prompt. |
| `unslop` | Cut AI phrasing tells from prose, docs, or PR text. |
| `technical-writing` | Layered technical-writing standard (Diátaxis, Google developer style, STE, Global English). |

See [`ATTRIBUTION.md`](ATTRIBUTION.md) for third-party provenance (including `pstack`).

## Workflow

![Morning Star workflow: one Wish fans out into parallel tracks with Checkpoints and Verification, layered PRs merge, whole-chain proof completes, and Run Close Out archives the run ledger](assets/workflow.svg)

- Open `assets/workflow.html` locally for the interactive view from Wish through parallel tracks, Checkpoints, Verification, layered PRs, and Run Close Out.
- Development plans run Prepare (`Goal Contract`, prototype/tests-first), `Review-Once` verification, evidence-backed **PM Acceptance**, and explicit merge authorization (`owner-gated`, `reviewed-auto`, or `reviewed-bot`), closing at verified merge plus Run Close Out; multi-track runs keep file-native ledgers under `{HARNESS_DIR}/runs/<run-id>/` (`mstar run init|track|status|land|archive`), and Direct Contract single-track work never creates `runs/`.
- The deterministic engine validates state transitions, branch/worktree alignment, and dispatch gates inside `.mstar/`, paired with opt-in `enforcement: hard`, runtime hooks, and repository CI.

## Review Workbench & Process Language

### Review Workbench (`mstar view`)

Review `Goal Contract`, sandboxed interactive prototypes, side-by-side `Base` and `CP` visual evidence, and Steering Memos on one local, Tailscale, or LAN port. The unified topbar mode segment switches between `Review & Artifacts`, `Issues`, and `Milestones`, with read-only Issues and Milestones panels. `view serve --embed=sidebar|panel` renders compact embed chrome for a host, `--frame-ancestors <origins>` limits framing to `'self'` or explicit same-site origins, and `--bundle <path>` serves a verified artifact bundle read-only. Shareable `/p/...` links open one focused packet and list only Markdown, image, and HTML prototype files in that bundle. Authored Owner questions live in `goal-contract.md` frontmatter `decisions[]` as the single source, mirrored by `mstar view decisions --pending --bundle <id>`, and Owner decisions append to `owner-decisions.md`; agents read them back through `mstar view decisions`.

| Decision & revision approval | Side-by-side visual evidence |
| :---: | :---: |
| ![mstar view decision and revision-approval deck for notes:2099-01-01/checkout-redesign showing goal-contract.md with frontmatter decisions, recommended choice option, Approve r2+p2, Request changes, and append-only owner-decisions.md hint](assets/view-approval.png) | ![mstar view side-by-side Base vs CP1 visual evidence comparison for evidence:2099-01-01-checkout-verify showing on-track status, captured Base state, commit 4e8a91c, and digest preview](assets/view-evidence.png) |

```bash
mstar-harness view serve --bind tailscale --target <bundle-or-file>
mstar-harness view decisions
```

Read [`docs/commands.md#review-packet-workbench-mstar-view`](docs/commands.md#review-packet-workbench-mstar-view) for flags, security boundaries, focused deeplinks, and receipt format.

### Two-Lane Process Language (`harness config`)

Repository `.mstarc` keeps Git-tracked code, docs, and commits in English. Local `.mstar/` process artifacts, `mstar verify` digests, and default `mstar view` chrome read your language from `~/.mstar/config.ini` (global) or `.mstar/config.ini` (project). Pass `en` to use English, or pass `auto` to follow the preference chain.

```bash
mstar-harness harness config --scope global --process-lang zh
```

Read [`docs/commands.md#process-language-configuration-mstar-harness-config`](docs/commands.md#process-language-configuration-mstar-harness-config) for the precedence chain, `harness paths` output, and write safety rules.

### Decision OS & project skills

Four Git-tracked corpora hold durable project documents: knowledge (`{KNOWLEDGE_DIR}`), specs (`{SPECS_DIR}`), ADRs (`{ADR_DIR}`), and decisions (`{DECISIONS_DIR}` — principles, goals, autonomy tiers, and precedents, resolved from `.mstarc` `decisions_dir` or the `.agents/decisions/` → `docs/decisions/` candidate chain). Seed the static `project-decision` router and `{DECISIONS_DIR}` starters with `mstar harness init --decisions` (`--refresh-skills` also overwrites the built-in static `.agents/skills` templates), lint them with `mstar lint --type decisions` (`decisions.sync-commit-stale` and `repo-skills.sync-commit-stale` are non-blocking exit-`0` advisories; missing or invalid `sync_commit` still fails with exit `1`), and run read-only corpus health and close-call calibration checks with `mstar audit health` and `mstar audit decision-eval`. `mstar harness sync-agents --apply` refreshes the root `AGENTS.md` `mstar:repo-skills` index block, and `mstar design-md init-skill` seeds the read-only `design-system` project skill (`.agents/skills/design-system/SKILL.md`) and refreshes an existing marker block.

```bash
mstar-harness harness init --decisions     # seed project-decision router + {DECISIONS_DIR}
mstar-harness audit health                 # read-only decision corpus health
mstar-harness audit decision-eval --help   # init | lint | score calibration modes
mstar-harness design-md init-skill         # seed .agents/skills/design-system/SKILL.md
mstar-harness harness sync-agents --apply  # update AGENTS.md mstar:repo-skills block
```

## Planning, Issues & Views

Supporting tracking runs alongside `orche` and Goal/Checkpoints/Verification: top-level `mstar planboard show|add|done|prune` maintains `{HARNESS_DIR}/planboard.md` for short-term priority pointers (the first tier of the `planboard.md` / dated notes / `collaboration.db` memory architecture), and repository-scoped Issues support `local`, `mirror`, and `remote` modes alongside milestones. For GitHub or Linear sync, `mstar issue-sync pending|apply|ingest` runs host-mediated one-step sync for `local` and `mirror` checkouts, and `pending --bundle <bundle.tar.gz>` appends an optional Artifact Bundle pointer to the issue marker. Under `remote`, the bound provider is the authority and the local database is a read-only observation cache. Run `mstar-harness view serve` and open the printed URL on `127.0.0.1` for the workbench and read-only collaboration views (Issues and Milestones) ([`docs/runtime-reference.md#cli-contract`](docs/runtime-reference.md#cli-contract)).

## CLI, MCP & CI Lint

Inspect command flags and machine-readable schemas directly via `--help`, draft redacted issue reports with `harness report`, and attach the stdio MCP server only when you opt in. CLI-first is the default: `init`/`setup` and the default host packages expose 0 MCP tools (`--with-mcp`, optional `--mcp-profile runtime|full`, writes the host launch config); `mstar mcp` remains available directly, and its default `runtime` profile publishes the six control-plane families `status`, `run`, `planboard`, `verify`, `view`, and `schema` as six folded tools (`mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view`, `mstar_schema`), while `--profile full` adds the remaining command families and maintenance actions. See [`INSTALL.md#installing-the-mcp-tools`](INSTALL.md#installing-the-mcp-tools) and [`docs/runtime-reference.md#mcp`](docs/runtime-reference.md#mcp):

```text
mstar-harness --help                        # command families
mstar-harness issue close --help            # options and payload fields for one verb
mstar-harness schema --command issue.close  # the same contract as machine-readable JSON
mstar-harness run --help                    # init, track, status, land, archive (file-native run ledgers)
mstar-harness planboard --help              # show, add, done, prune ({HARNESS_DIR}/planboard.md)
mstar-harness verify --help                 # init, packet, record, resolve-memo, status, lock-tests, unlock-tests, bootstrap, doctor, journey
mstar-harness lint --help                   # --type <type> (code, markdown, adr, specs, knowledge, decisions, design-md, repo-skills, etc.) and diff checks
mstar-harness harness report                # redacted issue report draft
```

```json
{
  "mcpServers": {
    "morning-star": { "command": "npx", "args": ["@mstar-harness/cli", "mcp"] }
  }
}
```

Reference the reusable CI lint workflow at job level (complete inputs and check commands in [`docs/reusable-lint-workflow.md`](docs/reusable-lint-workflow.md)):

```yaml
jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v7
    with:
      checks: code
      version: "<X.Y.Z>"  # exact release matching @v7
```

## Documentation

- [`docs/runtime-reference.md`](docs/runtime-reference.md) — components, storage layout, roles, skills, CLI, and MCP reference.
- [`INSTALL.md`](INSTALL.md) — installation and verification across supported hosts, plus `harness report` usage.
- [`docs/commands.md`](docs/commands.md) — direct commands (`amazing-*`, `codebase-*`) and skill entries (all bundled skills exposed by default; opt into `core` for the 15-skill tier of six entry skills and nine companions).
- Portable artifact bundles (`mstar artifact pack|verify|unpack`), the read-only drift miner (`mstar audit drift`), and prompt-to-skill drafts (`mstar skill-draft generate|promote`) are documented in [`docs/commands.md`](docs/commands.md).
- [`docs/reusable-lint-workflow.md`](docs/reusable-lint-workflow.md) — complete caller workflow, input table, check commands, and troubleshooting.
- [`CONCEPTS.md`](CONCEPTS.md) — shared harness vocabulary across skills and documentation.
- Release notes: [`CHANGELOG.md`](CHANGELOG.md) / [`CHANGELOG_CN.md`](CHANGELOG_CN.md). CLI flags: the **`mstar-use-cli`** skill. Maintainers: [`AGENTS.md`](AGENTS.md).

## Migration

Upgrade guidance lives in [`docs/migration-7.0.md`](docs/migration-7.0.md) (6-series → 7.0 clean-cut changes and upgrade path), [`docs/migration-6.0.md`](docs/migration-6.0.md) (5.0 → 6.0 changes and upgrade path), [Upgrading from 5.0](INSTALL.md#upgrading-from-the-5-series) (command map and update checks), and [`docs/migration-5.0.md`](docs/migration-5.0.md) (pre-5.0 reviewed cutover).
See [Upgrading from the 6-series](INSTALL.md#upgrading-from-the-6-series) for the 7.0 upgrade checklist.

## License

MIT. See [LICENSE](./LICENSE).

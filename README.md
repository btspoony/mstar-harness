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
[![npm: opencode](https://img.shields.io/npm/dt/@mstar-harness/opencode?style=flat-square&labelColor=black&color=c4f042&label=npm%3A%20opencode)](https://www.npmjs.com/package/@mstar-harness/opencode)

</div>

Morning Star brings a delivery process to the AI coding tools you already use — dsh, omp, OpenCode, Cursor, Kimi Code, StepCode, Devin, ZCode, Codex, Qoder, and Antigravity CLI (`agy`). You describe what you want; the four execution identities (`orche`, `mgr`, `pm`, `drt`) route it — `orche` coordinates across sessions, `mgr` runs persistent multi-seat non-delivery work, `pm` owns the delivery lifecycle and acceptance, and `drt` completes one bounded unit. Requirements, architecture, implementation, review, acceptance, and audits each go to a role that owns that part.

**Why use it**

- **From request to pull request** — describe the work once; the PM keeps the plan, brings in the right specialists, and drives everything to a pull request. If work stops partway, the plan records where it left off so the work can resume later.
- **Four orthogonal identities instead of one long prompt** — `orche` coordinates across sessions, `mgr` runs persistent non-delivery multi-seat work, `pm` owns delivery, and `drt` completes one bounded unit; pure domain methods load on demand. Separate roles own requirements, architecture, implementation, QC, acceptance, audits, and ops, each with a narrow brief.
- **A trail you can audit** — plans, findings, review reports, and decisions are recorded under the harness directory in your repo, not just in the chat.

![Morning Star Harness inside dsh: the PM writes the plan, the executor implements on a feature branch, three independent QC seats review it, PM Acceptance maps every criterion to evidence, and the Morning Star Workflow sidebar panel lists open items and issue flow](packages/dsh/docs/preview.svg)

## Install

Install through the host's native plugin manager, or this CLI's `init` flow where supported; Kimi, StepCode, Devin and Qoder are native-only. Native commands install the plugin only. Options, path layout, and host notes: [`INSTALL.md`](INSTALL.md).

- **dsh (DeepSeek Harness)** — needs the `dsh` CLI on `PATH`
  - CLI: `npx @mstar-harness/cli init --target dsh`
  - Native: `dsh plugin --profile web add @mstar-harness/dsh`
- **omp** — needs the `omp` CLI installed
  - CLI: `npx @mstar-harness/cli init --target omp`
  - Native: `omp plugin install @mstar-harness/omp`
- **OpenCode**
  - CLI: `npx @mstar-harness/cli init --target opencode`
  - Native: `@mstar-harness/opencode-v2` — add it to the plugin list in [`opencode.json`](INSTALL.md#opencode), then restart OpenCode
- **Cursor** — needs `git`
  - CLI: `npx @mstar-harness/cli init --target cursor`
  - Native: `git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness`, then **Developer: Reload Window**
- **Kimi Code** — no CLI target
  - Native: `/plugins install https://github.com/btspoony/mstar-harness`, then `/plugins reload`
- **StepCode** — native-only, no CLI target
  - Native: `/plugin marketplace add btspoony/mstar-harness`, then `/plugin install morning-star-harness`; restart and check `/mcp`
- **Devin** — native-only, no CLI target
  - Native: **Customize > Plugins**, add `btspoony/mstar-harness`, or `devin plugins install btspoony/mstar-harness`
- **ZCode**
  - CLI: `npx @mstar-harness/cli init --target zcode`
  - Native: add `https://github.com/btspoony/mstar-harness` as a ZCode plugin marketplace, then install **morning-star-harness**
- **Codex** — needs the `codex` CLI
  - CLI: `npx @mstar-harness/cli init --target codex`
  - Native: `codex plugin marketplace add btspoony/mstar-harness --ref main`, then `codex plugin add morning-star-harness@mstar-repo`
- **Qoder** — download the Qoder ZIP from [Releases](https://github.com/btspoony/mstar-harness/releases) and install the matching CLI; see [Qoder setup](INSTALL.md#qoder)
  - Desktop: import the ZIP in **Extensions → Plugins → Add Plugins**
  - CLI: extract the ZIP, run `qoder plugins install /path/to/extracted-plugin`, then `/plugins reload`
- **Antigravity CLI (`agy`)** — needs the `agy` CLI
  - CLI: `npx @mstar-harness/cli init --target agy --scope project`
  - Native: `agy plugin install https://github.com/btspoony/mstar-harness`

Upgrading an existing pre-5.0 install is a reviewed cutover, not an installer step; follow [`docs/migration-5.0.md`](docs/migration-5.0.md). A 5.0-line install upgrades by finishing in-flight work first; the old-to-new command map and the checks around the update are in [Upgrading from 5.0](INSTALL.md#upgrading-from-5x). The 5.0 → 6.0 breaking and behavioral changes and the upgrade path are in [`docs/migration-6.0.md`](docs/migration-6.0.md).

## Use

> **Recommended:** drive non-trivial work through `orche`. On omp, start with `/skill:orche <request>` (host spellings below). Feature or requirement prompts produce a read-only Wish Report first and stop for your decision — no `wish` keyword required. Use `pm` for one small plan or hotfix, and `drt` for one bounded unit.

Four execution identities form the Layer 0 hierarchy. Load `mstar-harness-core` and the entry contract through the skill entry that matches the work.

| Identity | Entry | Owns |
|----------|-------|------|
| `orche` | `orche` skill | Faces the Owner: launches and patrols `pm` / `mgr` / standalone `drt` sessions, aggregates progress and evidence, steers on confirmed drift, relays bounded messages. Never edits product branches, writes store plan rows, executes merges or marks Done; PR merge sign-off is denied by default and allowed only under recorded opt-in Owner delegation over passed deterministic gates. |
| `mgr` | `mgr` skill | Persistent multi-`drt` non-delivery orchestration: async shadow verification, multi-seat codebase/PR audits, multi-scenario E2E, cross-repo research. Never edits product branches, writes development execution rows or approves merges/Done. |
| `pm` / `pm-iteration` | `pm` or `pm-iteration` skill | Software delivery lifecycle: Prepare, Goal Contract, feature branches, SDD dispatch, QC, PM Acceptance, PR delivery, Workflow Close Out. Sole writer of plan execution rows and Done. |
| `drt` | `drt` skill | One bounded unit in one seat; zero delegation. |

Host spelling of the lead entries:

| Host | Enter a lead entry |
|------|--------------------|
| dsh | `pm` skill (or `orche` / `mgr` skill) |
| omp | `/skill:pm` (or `/skill:orche`, `/skill:mgr`) |
| OpenCode | `Project Manager` agent, or `/pm` |
| Cursor | `/pm` |
| Kimi Code | auto-loads in a session, or `/skill:pm` |
| StepCode | `/skill:pm` |
| Devin | `/morning-star-harness:pm` |
| ZCode | `/morning-star-harness:pm` |
| Codex | `/pm` |
| Qoder | `/morning-star-harness:pm` |
| Antigravity CLI (`agy`) | `/pm` |

### Delivery lead entries

`pm` and `pm-iteration` run the delivery lifecycle: state machine, independent QC, PM Acceptance, the delivery chain and Done.

| Entry | When |
|-------|------|
| `pm` skill / `/pm` | One request or hotfix — clarify gaps, write a plan, work on a feature branch, drive implement → independent QC → acceptance → Done. `/pm` stops at iteration scope and names `pm-iteration`. |
| `pm-iteration` skill | An iteration: interactive direction lock in Phase 1 by default, then execution with layered pull requests, iteration-close and Workflow Close Out; resumes a locked iteration; autonomous with explicit opt-in or scale (`S`/`M`/`L`/`XL`). |

An iteration ends only after Workflow Close Out. `orche` provides top-level cross-session orchestration and `mgr` owns persistent non-delivery multi-`drt` work; both are skill entries, not slash commands.

### Direct entries

`drt` runs one bounded unit in the session that received it and stops: at a report, an `AC | Evidence | Result` table (publishing ACs before the first edit), or an authorized verification report. It registers no plan, signs no Done, runs no delivery chain and dispatches no second seat. Use a lead entry when the work needs several plans, an iteration, delivery, merge authorization or independent multi-seat delivery review; persistent multi-seat non-delivery work belongs to `mgr`.

`/amazing-*` and `/codebase-*` are the same direct mode: `amazing-*` makes **no repository writes**; `codebase-*` **writes the repository**.

| Command | When |
|---------|------|
| `/amazing-audit [keywords]` | Read-only prioritized findings report; narrow by category focus (`bug`, `security`, `perf`, `tech-debt`, …) or `prompt` / `harness` model-fit audit. |
| `/amazing-pr-review [pr\|branch] [quick\|default\|deep]` | Single-seat pre-merge review ending in one verdict: `ship it`, `needs fixes`, `blocked`, or the derived `incomplete`; independent multi-seat review and posting belong to an Owner-authorized lead round. |
| `/amazing-test-audit [scope] [quick\|deep] [campaign]` | Read-only audit of the test surface → plans to delete, repair, consolidate or relocate tests. |
| `/amazing-wish [product\|goal] [constraints]` | Rewrites one product desire as a deliberately delusional 10×/100× wish with the cheapest killing experiment plus a reusable prompt — no implementation. |
| `/amazing-e2e-check [environment] [scenarios]` | Runs explicitly requested browser, device or installed-deployment scenarios in a separate `external-e2e` workflow. |
| `/codebase-comment-cleanup [path\|subsystem] [dry-run]` | Triages comments into delete / ADR / issue / keep-with-shape; the per-PR ratchet reads only touched comments. |
| `/codebase-arch-governance [path\|subsystem] [dry-run] [rounds N]` | Converges the codebase in closed verified batches: one lowest-complexity move, every caller migrated, replaced path deleted. |
| `/codebase-skills-improve [path\|subsystem] [dry-run]` | Audits and compresses agent-facing text, lifting each requirement to its strongest carrier. |

Two boundaries: the direct `/amazing-pr-review` entry never posts, and a lead review round posts a GitHub `COMMENT` review only when the Owner explicitly authorized publishing on that PR (never approve, request changes or merge); `/amazing-e2e-check` runs only on explicit request with explicit authorization for real-environment steps. Arguments and owning skills: [`docs/commands.md`](docs/commands.md). `mstar-feedback` exports one task's sanitized feedback report on request; see [`docs/runtime-reference.md`](docs/runtime-reference.md#roles-and-skills).

## Workflow

![Layered delivery: from execute to Workflow Close Out — layer PRs run beside execute, only a close-delta layer depends on close, every required layer merges, then whole-chain proof and Workflow Close Out](assets/workflow.svg)

The interactive version is `assets/workflow.html`; GitHub shows its source, so open it locally. Layer PRs run beside execute; only a close-delta layer waits for close; every required layer merges, then whole-chain proof and Workflow Close Out.

For both a single plan and an iteration, the PM uses [Prepare](skills/mstar-prepare/SKILL.md) to agree on the outcome, show a trial and check how a wrong result would be caught. A CLI transcript or API example can suffice for one plan. Iteration plans reuse the shared prototype and cover their own gaps. Hotfixes keep their compressed path.

A **development** delivery runs each plan through plan-level QC — the seats the round declares: one by default, an added lens seat per named risk, and the full tri wave only as an explicit owner-and-reason override; a task-level review comes only from a declared handoff or a protected risk — then **PM Acceptance**, the sole acceptance route: each criterion maps to real evidence, and QC approval alone is not proof. Confirmed problems left unfixed stay tracked as issues.

An iteration locks direction with you, runs that cycle for every plan it takes on, publishes layer PRs during execute, and closes out once; without one, the cycle runs for a single plan. A verification or report-only deliverable ends at its agreed completion, with no PR or merge. Plan completion, merge-ready and merged are different facts: delivery ends only at a verified merge plus Workflow Close Out. Merging is a separate authorization — `owner-gated`, `reviewed-auto` (a settled, posted `ship it` at the current head), or `reviewed-bot` (the attached bot's newest passing review on that head; a missing policy goes back to Phase 1). Branch cleanup is a separate post-close step.

The engine checks the mechanically checkable parts: state transitions, branch/worktree alignment, dispatch preconditions, plan and issue bookkeeping. Managed execution requires a reachable engine — the `mstar` CLI on `PATH` or the plugin's own engine runtime — so a workspace without one is refused with its bootstrap recovery instead of running engine-free. Checks are advisory unless `enforcement: hard` is set, and whether a violation can actually block depends on the host. Process state lives in `.mstar/`, ignored by the scaffold's canonical `.gitignore` snippet; the installer does not touch `.gitignore`.

## Dashboard

A local page on `127.0.0.1` that brings open issues, repository milestones, issue flow, and execution progress into one view for the repository you start it from. It has Issues, Workflows, Iterations, Milestones, and Overview; on Issues you can search and filter, open an issue's recorded history, and read the issue flow — a cumulative trend of issues captured versus retired. Reads are side-effect free; milestone changes use the page's one revision-guarded write route.

```text
mstar-harness dashboard
```

The command prints a one-line JSON result. Open `data.url` (`http://127.0.0.1:` plus the port it actually bound) and press Ctrl-C to stop. `--port` and `--open` are optional; omit `--port` and the OS chooses. The page does not push live updates.

Details: [`docs/runtime-reference.md`](docs/runtime-reference.md#cli-contract).

## MCP

From a coding tool that supports MCP, look up issues, the roadmap, and workflows, and run the matching CLI operations and checks, without writing a shell command. `mstar-harness mcp` is the stdio server in this package. It follows the same rules as the CLI — not a new permission — and there is no separate MCP package.

After install, a host usually already has its launch configuration; see [`INSTALL.md`](INSTALL.md#installing-the-mcp-tools). Static JSON configs use the shape below (`npx` runs the bin on the Node on `PATH`, as in [Prerequisites](INSTALL.md#prerequisites)). Do not paste it over a file the host already wrote. OpenCode does not read a static file — its plugin injects the server from the `config` hook. dsh is the exception: the shipped row stays inert until the profile includes `@deepseek-ai/dsh-mcp-client` (`dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`).

```json
{
  "mcpServers": {
    "morning-star": {
      "command": "npx",
      "args": ["@mstar-harness/cli", "mcp"]
    }
  }
}
```

Further detail: [`docs/runtime-reference.md`](docs/runtime-reference.md#mcp).

## Four-layer skill architecture and roles

Layer 0 execution identities: `orche` → `pm` / `pm-iteration` (delivery) or `mgr` (non-delivery orchestration) → `drt` (leaf). The single permission matrix lives in `mstar-dispatch-gates`; the entry contract lives in `mstar-harness-core/references/entry-contract.md`.

Layer 1 dispatch and channels: one permission matrix plus one cross-session channel contract (`orche/references/channel.md`) covering launch, send, read, timeout/retry, read-only patrol and cleanup across supported carriers.

Layer 2 delivery lifecycle: `pm` / `pm-iteration` own Prepare → Execute → QC → PM Acceptance → delivery → Workflow Close Out. Verification is declared orthogonally as `verification_surface` (`visual` | `behavioral` | `none`) × `verification_cadence` (`final` | `sync-checkpoint` | `async-sidecar` | `external-e2e`); policy in `mstar-phase-gates/references/verification.md`.

Layer 3 pure domain methods: `mstar-verification`, `mstar-audit`, `mstar-wish`, `mstar-coding-behavior`, `mstar-design-md`, `mstar-design-system`, `mstar-doc-corpus`, `mstar-knowledge`, `mstar-prose`, `mstar-solution-options`, `mstar-skill-authoring`, `mstar-feedback` and `mstar-e2e` are lifecycle-independent and load on demand as methods, not authority.

Role catalogue:

| Agent ID | Responsibility |
|----------|----------------|
| `project-manager` | Delivery lifecycle orchestration, routing, PM Acceptance and sole Done sign-off |
| `prototyper` | Explore user journeys, build prototypes and derive component test inputs |
| `verifier` | Read-only challenge of goal fit, prototype fidelity and evidence quality |
| `architect` | Architecture and technical contracts |
| `fullstack-dev` / `fullstack-dev-2` | Backend-led implement / second parallel track |
| `frontend-dev` | UI, interaction, frontend performance |
| `code-reviewer` | SDD per-task review; codebase audit |
| `qc-specialist` / `-2` / `-3` | QC trio |
| `ops-engineer` | Deploy, monitoring, infrastructure, E2E execution |
| `writing-specialist` | Docs, fiction, copy, scripts |
| `prompt-engineer` | Prompt / skill / rule work |

Roles follow the `mstar-*` skills. Acceptance procedure: [`mstar-roles/references/project-manager/acceptance.md`](skills/mstar-roles/references/project-manager/acceptance.md).

## CI lint workflow

For the complete caller workflow, input reference, corpus setup, and troubleshooting, see the [reusable lint workflow guide](docs/reusable-lint-workflow.md).

A consumer repository runs the lint checks in its own CI with one job and gets a GitHub annotation on each violation:

```yaml
jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v5
    with:
      checks: code      # comma-separated subset of the table below
      version: 5.0.2    # exact published @mstar-harness/cli version
```

`uses:` sits on the job, not on a step — reusable workflows are referenced at job level only.

`--annotations` is default-off in the CLI: a plain `mstar lint` run prints no `::error` line and its envelope, exit code and stderr count lines are unchanged. This workflow turns it on, because `annotations: true` is the input's default; passing `annotations: false` restores the plain run. The flag only adds one `::error file=<path>,line=<n>` workflow command per violation on stderr, and it never invents a `line` for a violation that has none. `--profile` / `--annotations` are public `mstar lint` options that the workflow passes only when the pinned CLI advertises them (a notice records the downgrade for an older CLI).

| Input | Default | Meaning |
|-------|---------|---------|
| `checks` | required | Comma-separated subset of `code`, `adr`, `specs`, `knowledge`, `skill`, `markdown` |
| `version` | required | Exact published CLI version, `X.Y.Z` or a prerelease `X.Y.Z-<ident>`. The call fetches `v<version>` and fails when its peeled commit differs from `job.workflow_sha`, not directly on version age or prerelease status. An older version normally fails because its tag points at another commit; multiple tags on the same commit can pass. `@v5` should track the current stable release. |
| `profile` | `generic` | `generic` or `mstar` |
| `target` | `.` | Target of `code`, `skill` and `markdown` only; `adr`, `specs` and `knowledge` resolve their corpus through the CLI |
| `strict` | `false` | `false` judges the change against the merge base (checkout `fetch-depth: 0`); `true` judges the whole corpus |
| `annotations` | `true` | Emit one `::error` annotation per violation |

Each selected check runs one `mstar-harness lint` command, in this order, first failure fails the job (`[--diff-base <base>]` present only when `strict` is `false`):

| Check | Command |
|-------|---------|
| `code` | `mstar-harness lint <target> --type code [--diff-base <base>]` |
| `adr` | `mstar-harness lint --type adr [--diff-base <base>]` |
| `specs` | `mstar-harness lint --type specs [--diff-base <base>]` |
| `knowledge` | `mstar-harness lint --type knowledge [--diff-base <base>]` |
| `skill` | `mstar-harness lint <target>/SKILL.md --type skill [--diff-base <base>]` — `target` must name one skill directory; the check lints exactly that directory's `SKILL.md` |
| `markdown` | `mstar-harness lint <target> --type markdown [--diff-base <base>]` |

A corpus a consumer does not have is an ordinary failure, so select only the checks whose corpus it has.

## Command line

The `mstar-harness` CLI covers what you do outside a session: issues, roadmap, workflow state, checks, the dashboard, and MCP.

- **Ask the command itself.** `--help` shows the input a command expects; for issue write verbs it lists each payload field with its type and whether it is required or only required for a particular disposition. A usage refusal tells you what it found wrong, the help route to read, and how to recover.

```text
mstar-harness --help                        # command families
mstar-harness issue close --help            # options and payload fields for one verb
mstar-harness schema --command issue.close  # the same contract as machine-readable JSON
```

- `mstar-harness report` drafts an offline, redacted GitHub issue report for you to review before posting.

Host wiring, the issue and roadmap command families, and the details behind these surfaces are in [`docs/runtime-reference.md`](docs/runtime-reference.md).

## Documentation

- [`docs/runtime-reference.md`](docs/runtime-reference.md) — components, storage layout, four-layer architecture, roles and skills, CLI and MCP reference.
- [`INSTALL.md`](INSTALL.md) — install and verification per host, plus the `report` command in detail.
- [`docs/commands.md`](docs/commands.md) — the eight direct slash commands (`amazing-*`, `codebase-*`) and skill entries (`orche`, `mgr`, `pm`, `pm-iteration`, `drt`): arguments, when to use, owning skill.
- [`docs/migration-5.0.md`](docs/migration-5.0.md) — upgrading from the 4.9 line to 5.0: breaking changes, cutover ladder and refusal recovery.
- [`docs/migration-6.0.md`](docs/migration-6.0.md) — upgrading from 5.0 to 6.0: breaking and behavioral changes, upgrade path and recovery.
- [`CONCEPTS.md`](CONCEPTS.md) — the vocabulary the harness uses across skills and docs.
- Release notes: [`CHANGELOG.md`](CHANGELOG.md) / [`CHANGELOG_CN.md`](CHANGELOG_CN.md). CLI flags: the **`mstar-use-cli`** skill.
- Maintainers: [`AGENTS.md`](AGENTS.md).

## License

MIT. See [LICENSE](./LICENSE).

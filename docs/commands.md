# Command reference

The slash commands this repository ships live in [`commands/`](../commands). This page indexes all twelve direct commands: the work mode and view each one runs, what it does, the argument form it accepts, which sibling to reach for, and the skill that owns its semantics. Iteration work is reached through the `pm-iteration` skill entry and single-plan/hotfix work through `pm`; the former `/iteration-*` commands are retired with no alias.

Two boundaries hold across the page. Every command is a **user entry point** — none of them is a subagent target, and a leaf executor that receives one refuses it on role grounds. And this page is a **router, not a second protocol home**: the mode contract is **`mstar-harness-core`** → `references/entry-contract.md`, every behavioural rule stays with its owning skill, while the `mstar-harness` binary reference — the `run`, `planboard` and `verify` verbs, flags and exit codes — stays with the **`mstar-use-cli`** skill, and install / `init` / `doctor` with [`INSTALL.md`](../INSTALL.md).

## Work modes

Every entry declares one of four modes under the four Layer 0 execution identities (`mstar-harness-core` → `references/entry-contract.md` is the SSOT; permissions → `mstar-dispatch-gates`):

- **`orchestration`** — `orche` is the top-level cross-session entry: it faces the Owner, resolves the channel, launches/patrols `pm`/`mgr`/`drt` sessions (including parallel `pm` tracks in isolated sibling worktrees and co-launched `mgr` sidecars per `orche/references/dispatch.md`), aggregates progress/evidence, steers on confirmed drift and relays bounded messages. It writes no tracked file or lifecycle row, never executes merges, and returns an orchestration report. PR Merge Sign-Off is denied by default and permitted only under recorded opt-in Owner delegation at supervision startup, bound to the exact PR and current head SHA with mandatory deterministic gates (`mstar pr merge-gate`, required CI, attached bot bars) and human-Owner-only waivers (`orche/references/wish-handoff.md`).
- **`lead`** — `pm` via `pm` / `pm-iteration` owns the software delivery lifecycle: Prepare, Goal Contract, feature branches, SDD dispatch, `Review-Once` verification, PM Acceptance, PR delivery, file-native `mstar run` ledger and Run Close Out, and Done. No slash command is a lead entry: `pm` is the single-plan/hotfix route and `pm-iteration` is the iteration entry (interactive Phase 1 by default, resume of a locked iteration, or autonomous with explicit opt-in or a scale).
- **`middle-lead`** — `mgr` owns persistent multi-`drt` non-delivery orchestration: async shadow verification, multi-seat codebase/PR audits, multi-scenario E2E, cross-repo research. It never edits product feature branches, writes development execution rows or approves Done/merges.
- **`direct`** — no orchestrator: one View completes one bounded unit and stops. `read-only` writes no tracked file and no store row, so the report is the deliverable; `writable` writes tracked files inside the declared scope only, publishing an AC list before the first edit and an `AC | Evidence | Result` table at the end; `verification` runs only explicitly authorized environment checks and delivers their evidence report.

A direct command never becomes a coordinator and dispatches no second role seat; read-only `scout` / `explore` fan-out is not a direct-entry exception. When a request needs multi-plan or iteration work, the delivery chain, merge authorization or independent multi-seat review, the direct entry stops and names the lead entry to use instead (an `mgr` review session for non-delivery multi-seat audit, or `pm` / `pm-iteration` for delivery).

The routed direct **skill** entry is `drt`: skill-form only, with no slash command of its own — a skill-invoking host loads it as a skill (e.g. `/skill:drt`), and it selects its own closure from the role capability declarations at run time. A registered standalone task pack (`/amazing-wish`, `/amazing-audit`, `/amazing-test-audit`, `/amazing-pr-review`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, `/codebase-skills-improve`) never passes through that loader: it boots only the bounded closure its own card declares (`mstar-harness-core` → `references/entry-contract.md` § Standalone task-pack boot). `drt` routes by explicit binding first, then request shape, and runs under the same direct contract. Naming: `amazing-*` is a direct command without repository writes (read-only or verification), `codebase-*` is a direct command with repository writes, and `iteration-*` is retired without alias (iteration work → the `pm-iteration` skill). `orche`, `mgr`, `pm`, `pm-iteration` and `drt` are Layer 0 skill entries; `orche` is a non-pack thin entry (not a registered task pack) that owns the folded `wish`/`handoff` workflow, and none of them is a command.

## Repo-local readiness and Git hooks (`@mstar-harness/cli setup`)

`@mstar-harness/cli setup` is an installer-layer CLI command outside the command registry (`schema` does not list it). Invoke the `setup` verb of the `@mstar-harness/cli` package (the `mstar-harness` binary). It prints its own JSON readiness report (`command: "setup"`, `level`, `mcp`, `readOnly`, `ready`, `repoRoot`, `hosts`, `hooks`, `skills`, and `checks`), not the version-1 command envelope. `setup --help` on that binary is the flag authority.

A run with no flags prints the readiness report and installs the Git hooks. The readiness checks cover the Git repository root, detected hosts, MCP exposure (0 MCP tools by default; `--with-mcp` reports opt-in), `.mstar/`, `.mstarc`, effective `.gitignore` coverage of `.mstar/` (checked with `git check-ignore`), and the `.mstar/hooks` state (`core.hooksPath` value and source, plus executable `pre-commit` and `pre-push`). `--level full` (the default) also requires at least one supported host to be detected; explicit `--level core` does not. On a real run (no `--dry-run`, `--check`, or `--ci`), a hook install or uninstall failure throws: `setup` prints `Setup failed: <message>` to stderr and exits `1` without printing a JSON readiness report. Only `--dry-run` and the read-only `--check` and `--ci` paths capture a hook error in the JSON report as `hooks.error`; a report with `hooks.error` exits `1`, and `--check` and `--ci` also exit `1` when `ready` is `false`.

| Flag | Behavior |
|---|---|
| `--level <full\|core>` | Readiness and reported skill tier (`full` default, or explicit `core`). An invalid value exits `2`. |
| `--with-mcp` | Reports MCP opt-in as enabled in the `mcp` check (default off, 0 MCP tools). |
| `--mcp-profile runtime\|full` | MCP tool profile reported for `--with-mcp` (default `runtime`); refused without `--with-mcp`. |
| `--hooks` | Installs the Git hooks into `.mstar/hooks/` (default behavior without `--no-hooks`). |
| `--no-hooks` | Leaves existing Git hooks and `core.hooksPath` unchanged. |
| `--check` | Read-only check that writes neither hooks nor Git config, prints deterministic JSON, and exits `1` when `ready` is false or `hooks.error` is set. |
| `--ci` | Read-only CI check with the same write and exit behavior as `--check` (the report sets `ci: true`). |
| `--dry-run` | Previews hook actions and readiness without writing hooks or Git config (sets `readOnly: true`). |
| `--uninstall-hooks` | Removes owned `.mstar/hooks/` scripts, forwarders, and state, and restores the previous repo-local `core.hooksPath` or unsets the local override. `--check` or `--ci` overrides it and runs no uninstall. |

Hook behavior and boundaries:

- Host-agnostic POSIX scripts live in `.mstar/hooks/` and apply to every worktree through the repo-local Git config `core.hooksPath`. `setup` never writes global host configuration or global Git configuration. Symlinked hook directories, state files, and script destinations are refused on install and uninstall. `--uninstall-hooks` refuses when global `core.hooksPath` resolves to `.mstar/hooks` because uninstall never modifies global Git config.
- `pre-commit` refuses direct commits on the default branch (resolved from `origin/HEAD`, then `main`, then `master`, falling back to `main`) and staged changes to locked paths from `MSTAR_LOCKED_PATHS` or `.mstar/locked-paths.json`. The manifest is self-protecting, an invalid working manifest fails closed, and recorded `unlocked_records` entries are honored.
- `pre-push` refuses pushes to the default branch, covering both ref updates and direct pushes from the default branch (including force pushes).
- Each hook refusal prints its recovery command. Existing hooks are chained, never overwritten: `setup` records and chains a prior `core.hooksPath` or non-empty default hooks directory. Chained executable `pre-commit` and `pre-push` scripts run after the mstar checks with their original arguments and standard input, and a non-zero exit from a chained hook fails the run. Forwarder scripts chain other hook names. `--uninstall-hooks` restores the prior configuration when the hooks are clean.
- Escape variables: `MSTAR_GIT_HOOKS=off` skips the mstar hook checks but still runs chained hooks. `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1` allows a default-branch commit, and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` allows a default-branch push.

## Store CLI: bootstrap, collaboration upgrade, backup and recovery

The `store` verbs administer project harnesses, including the main worktree's canonical control root. `--harness <path>` selects that project explicitly; omitting it uses normal discovery from the working directory. CLI and MCP use the same domain operations. Native SQLite transactions/CAS, authorization and verified collaboration backup/restore checks remain; application file/directory mutexes do not.

Bootstrap is `mstar harness init` followed by `mstar store upgrade --operator <name>`, which establishes the repository collaboration authority at the current schema. Execution state is file-native under `{HARNESS_DIR}/runs/<id>/ledger.json`; this release has no execution import, export, restore or schema upgrade, and a store written by another generation refuses `store.schema-unsupported` rather than being read or upgraded. A combined file that still holds collaboration rows is completed on the published bridge release line (see [the 6.0 migration guide](migration-6.0.md)) before upgrading.

The retired `store init`, `store migrate`, `store activate`, `store retire` and legacy-discarding verbs are unknown commands (exit `2`, `command.invalid-input`). A tree holding file-era inputs uses the published prior release line bridge in [the 6.0 migration guide](migration-6.0.md) or moves them aside deliberately first.

File-native run state lives under `{HARNESS_DIR}/runs/<id>/ledger.json`: `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` marks a run terminal; `mstar run status --run <id>` reads it; `mstar run track` records track scope. Git documents, the planboard and collaboration work items are untouched by archive.

`store upgrade --operator <name>` is the collaboration lane's schema route only. It advances an admitted older collaboration lane to the current version, or publishes the lane for this scope when none exists; it never imports or upgrades execution state, and when it publishes a missing lane it reads `store.db` solely to refuse a combined source (`collaboration.cutover-required`). On an upgraded lane it also settles legacy pre-7.0 `key_space='composite'` operations whose acknowledgement is missing by stamping the acknowledgement and a retirement marker into `result_json` (the column is rewritten while the original row and its nested `receipt` payload stay intact) and reports the settled count; `store backup` refuses `collaboration.backup-incomplete` and names this recovery for those rows. `store backup --out <abs-manifest>` publishes the verified collaboration image beside its manifest; execution state is not part of a backup. `store collaboration restore --harness <abs> --backup <abs-manifest> --operator <name> --attestation <abs>` restores that image create-only into an absent target.

A combined store that still owns collaboration rows is completed on the published bridge release line before upgrading (see [the 6.0 migration guide](migration-6.0.md)); this build exposes no `store collaboration plan|apply|activate` commands and refuses the source with `collaboration.cutover-required`, or `store.schema-unsupported` for an earlier execution generation. Once the handoff is verified, adopt the published lane with `store collaboration adopt --harness <abs> [--expect-store <store-id>]`, advance it with `store upgrade --operator <name>`, move the intermediate execution file aside. The remote lane adds `store collaboration remote status|bind|observe` for host-mediated `linear | github` providers (including GitHub immutable numeric IDs and dual-declared `audiencePolicy: "public-opt-in"` for non-private repos, surfaced in `remote status`) as a read-only observation cache; its host procedure belongs to the `mstar-collaboration` skill. A checkout that recorded a selector observation and whose canonical origin genuinely stopped publishing the selector leaves `collaboration.stale-binding` only through the CLI-only `store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>`: it publishes a create-only receipt first, then removes the observation, and retires a v3 binding only after proving the origin publishes none and its cache is readable at this build's declared schema.

For an earlier generation such as a schema-18 combined store the compatible releases are the published bridge line named in [Migrating to Morning Star 5.0](migration-5.0.md), and later maintenance releases refuse it. `adopt` binds a lane at any generation this build can upgrade, so a lane the bridge published is bound with this build's `adopt` and then advanced with `store upgrade`; a later bridge release still binds a v1 or current-version lane only and refuses that lane with `store.schema-drift` under `collaboration.unreadable`, so on that binary the same `adopt` runs with the matching bridge build. Once that handoff is verified, the refused or intermediate `store.db` and its `-wal`/`-shm` sidecars are moved to a retained path and no fresh execution store is created; file-era inputs use the published prior release line bridge for the remaining file-era inputs or move them aside deliberately first. The versioned sequence, the read-only preflight and its isolated single-row cleanup are in the [bridge runbook](migration-5.0.md#bridge-from-a-legacy-combined-store).

Exact flags, schema and exit codes are owned by the current command help (`mstar schema --command store.<verb>`) and the `mstar-use-cli` skill.

### Repository provider binding and issue sync

The singleton `repository_binding` row records the GitHub repository or Linear project this repository syncs with. `mstar store collaboration bind --harness <abs> --provider linear --workspace-id <uuid> --team-id <uuid> --project-id <uuid> --operation <id>` or `--provider github --owner <owner> --repo <repo> --repository-id <numeric-id> --audience-policy private-required|public-opt-in --operation <id>` (with optional `--expect-store <n>`) creates or re-confirms it; `mstar store collaboration show --harness <abs>` reads it and reports `linear.binding-absent` when none exists. A different provider or scope is refused `linear.rebind-refused`, and `.mstarc [linear]` is no longer a binding prerequisite.

`mstar issue-sync pending|apply|ingest` is the lightweight host-mediated GitHub/Linear sync for `local`/`mirror` checkouts. `pending [--bundle <bundle.tar.gz>] [--harness <abs>]` plans one-step `create|update|close|reopen` payloads with human-readable Markdown bodies ending in the last-line marker `<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->` (the optional bundle must be an existing regular `.tar.gz` from `mstar artifact pack`; mstar computes its SHA-256 locally). `apply --results <file|-> [--harness <abs>]` records `confirmed|refused|ambiguous` host results in `issue_sync_state` with no run lease or adopt/release ceremony. `ingest --records <file|-> [--harness <abs>]` imports native GitHub/Linear issues and milestones into the local read-only cache and associates marked issues by marker, reporting `associated`/`cached`/`milestones`/`drift`/`unmanaged`; cached rows render through `mstar issue list`, `mstar milestone list` and `mstar view` `/api/issues` + `/api/milestones`. A `remote` checkout is a read-only observation cache and refuses `issue-sync` with `collaboration.mode-unavailable`; the retired `outbox-*`, `migrate-export` and `remote migrate-*`/`adopt-issue` verbs are unknown commands.

### File-native runs (`mstar run`)

Multi-track and stacked delivery state lives under the resolved runs root `{RUNS_DIR}` (default `{HARNESS_DIR}/runs/`, overridable by `.mstarc` `[config] runs_dir`) in one directory per run, `{RUNS_DIR}/<run-id>/`, as plain files — `ledger.json` (machine-readable run id, base, target, mode, tracks and landing proof), its generated `ledger.md` summary, and a short-lived `merge.lock` — written atomically (tmp + rename) with zero SQLite, zero session reservation, and zero two-phase commit. Direct Contract single-track work never creates `runs/`.

| Verb | Purpose | Key options |
|---|---|---|
| `mstar run init` | Create a run ledger under `{HARNESS_DIR}/runs/<id>/`; when `--plan` names an existing `{HARNESS_DIR}/plans/<id>.md`, runs `planQualityBar` and returns non-blocking `advisories[]` (including `lint.plan.verification.checkpoint-goal` for a checkpoint with no goal). | `--id <id>` (required), `--base <ref>` (defaults to `HEAD` resolved to a commit SHA), `--target <branch>` (default `main`), `--mode <single\|multi\|stack>` (default `single`), `--plan <id>`, `--harness <abs>` |
| `mstar run track` | Add or update a track; mechanically refuses overlapping `worktree`, `branch`, or owned paths with `run.ownership-conflict`. | `--run <id>`, `--track <id>` (required), `--worktree <abs>`, `--branch <branch>`, `--paths <p1,p2,...>`, `--depends-on <t1,t2,...>`, `--status <planned\|active\|blocked\|landed>`, `--pr <n>`, `--head <sha>`, `--force-stale-lock`, `--harness <abs>` |
| `mstar run status` | One-command cold resume: aggregates `ledger.json`, live Git state, open `mstar verify` Steering Memos, and pending `mstar view` decisions. | `--run <id>` (required), `--harness <abs>` |
| `mstar run land` | Acquire the `O_EXCL` `merge.lock`, refuse with `coordination.steering-unresolved` while an open Steering Memo exists for the run, enforce stacked predecessor order (`run.stack-order-violation`), prove the track landed in Git through `proveLandedDelivery`, and record the landed SHA on the ledger. When the recorded worktree or local delivery branch was already removed (e.g. `gh pr merge --delete-branch`), it falls back to the control checkout and proves from the recorded track head, or — when that is absent/unreachable — from an explicit `--merge-commit <sha>` that is a strictly post-base commit on the target branch. | `--run <id>`, `--track <id>` (required), `--merge-commit <sha>` (explicit target-side landing commit for squash merges), `--target <branch>`, `--force-stale-lock`, `--harness <abs>` |
| `mstar run archive` | Mark the run terminal in `ledger.json` and `ledger.md`; refuses an active live `merge.lock` with `run.merge-lock-active` and open Steering Memos with `coordination.steering-unresolved`, and leaf-seat sessions refuse `run.archive` with `run.leaf-seat-forbidden`. | `--run <id>`, `--outcome <completed\|stopped\|failed>`, `--reason <text>` (all required), `--force-stale-lock`, `--harness <abs>` |

`--force-stale-lock` recovers a stale `merge.lock` only after confirming its holder is dead; a live same-host holder refuses `run.merge-lock-live`. Git documents, the planboard, and collaboration work items are never touched by `run archive`. Exact flags and refusal codes are owned by `mstar run <verb> --help` and `mstar schema --command run.<verb>`.

### Planboard (`mstar planboard`) and three-tier memory

`{HARNESS_DIR}/planboard.md` is the short-term single-entry scratchpad answering "what should I do right now?". Top-level `mstar planboard` manages it with no `store.db` dependency; the closed grammar carries one `review_after: yyyy-mm-dd` line, a `## Captured` section of `- <issue-id> — <reason>` pointers (checked strictly against `collaboration.db` or the remote observation snapshot), and a `## Candidates` section of `- ? <text> — <evidence>` quick notes (evidence optional).

| Verb | Purpose | Key options |
|---|---|---|
| `mstar planboard show` | Read `planboard.md` and report pointers and drift (`malformed`, `stale`, `missing`, `overdue`, `unverified`). Writes nothing and exits `0` for every finding class. | `--harness <abs>`, `--json` |
| `mstar planboard add` | Add one captured issue pointer or candidate, creating the board with a default `review_after` when absent. With `--issue`, `<text>` is the ordering reason. | `<text>` (required), `--issue <id>`, `--evidence <token>`, `--review-after <date>`, `--harness <abs>` |
| `mstar planboard done` | Remove one entry by line number, issue id, or unique substring; refuses an ambiguous selector and lists matching lines. | `<selector>` (required), `--harness <abs>` |
| `mstar planboard prune` | Remove stale (`closed`/`resolved`/`waived`/`duplicate`/`superseded`) and missing captured entries in one shot. | `--dry-run`, `--harness <abs>` |

The three-tier memory architecture separates three homes: `{HARNESS_DIR}/planboard.md` is short-term working memory; `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` holds dated long-term research, drafts and daily notes (not a single to-do entry); `collaboration.db` owns structured repository Issues/Milestones and GitHub/Linear sync. Exact flags are owned by `mstar planboard <verb> --help`.

| Command | Work mode | View | Purpose | Owning skill |
|---------|-----------|------|---------|--------------|
| [`/amazing-audit`](#amazing-audit) | `direct · read-only` | `code-reviewer` | Read-only survey of a codebase → a prioritized review report | `mstar-audit` |
| [`/amazing-wish`](#amazing-wish) | `direct · read-only` | `none` | Delusional-first product wish: three approaches, an order-of-magnitude target and the cheapest falsifying experiment | `mstar-wish` |
| [`/amazing-test-audit`](#amazing-test-audit) | `direct · read-only` | `code-reviewer` | Read-only test-suite audit → findings to delete / repair / consolidate tests | `mstar-audit` (`tests` focus) |
| [`/amazing-pr-review`](#amazing-pr-review) | `direct · read-only` | `code-reviewer` | Read-only pre-merge review of a PR / branch / diff → one verdict | `mstar-audit` (`pr` variant) |
| [`/amazing-e2e-check`](#amazing-e2e-check) | `direct · verification` | `ops-engineer` | Explicitly requested E2E / browser / device / deployment verification | `mstar-e2e` |
| [`/amazing-help`](#amazing-help) | `direct · read-only` | `none` | State-aware manual and entry/skill/command/troubleshooting router | `mstar-man` |
| [`/amazing-impact-check`](#amazing-impact-check) | `direct · read-only` | `none` | Non-grep change-impact analysis with a 5-rung safety proof ladder | `mstar-blast-radius` |
| [`/amazing-perf-check`](#amazing-perf-check) | `direct · read-only` | `none` | Benchmark anti-gaming checklist, mantras, and trace/live forensics | `mstar-perf` |
| [`/codebase-comment-cleanup`](#codebase-comment-cleanup) | `direct · writable` | `fullstack-dev` | Triage every code comment into delete / ADR / issue / keep-with-shape, ratcheted per PR | `mstar-coding-behavior` |
| [`/codebase-arch-governance`](#codebase-arch-governance) | `direct · writable` | `fullstack-dev` | Converge a codebase toward its ideal shape in closed, verified batches | `mstar-coding-behavior` |
| [`/codebase-test-rebalance`](#codebase-test-rebalance) | `direct · writable` | `fullstack-dev` | Rebalance tests via vertical-domain deduplication, single-owner layers, anti-accretion checks, and static checks | `mstar-coding-behavior` |
| [`/codebase-skills-improve`](#codebase-skills-improve) | `direct · writable` | `prompt-engineer` | Audit agent-facing text and lift each requirement to its strongest carrier | `mstar-skill-authoring` |

## Review Packet Workbench (`mstar view`)

The `view` family is a CLI and MCP command family (`mstar-harness view`; `mstar` is the short binary alias), not a slash command. Review-packet serving reads exactly three roots — the engine-resolved `notes` and `iterations` directories and `<harnessDir>/evidence` — without requiring an execution store; the Issues and Milestones panels read the collaboration lane separately and degrade to `available: false` when it is unavailable. Packet catalogs list Markdown, image, HTML prototype, and non-prototype report files (`visual-compare/index.html`, root or `cp-N/<attempt>/`, is indexed as kind `report` and never enters prototype slots; omitting symlinks, sensitive entries, `owner-decisions.md`, and nested `.mstar` segments), and document/image routes serve only Markdown and images respectively: raw `.json` process files, sensitive filenames, nested `.mstar` paths (`view.sensitive-path`, HTTP `403` on `GET /api/document` and `GET /view/*`), and paths escaping a root's canonical `realpath` (including escaping symlinks) are refused. HTML prototypes run in a capability-scoped sandbox with `Content-Security-Policy: sandbox allow-scripts` (an opaque origin, isolated from the workbench cookie and DOM).

Command help is the flag authority: run `mstar-harness view serve --help`, `mstar-harness view list --help`, `mstar-harness view decisions --help`, `mstar-harness view decide --help`, and `mstar-harness status snapshot --help` (or `mstar-harness schema --command view.serve` / `view.list` / `view.decisions` / `view.decide` / `status.snapshot`). Flags cannot be borrowed from one verb for another.

| Verb | Purpose | Options |
|---|---|---|
| `mstar-harness view serve` | Start the foreground Review Packet Workbench listener (`effects: service`). | `--bind <address>` (`auto`, `127.0.0.1`, `tailscale`, `lan`, or a specific IP; default `auto`), `--port <port>` (`0` for an available port, `0`–`65535`; default `0`), `--target <selector>` (exact bundle id, exact relPath, file path under `{HARNESS_DIR}/{notes,iterations,evidence}/`, or unique title substring), `--file <subPath>` (packet-relative file path inside the `--target` packet; requires `--target` and overrides a file path passed to `--target`), `--embed <mode>` (`sidebar` or `panel`; renders compact embed chrome; default off), `--frame-ancestors <origins>` (comma-separated CSP `frame-ancestors` allowlist of `'self'` or same-site http origins; defaults to `'self'` with `--embed` and `'none'` otherwise; applies to outer HTML and nested sandbox frames), `--bundle <path>` (serve a verified Portable Artifact Bundle unpacked into a temporary directory; refuses invalid bundles fail-closed and cleans up on close; read-only), `--lang <lang>` (`auto`, `zh`, or `en`; `auto` resolves from language preferences; default `auto`), `--open`, `--qr`, `--read-only` (all default `false`), `--trust-proxy <host-or-origin[,...]>` (comma-separated startup allowlist of trusted proxy hosts or `http(s)` origins: bare `host[:port]` or `http(s)://host[:port]`; omit to disable), `--harness <path>` |
| `mstar-harness view list` | List review packet bundles and their decision counts from disk without starting a server (`effects: read`). | `--root <root>` (`notes`, `iterations`, or `evidence`), `--pending` (return only bundles with pending decisions; default `false`), `--harness <path>` |
| `mstar-harness view decisions` | Read pending decisions and decision receipts from disk without starting a server (`effects: read`). | `--pending` (omit receipt history; default `false`), `--bundle <id>` (bundle id, exact relPath, or unique title substring; there is no `--target` flag here), `--wait` (block until a new receipt is appended using filesystem watching; default `false`), `--timeout <seconds>` (max wait for `--wait`; default `300`, max `86400`), `--since <receiptId>` (with `--wait` and `--bundle <id>`, return immediately if receipts strictly after this receiptId exist in that bundle; refused without `--bundle` as `view.since-requires-bundle`), `--harness <path>` |
| `mstar-harness view decide` | CLI-only: append one Owner decision receipt to a `notes` or `evidence` bundle's `owner-decisions.md`, and for `steering:*` decisions on `evidence:` bundles synchronously resolve the Steering Memo, without starting a server (`effects: write`). Omitted from MCP `mstar_view`; explicit `action: "decide"` refuses with `view.decide.cli-only`. | `--bundle <id>` (exact `bundleId` or unique exact `relPath`; no title substrings or file paths), `--key <decisionKey>`, `--revision <targetRevision>`, `--action <action>`, `--option <selectedOption>`, `--note <text>`, `--supersedes <decisionId>`, `--harness <path>` |
| `mstar-harness status snapshot` | Read-only control-plane snapshot combining active file-native run ledgers from `{RUNS_DIR}/*/ledger.json` with store-free review bundles and pending owner decisions (`effects: read`). | `--harness <path>`, `--root <root>` (`notes`, `iterations`, or `evidence`), `--pending` (filter `review.bundles` to pending bundles; default `false`) |

Selectors, deeplinks, and `--target` / `--bundle`:

- A selector matches an exact `bundleId` (`<root>:<relPath>`) first, then an exact root-relative `relPath`, then a unique case-insensitive title substring.
- Evidence bundles are discovered both directly under `<harnessDir>/evidence/<run>/` and nested at `<harnessDir>/evidence/<run>/<plan>/` (a child directory carrying `manifest.json`), yielding `evidence:<run>` and `evidence:<run>/<plan>` bundle ids; `view decide` refuses leaf-seat sessions with `view.leaf-seat-forbidden`.
- `serve --target <selector>` accepts either a bundle selector or a file path under `{HARNESS_DIR}/{notes,iterations,evidence}/`. `--file <subPath>` opens that packet-relative file inside the `--target` packet and overrides any file path passed to `--target`. Passing `--file` alone, an invalid or escaping path, or a `.json` file fails before the listener starts with `view.file-not-found` (exit `1`; internal refusal status `404`). Zero selector matches refuse with `view.target-not-found`, and multiple matches refuse with `view.target-ambiguous` (HTTP `404` or `409` from the server, or an exit-`1` refusal envelope). Target refusals point to `mstar view list` for bundle ids and accepted exact selectors. `view list` returns `data.bundles` with `bundleId`, `root`, `relPath`, `title`, `standalone`, `pendingCount`, `approvedCount`, `changesRequestedCount`, `fileCount` (without counting `owner-decisions.md`), `deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`, and optional `evidence`.
- `view decide` is CLI-only (omitted from MCP `mstar_view`; explicit `mstar_view({ action: "decide" })` refuses `view.decide.cli-only`) and requires an exact `bundleId` or unique exact `relPath` — title substring matches and file paths are refused. It returns `code: "view.decided"` with `data: { receipt, recordsCount }` and enforces the same `notes`/`evidence` append-only receipt rules as `POST /api/decisions`. For `steering:*` decisions on `evidence:` bundles it synchronously resolves the Steering Memo (`fix-reverify` → `fixed-and-reverified`, `owner-waive` → `owner-waived` requiring a non-empty `--note`, `reopen-plan` → `plan-reopened`); an `owner-waive` resolution failure rolls back the appended receipt via `removeOwnerDecisionReceipt` and refuses `view.decision-write-refused`. Other bundles remain receipt-only.
- `status snapshot` returns `{ runs, review }` in one read-only call: `runs` lists active file-native run ledgers (`id`, `status`, `mode`, `base`, `target`, `plan`, and per-track `id`/`status`/`worktree`/`branch`/`pr`/`head`) without terminal or archived runs; `review` returns `{ bundles, pendingDecisions }` using the `view list` bundle summary shape without reading `collaboration.db`.
- Canonical focused deeplinks use `/p/<root>/<encoded-relPath>`. When `--target` is set, the `view serve` startup URL points directly to the canonical deeplink. The `302` token exchange strips `token` and keeps all other query parameters. `/` redirects to the canonical packet path. Shell static assets load from root-relative paths (`/styles.css`, `/app.js`).
- In Focused Target Mode (`--target` or `?scope=locked`), the workbench hides `← All packets`. Global unlocked `/p/...` deeplinks keep `← All packets`. File switching syncs through `history.replaceState` and supports `?decision=<id>` focus. Reviewers can copy token-free deeplinks from the workbench. In `zh` chrome, evidence metadata enums display as `<zh> (<raw>)` and `Steering Memo <id>` headings display as `方向备忘录 <id>`.
- `decisions --bundle <id>` filters pending decisions and (unless `--pending`) receipt records to the selected bundle. `decisions` prints the standard JSON envelope on stdout with `data.decisions` (always pending-only; the CLI never returns `allDecisions`) and `data.records` (receipt objects carrying `receiptId` such as `OD-001` beside canonical `decisionId`, plus `supersedes` naming the superseded `decision_id` when present); `decisions --pending` returns an empty `records` array. With `--wait [--timeout <seconds>] [--bundle <id> --since <receiptId>]`, `decisions` watches packet filesystems without opening `collaboration.db`, returns `data: { decisions, records, newRecords, waited }` when a new receipt arrives (or immediately if receipts strictly after `--since` already exist in the selected bundle; `--since` requires `--bundle` because `receiptId` values are numbered per bundle, refusing otherwise with `view.since-requires-bundle`, exit `1`; an unknown `--since` receipt waits from the current baseline), and refuses with `view.wait-timeout` (exit `1`) on timeout, directing the operator to rerun with a larger timeout or run `mstar view decisions` to inspect current receipts.
- Decision bundle SSOT and cross-round Clean Cut: `goal-contract.md` frontmatter `decisions[]` is the single source for authored Owner questions (`key`, `kind: choice|lock`, `title`, `prompt`, optional `rationale`, `status`, per-item `revision`/`target_revision`, and `options` as `{id, label, recommended}` objects, plain strings, or objects without `id`; contract → `skills/mstar-prepare/references/decision-bundle.md`). Extraction skips terminal statuses (`resolved`, `decided`, `closed`, `archived`, case-insensitive). Before Round N+1, mark decided items `status: resolved` (or move them under `## Settled Decisions`), remove abandoned questions, and bump `revision`/`prototype_revision`. Pending items expose `supersedesDecisionId` and `priorRevision`; pass the canonical `decisionId` to `mstar view decide --supersedes <decisionId>` (API field `supersedesDecisionId` maps to receipt `supersedes`). `GET /api/packets` and `GET /api/decisions` accept `?refresh=1` to invalidate caches and fall back to directory reads when the watcher fails; zh chrome labels `request-changes` as `要求修改`.
- Prototype revision inference inspects only prototype files under `prototypes/` and normalizes tokens to canonical lowercase `pN`. Evidence packets with only one revision set omit the missing side instead of emitting a dangling `+`.
- Owner decisions and receipt history are bounded to bundle packets under `notes` and `evidence`. Iteration packets (`iterations:*`) and standalone dated Markdown notes (`notes/<date>/<file>.md`) are excluded from extraction and receipt history; standalone notes are browse-only, and `POST /api/decisions` refuses iteration bundles (`view.iterations-read-only`, HTTP `403`) or standalone notes (`view.standalone-browse-only`, HTTP `403`) with recovery pointing at a bundle directory under `notes` or `evidence`. Standalone client file paths use the packet path exactly once. Historical iteration receipts remain on disk in `iterations/*/owner-decisions.md` but are no longer read by `view`.
- Embed and host framing: `--embed=sidebar|panel` renders compact embed chrome and inherits host theme and locale from `?theme=light|dark` and `?lang=zh|en` without overwriting stored preferences; `?full=1` renders the full page without `data-ms-embed`, and `/p/...` shells carry `data-ms-locked="1"`. `--frame-ancestors` accepts only `'self'` or explicit same-site http origins (same scheme and host, any port) and refuses `*`, malformed, or cross-site entries with actionable recovery (cross-site ancestors cannot send the `SameSite=Lax` session cookie); the allowlist applies to outer HTML documents and nested `/sandbox/<capability>/...` frames while `/assets/*` keeps `frame-ancestors 'none'` and the sandbox keeps `sandbox allow-scripts` and its other restrictions.
- Artifact bundles and OD-004: `--bundle <path>` verifies through `@mstar-harness/engine/artifact` fail-closed (tampered, unlisted, symlinked, path-escaping, or blind-contaminated bundles refuse with `view.bundle-refused` and recovery), unpacks to a temporary directory removed when the server closes, serves read-only, and exposes the manifest at `GET /api/bundle`. Under `--target`, `--file`, `--bundle`, or `/p/...` deeplink scopes, `/api/packets` reports `scope.mode` (`target`, `bundle`, or `all` for a plain `/p/...` deeplink session) with `capabilities.issues=false` and `capabilities.milestones=false`, and `GET /api/issues`, `GET /api/issues/<id>`, and `GET /api/milestones` refuse with `view.scope-issues-disabled`.
- Read-only collaboration routes and panels: the workbench topbar mode segment switches among Review & Artifacts, Issues, and Milestones, rendering read-only Issues and Milestones panels from `GET /api/issues` (optional `disposition`, `kind`, `severity`, `q`, `limit`, `offset`), `GET /api/issues/<id>`, and `GET /api/milestones` without opening or creating a store database directly. The evidence comparison view prefers `Prototype vs CP` pairs with the latest captured CP, exposes a searchable grouped scenario selector, and renders `visual-compare/index.html` report files inside a packet-scoped sandboxed iframe. Non-GET methods are refused (`view.method-not-allowed`), and when the collaboration store is unavailable they degrade to `available: false` (`items: []`, `total: 0` for issues; `milestones: []`, `issues: []`, `unassignedIssues: 0` for milestones).

Output, lifecycle, and binding:

- `view serve` writes the `ok` JSON envelope (`code: "view.started"`, `data: {url, lifetime: "connection"}`) to stdout and stays in the foreground until stopped, closing the listener on `SIGINT` or `SIGTERM` and exiting `128+n` (`130` / `143`). With `--qr`, it also writes a terminal QR code for the token-bearing workbench URL to **stderr**; `--open` opens that URL in a browser. Over MCP (`mstar_view` with `action: "serve"`, `"list"`, or `"decisions"`), repeated `serve` calls on one connection with the same resolved harness root, port, bind, target, lang, read-only, and normalized `trust-proxy` allowlist configuration reuse the live listener; differing options open their own listener.
- `--bind auto` is the default: prefer a non-internal Tailscale IPv4 interface in `100.64.0.0/10`, otherwise bind `127.0.0.1`. Explicit `--bind tailscale` stays strict IP-only (no hostname resolution or network probe) and fails closed with `view.tailscale-unavailable` when none is available; explicit `--bind 127.0.0.1` is loopback-only. `--bind lan` selects a non-internal, non-loopback, non-link-local IPv4 interface excluding `100.64.0.0/10` and prefers physical interfaces over virtual/bridge/tunnel names (falling back to the remaining candidate if none matches) so Tailscale is never chosen as LAN; wildcard binds (`0.0.0.0`, `::`) are refused.
- `--harness <path>` is an explicit harness-root selector, including isolated non-Git harness roots for tests and automation; omitting it uses the invocation's control root (in a Git repository, the main worktree's harness root). In a Git repository an explicit `--harness` must also resolve to the main worktree's harness root — a linked-worktree `.mstar` refuses with `harness.root-not-main`. Whether explicit or omitted, `--harness` only ever resolves the `notes`, `iterations`, and `evidence` view roots — it is not a generic `--dir` file browser.

Security and decision boundary:

- Open the exact printed URL (or scan its QR): its `?token=...` is exchanged via a `302` redirect for an `HttpOnly`, `SameSite=Lax` session cookie. Because that cookie is not sent from cross-site frames, `--frame-ancestors` refuses cross-site ancestors with recovery and accepts only same-site origins (exact host or loopback alias) matching the bound host or a startup-configured `--trust-proxy <host-or-origin[,...]>` origin. `--trust-proxy` takes a comma-separated startup allowlist of bare `host[:port]` or `http(s)://host[:port]` entries; wildcards, paths, queries, fragments, credentials, empty entries, non-http(s) schemes, invalid ports, and the bare boolean flag are refused before listening with recovery. `Host` must match the bound `host:port` (or loopback alias) or a startup-configured trusted proxy entry; the allowlist is never derived from request headers. Forwarded headers (`X-Forwarded-Host`, validated `http`/`https` `X-Forwarded-Proto`) are honored only from a loopback peer when `X-Forwarded-Host` matches a startup entry, and `expectedOrigin` is computed from that matched entry. Decision POSTs require the session CSRF header, an exact non-`null` `Origin`, `application/json`, and a body of at most 16 KiB.
- `--lang` localizes only workbench chrome. When set to `auto`, it first reads the process language preference chain (`MSTAR_PROCESS_LANG`, `{HARNESS_DIR}/config.ini`, `~/.mstar/config.ini`, and `.mstarc [language].process`). If those layers leave the language as `auto`, the workbench falls back to the stored browser preference and then the browser language. Authored decision questions, options, lock prompts, Steering Memo findings, and Owner notes stay verbatim. Review pins and browser preferences stay in browser storage. `GET /api/decisions` returns `{ decisions, allDecisions, records, readOnly }` (`decisions` pending-only, `allDecisions` all extracted decisions for the selection), and a successful `POST /api/decisions` returns `{ receipt, records }`, so the browser keeps decided cards and Revise after a hard reload. SSE on `/api/events` sends content-free typed events (`update` as `{"type":"update"}` and `owner-decision` as `{"type":"owner-decision"}`) on separate debounce timers. Under `--target`, `/api/events` sends only target-packet notifications. After its own successful append the browser suppresses at most one `owner-decision` notice inside a 2-second pre-POST window and keeps `update` and external notices visible. Browser auto-refresh is opt-in.
- `--read-only` serves the catalog and decision views and refuses decision writes (`view.read-only`, HTTP `403`). When `serve` runs with a non-empty `--target`, all six packet routes (`/api/packets`, `GET /api/decisions`, `POST /api/decisions`, `/api/document`, `/view/*`, and `/sandbox/*`) serve only the target packet. Out-of-scope requests refuse with `view.target-out-of-scope` (HTTP `403`), and `/api/packets` returns `scope` (`{ mode: "target", bundleId, file? }` or `{ mode: "all" }`). Iteration bundles and standalone dated notes sit outside the decision boundary and refuse with `view.iterations-read-only` or `view.standalone-browse-only` (HTTP `403`). Unexpected request-handler or decision POST failures return `view.internal-error` (HTTP `500`) with recovery text. A validated decision appends a fenced-YAML record to `<bundle-dir>/owner-decisions.md` only (`O_APPEND | O_NOFOLLOW`, symbolic links refused) and supersedes prior records by writing `supersedes` in the new record while leaving prior records untouched. A non-steering receipt grants no execution or verification authority: it leaves run ledgers and plan documents unchanged, never merges, and does not call `verify resolve-memo`. For `steering:*` decisions on `evidence:` bundles, `view decide` synchronously calls `resolveSteeringMemo` (mapping `fix-reverify` → `fixed-and-reverified`, `owner-waive` → `owner-waived` with a required non-empty `--note`, and `reopen-plan` → `plan-reopened`), refusing `view.decision-write-refused` on failure and rolling back the appended receipt with `removeOwnerDecisionReceipt` when `owner-waived` resolution fails. Agents read non-steering receipts and apply them through the owning workflow or verification verb.
- Receipt format, supersession, and lock choices: each appended YAML record stores canonical `decision_id` (`dec-…`) and `receipt_id` (`"OD-001"`, `"OD-002"`, … from valid parsed record count plus one; blocks without `receipt_id` are ignored on read), and JSON records return them as `decisionId` and `receiptId`. `supersedes` stores the superseded canonical `decision_id`. Same-revision **Revise** and re-approval on a newer revision both supersede the latest active same-key receipt via `supersedesDecisionId`: the target must be the latest active receipt for that bundle and decision key with an equal or older token revision (`r1` < `r2`, `r1` < `r1+p1`, `r1+p1` < `r1+p2`), otherwise the server refuses `view.unknown-supersedes` (HTTP `403`). Re-submitting an already-decided revision without `supersedesDecisionId` refuses `view.stale-decision` (HTTP `403`). Frontmatter decision entries with `kind: lock` or `type: lock` render option-less **Lock Direction** / **Request Revision** actions (`lock-direction` / `request-revision`, with no `selectedOption`).

Examples (replace the placeholder selector with a bundle id from `view list` or an exact root-relative relPath):

```bash
# List bundles with honest decision counts, optionally filtering to pending bundles
mstar-harness view list --pending

# Tailscale review with a terminal QR code on stderr and Chinese chrome
mstar-harness view serve --bind tailscale --port 4173 --lang zh --qr

# Narrow to one packet (or file) and serve read-only
mstar-harness view serve --read-only --target notes:2099-01-01/example-review
mstar-harness view serve --target notes:2099-01-01/example-review --file goal-contract.md

# Read pending decisions only, inspect receipts for one bundle, or wait for a new receipt
mstar-harness view decisions --pending
mstar-harness view decisions --bundle notes:2099-01-01/example-review
mstar-harness view decisions --wait --timeout 300 --bundle notes:2099-01-01/example-review

# Append one Owner decision receipt directly from the CLI (exact bundle id or relPath)
mstar-harness view decide --bundle notes:2099-01-01/example-review --key pick --revision r1 --action select --option a

# Read-only control-plane snapshot (active file-native runs plus store-free review bundles)
mstar-harness status snapshot --pending
```

Design rationale and consequences: [Review workbench ADR](adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md).

## Portable artifact bundles (`mstar artifact`)

The `artifact` family (`mstar-harness artifact`, MCP `mstar_artifact`) packs anchor, evidence, owner-decision and tamper-lock inputs into an immutable, redacted, SHA-256 verified portable bundle (`mstar-artifact/1`) in directory or `.tar.gz` form without touching `collaboration.db` or the network. It is published only on the full MCP profile (`mstar mcp --profile full`); the default runtime profile publishes only the six core control-plane families (`status`, `run`, `planboard`, `verify`, `view`, `schema`) and withholds `mstar_artifact`. `mstar schema --family artifact` lists the members with `profile: "full"`. Owning skill: `mstar-artifacts`.

| Verb | Purpose | Options |
|---|---|---|
| `mstar-harness artifact pack` | Pack inputs into a new bundle directory or `.tar.gz` archive (`effects: write`). `--role blind-verifier` mechanically strips diffs, patches, source files and QC conclusions into `strippedEntries[]`. | `--out <path>`, `--role <owner-full\|blind-verifier>` (default `owner-full`), `--anchor <dir>`, `--evidence <dir>` (repeatable), `--decisions <file>` (repeatable), `--tamper-lock <file>` (repeatable), `--source-repo <text>`, `--source-ref <text>` |
| `mstar-harness artifact verify` | Verify a bundle fail-closed: manifest schema, sizes, hashes, unlisted files, symlinks, path escapes and blind-verifier contamination (`effects: read`). | `<bundle>` |
| `mstar-harness artifact unpack` | Verify and safely unpack a bundle into a fresh output directory, refusing tar-slip, symlinks and escaping entries (`effects: write`). | `<bundle>`, `--out <dir>` |

Command help is the flag authority: `mstar-harness schema --family artifact` or `mstar-harness schema --command artifact.pack`, `artifact.verify`, `artifact.unpack`. Design rationale and consequences: [Portable artifact bundle ADR](adr/implemented/architecture/2026-12-27-portable-artifact-bundle.md).

## Prompt-to-skill drafts (`mstar skill-draft`)

The `skill-draft` family (`mstar-harness skill-draft`, CLI-only) deterministically turns explicit prompt samples or structured sources (drift candidates, issues, or a curated knowledge document) into a redacted `SKILL.md` draft under the gitignored `{NOTES_DIR}/<date>/skill-drafts/<slug>/` directory, runs skill lint plus single-file budget checks without network, LLM, or child processes, and promotes a lint-passing draft only on an explicit human command to an explicit destination (`--to <precedent|knowledge|workflow-skill>` or `--target <dir>`). Both commands are CLI-only (`toolProfileOf` is `cli-only`): no MCP tool is published, the default runtime profile stays at the six core control-plane families, neither command scans unspecified host directories or edits host configuration, and drafts never auto-mount. Owning skill: `mstar-skill-authoring`.

| Verb | Purpose | Options |
|---|---|---|
| `mstar-harness skill-draft generate` | Deterministically write a redacted, human-reviewable `SKILL.md` draft under `{NOTES_DIR}/<date>/skill-drafts/<slug>/` from explicit `--input` files or one structured source (`--from-drift`, `--from-issue`, or `--from-knowledge`), then run skill lint and single-file budget checks (`effects: write`). The four input modes are mutually exclusive. Lint or budget failures keep the draft on disk for revision; an existing draft requires `--overwrite`. | `--name <slug>` (required), `--input <file>` (repeatable regular `.md`/`.txt`/`.jsonl`), `--from-drift <json-file>` (drift candidate from an `audit drift` JSON report), `--key <rootCauseKey>` (selects one candidate when `--from-drift` holds multiple), `--from-issue <id,id,...>` (comma-separated issue IDs read read-only from `collaboration.db`), `--from-knowledge <doc-path>` (regular `.md` verified inside resolved `{KNOWLEDGE_DIR}`), `--date <YYYY-MM-DD>` (default today (UTC)), `--overwrite` |
| `mstar-harness skill-draft promote` | Re-lint and budget-check a draft `SKILL.md`, then write it to an explicit destination: `--to precedent` (`{DECISIONS_DIR}/precedents/<yyyy-mm-dd>-<slug>.md`), `--to knowledge` (`{KNOWLEDGE_DIR}/<category>/<slug>.md`), `--to workflow-skill` (`.agents/skills/<name>/SKILL.md` plus root `AGENTS.md` marker refresh), or `--target <dir>`; omitting both refuses `skill-draft.destination-required`; refuses an existing target unless `--force` and never edits host configuration (`effects: write`). For `--to knowledge`, `--category` and `--severity` default to the draft frontmatter or `best-practices` / `low`, and `--category` must be one of the 10 knowledge categories (`api-design`, `architecture-patterns`, `best-practices`, `conventions`, `design-patterns`, `developer-experience`, `documentation`, `testing-patterns`, `tooling-decisions`, `workflow-patterns`); an invalid category or severity refuses `skill-draft.knowledge-path-invalid`. | `<draft-dir>`, `--to <precedent / knowledge / workflow-skill>`, `--target <dir>`, `--principles <P1,P2>` (required for precedent), `--source-type <owner-decision / override / adr / pr-disagreement>` (required for precedent), `--reconsider-trigger <text>`, `--subsystems <csv>`, `--covered-paths <csv>` (auto-pins `sync_commit` to `HEAD`), `--module <name>`, `--category <dir>`, `--severity <critical\|high\|medium\|low>` (knowledge only), `--force` |

Command help is the flag authority: `mstar-harness schema --family skill-draft`.

## Process Language Configuration (`mstar harness config`)

The two-lane language contract keeps Git-tracked repository artifacts (`tracked`) separate from local process artifacts and workbench chrome (`process`). Inspect effective settings with `mstar-harness harness config` or `mstar-harness harness paths` (which prints `data.language`: `{ tracked, process, sources, files }`).

| Verb | Purpose | Options |
|---|---|---|
| `mstar-harness harness config` | Read effective two-lane language preferences, or write `[language].process` to project or global `config.ini` while leaving tracked `.mstarc` unchanged (`effects: read, write`). | `--scope <scope>` (`project` default, or `global`), `--process-lang <lang>` (`auto`, `zh`, or `en`), `--harness <path>` (override the project harness directory) |

Precedence and validation:

- `process` resolves highest-to-lowest across explicit caller override (for example, `view serve --lang`) > `MSTAR_PROCESS_LANG` > `{HARNESS_DIR}/config.ini` > `~/.mstar/config.ini` > `.mstarc [language].process` > `auto`.
- `tracked` resolves only from `.mstarc [language].tracked` (default `en`).
- A higher-layer `"auto"` keeps lookup moving down the chain for a concrete `"zh"` or `"en"`. When every layer is absent or `"auto"`, `process` resolves to `"auto"` and `sources.process` records the highest layer that declared `"auto"` (or `"default"`).
- Validation covers every present layer. An invalid value in any layer fails with `language.invalid-value`, even when a higher layer sets a valid value. Before writing, the command validates all non-target layers so a failed write leaves disk unchanged. You can still repair a corrupted target `config.ini`.

Write safety:

- Writes update only `[language].process` in the selected project (`{HARNESS_DIR}/config.ini`) or global (`~/.mstar/config.ini`) file. Existing sections, comments, blank lines, and keys stay intact, and tracked `.mstarc` stays unchanged.
- Symlinked targets refuse with `language.symlink-refused`. Missing project harness directories, including an explicit nonexistent `--harness`, refuse with `path.harness-not-found` and leave the filesystem unchanged.

## Seeding the decision corpus (`mstar harness init --decisions`)

`mstar harness init [path]` scaffolds the harness directories, local notes directory, canonical `.gitignore` snippet when the default harness root applies, `.agents/AGENTS.md` harness-layer notes, and selected skill/decision seeds, then returns its created/skipped JSON report. It does **not** update root `AGENTS.md` or run readiness checks itself: run `mstar harness sync-agents --apply` and `mstar setup --check` afterward as separate follow-up steps (its `--help` description states this as an imperative). Decision OS seeding is an explicit opt-in on this verb:

| Option | Behavior |
|---|---|
| `--decisions` | Also seed the static read-only `.agents/skills/project-decision/SKILL.md` router and `{DECISIONS_DIR}/` starter documents (`principles.md`, `goals.md`, `autonomy.md`, `precedents/README.md`). Existing files are kept; an unpinned `sync_commit` is pinned on rerun. |
| `--refresh-skills` | Overwrite the static built-in `.agents/skills` templates with the current CLI templates (`corpus-discovery` always; `project-decision` with `--decisions`; `design-system` when a design surface exists). Symlinked targets refuse. |

`harness init` also seeds `.agents/skills/design-system/SKILL.md` only when `DESIGN.md` or `design-system/` exists; backend and CLI repositories receive no design-system skill. Corpus layer boundaries and lifecycle rules belong to `mstar-doc-corpus` ([decisions contract](../skills/mstar-doc-corpus/references/decisions.md)). `{DECISIONS_DIR}` resolves from `.mstarc` `[config] decisions_dir`, else the candidate chain `.agents/decisions/` then `docs/decisions/`. Inside a linked worktree, tracked workspace files (`.agents/**`, corpus dirs, `.mstarc`, `.gitignore`, `.agents/AGENTS.md`, root `AGENTS.md` index) are written to the invoking worktree checkout, while the gitignored `{HARNESS_DIR}` process dirs stay at the control checkout's `.mstar/`.

## Syncing the AGENTS.md project-skills index (`mstar harness sync-agents`)

`mstar-harness harness sync-agents` (command id `harness.sync-agents`, owning skill `mstar-conventions`) previews (default dry-run) or writes (`--apply`) the idempotent `<!-- mstar:repo-skills:start/end -->` index block in repository-root `AGENTS.md` — distinct from `.agents/AGENTS.md` harness-layer notes. It lists only regular project-local `.agents/skills/*/SKILL.md` directories, includes zero plugin skills, and never touches `CLAUDE.md`.

| Option | Behavior |
|---|---|
| `--project-dir <abs>` | Target repository root (defaults to the invocation workspace directory). A non-directory refuses `harness.sync-agents.invalid-dir`. |
| `--apply` | Write the updated marker block to root `AGENTS.md` (omitted: print dry-run preview only). |

Missing or markerless `AGENTS.md` files do **not** fail: with `--apply`, a missing root `AGENTS.md` is created with `# AGENTS.md` plus the block (`mode: "create-file"`), an existing file without markers gets the block appended (`mode: "append-block"`), and a file with one valid ordered marker pair has that block replaced (`mode: "replace-markers"`); dry-run previews the same `mode` without writing. `harness.sync-agents.markers-invalid` is refused only for duplicated (`start` or `end` count > 1), unbalanced (`start`/`end` counts differ), or reversed (`end` before `start`) markers. Symlinked root `AGENTS.md` or `.agents/skills` refuse `harness.sync-agents.symlink-refused`. MCP publication is `mstar_harness` action `sync-agents` on the `full` profile only.

## Seeding the design-system project skill (`mstar design-md init-skill`)

`mstar-harness design-md init-skill` (command id `design-md.init-skill`, owning skill `mstar-design-md`) seeds the read-only, zero-CLI `.agents/skills/design-system/SKILL.md` template (with `sync_commit` pinned to `HEAD`) and refreshes the interior of an existing root `AGENTS.md` `mstar:repo-skills` marker block if present. It bundles zero plugin skills and never touches `CLAUDE.md`.

| Option | Behavior |
|---|---|
| `--project-dir <abs>` | Target repository root (defaults to the invocation workspace directory). |
| `--force` | Overwrite an existing `.agents/skills/design-system/SKILL.md` file. |

On MCP it is published on `mstar mcp --profile full` as an action of `mstar_design_md` (`design-md` maintenance family); it is withheld from the default `runtime` profile.

## Read-only drift miner (`mstar audit drift`)

`mstar audit drift` (command id `audit.drift`, `effects: read`, owning skill `mstar-audit`) clusters recurring failure signals by normalized lowercase `rootCauseKey`. It writes nothing, opens no network connection, and spawns no child process. It runs from the CLI regardless of MCP profile. On MCP it is the `drift` action of `mstar_audit`, which is published only on `mstar mcp --profile full` (the default `runtime` profile publishes only `status`, `run`, `planboard`, `verify`, `view`, and `schema`).

Options for `mstar-harness audit drift` (`audit drift --help` and `schema --command audit.drift` are the authority):

| Option | Meaning |
|---|---|
| `--pr-findings <file>` | Absolute path to an optional operator-supplied PR findings JSON file. Accepts a bare array or `{findings:[...]}`; each entry requires a non-empty `rootCauseKey` and a string or number `pr`, plus optional `source`, `location`, and `observedBehavior`. Findings are read from this file only. |
| `--harness <path>` | Absolute harness root holding `evidence/` and the collaboration lane. Defaults to the resolved control root or invocation workspace. A nonexistent or non-directory root refuses with `audit.drift.harness-missing` (exit `1`). |
| `--include-curated-knowledge` | Also scan resolved `{KNOWLEDGE_DIR}` for Markdown documents with frontmatter `promote_candidate: true` and emit `data.curatedCandidates[]` (`effects: read`; writes nothing). |
| `--include-decisions` | Also scan `{HARNESS_DIR}/{notes,evidence}` for active `owner-decisions.md` overrides, revisions, and sanitized notes and emit `data.decisionOverrides[]` plus decision totals in `data.totals` (`decisionsScanned` counts only active, non-superseded receipts, keeping the newest per `bundleId + decisionKey`; `skippedDecisionBlocks` counts unparseable or incomplete fenced YAML blocks). |

Signal sources, clustering, and output:

- **Steering Memos:** files matching `evidence/**/steering/memo-*.md` under the harness root. The root-cause key comes from frontmatter `root_cause_key`, else the first dotted token (excluding file extensions) found in frontmatter `counterexample` or the `## Finding` body. The distinct source is the memo's `run_id` line, else the enclosing evidence run directory name, else the file basename. Memos with no root-cause key are grouped into a single `skipped` entry with `rootCauseKey: ""` and reason `no-root-cause-key`.
- **Issue-store occurrences:** read from the local issue store by `rootCauseKey` (an uninitialized collaboration lane contributes none). Each occurrence source is `<issueId>:<sourceIdentity>` and carries its `location` when present. Store errors refuse with their engine code and recovery.
- **PR findings:** entries from `--pr-findings`, keyed by `rootCauseKey` with distinct source equal to `pr` (and `reviewers` collected from non-empty `source` values). A missing file refuses with `audit.drift.pr-findings-missing`; malformed JSON or entries refuse with `audit.drift.pr-findings-invalid` (both exit `1` with typed recovery).
- **Curated knowledge and decision overrides (opt-in):** with `--include-curated-knowledge`, `data.curatedCandidates` lists `{KNOWLEDGE_DIR}` documents marked `promote_candidate: true` for review and promotion. With `--include-decisions`, `data.decisionOverrides` lists active `owner-decisions.md` overrides, revisions, and sanitized notes (with `targetSketch` pointers aimed at `{DECISIONS_DIR}/precedents/` or the core decision files), and `data.totals` also reports `decisionsScanned` and `skippedDecisionBlocks`. `decisionsScanned` counts active (non-superseded) decision receipts, keeping only the newest receipt per `bundleId + decisionKey`; `skippedDecisionBlocks` counts unparseable or incomplete fenced YAML blocks.
- **Threshold and result:** `data.candidates` contains only clusters with `count >= 2` across `distinctSources >= 2`. Each candidate reports `rootCauseKey`, `count`, `distinctSources`, sorted `sources`, per-kind `signals` (`memos`, `issues`, `prFindings`), optional `reviewers`, a constraint-ladder `carrier` (`remove`, `test`, `lint`, `runtime`, `prose`, or `skill`), and a `targetSketch`. Every other cluster appears in `data.skipped` with `reason` equal to `no-root-cause-key`, `single-occurrence` (`count < 2`), or `single-source` (`distinctSources < 2`). `data.totals` reports `memosScanned`, `issuesScanned`, and `prFindingsScanned` (plus decision totals when `--include-decisions` is set). Candidates and skipped rows sort by `rootCauseKey` (then `reason`).

## Decision corpus health (`mstar audit health`)

`mstar audit health` (command id `audit.health`, `effects: read`, owning skill `mstar-audit`) is a read-only decision-corpus and subsystem health miner. It writes nothing: suggestions are emitted as zero-write `mstar planboard add` commands. On MCP it is an action of `mstar_audit` on the `full` profile.

| Option | Meaning |
|---|---|
| `--project-dir <abs>` | Absolute project root holding `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` and `.agents/skills/project-decision/SKILL.md`; defaults to the invocation workspace. A nonexistent project root refuses `audit.health.project-missing`. |
| `--harness <abs>` | Absolute harness root holding `notes/`, `evidence/`, and `planboard.md`; defaults to the resolved control root or `<project-dir>/.mstar` when present. A nonexistent explicit harness refuses `audit.health.harness-missing`. |

Behavior: checks `{DECISIONS_DIR}` core files and active `precedents/*.md` for `sync_commit` drift, line budget, Autonomy Tiers, and subsystem goals; advises `decisions.router-missing` when the fixed `project-decision` router skill is absent; summarizes active `owner-decisions.md` overrides (`decisionOverrideSummary.decisionsScanned` counts only active non-superseded decision receipts, keeping the newest per `bundleId + decisionKey`; `skippedDecisionBlocks` counts unparseable or incomplete fenced YAML blocks) and `planboard.md` counts; refuses `audit.health.decisions-missing` (exit `1`) with recovery `mstar harness init --decisions` when the decision corpus is absent, and refuses `audit.health.symlink-refused` on symlinked corpus paths. Reviewed override/note receipts are settled with `mstar audit override-review` (append-only `decision-override-reviews.json`); `audit health` stays read-only and never edits `owner-decisions.md`.

## Owner decision override settlement (`mstar audit override-review`)

`mstar audit override-review` (command id `audit.override-review`, `effects: read, write`, owning skill `mstar-audit`) settles one reviewed `owner-decisions.md` override/note receipt without editing history. It atomically appends one record to `{HARNESS_DIR}/decision-override-reviews.json` (`{version: 1, reviews: [{decisionId, receiptId, bundleId, decisionKey, targetRevision, reviewer, reason, reviewedAt}]}`); `audit health` and `audit drift --include-decisions` exclude a candidate only when `(decisionId, receiptId, targetRevision)` matches. A missing or corrupt ledger fails open (nothing settled). Repeating the same triple is idempotent and appends no duplicate record. On MCP it is an action of `mstar_audit` on the `full` profile.

| Option | Meaning |
|---|---|
| `--decision-id <id>` | Required decision id of an active `owner-decisions.md` override/note receipt. |
| `--receipt-id <id>` | Required receipt id of that active receipt. |
| `--target-revision <rev>` | Required `target_revision` recorded on the receipt; a revised receipt needs a new review. |
| `--reviewer <name>` | Required reviewer name recorded on the settlement entry. |
| `--reason <text>` | Required reason the receipt was reviewed. |
| `--harness <path>` | Optional absolute harness root holding `notes/`, `evidence/`, and the settlement ledger; defaults to the resolved control root or invocation workspace. |

Success returns `{ settled, pending }`: `settled` is the appended or already existing review record, and `pending` is the remaining unsettled override/note count. An unknown active receipt refuses `audit.override-review.receipt-unknown` (exit `1`) with recovery naming `mstar audit drift --include-decisions`; a malformed ledger refuses `audit.override-review.ledger-corrupt`; a missing harness root refuses `audit.override-review.harness-missing`. `owner-decisions.md` files are never modified.

## Decision calibration evaluation (`mstar audit decision-eval`)

`mstar audit decision-eval <mode>` (command id `audit.decision-eval`, owning skill `mstar-audit`) runs the file-native blind close-call decision calibration harness. `mode` is required and one of `init`, `lint`, or `score`; on MCP it is an action of `mstar_audit` on the `full` profile. Blind `packets/` are kept separate from `sealed/` ground truth so ground-truth labels never enter the packet the model sees.

| Option | Meaning |
|---|---|
| `<mode>` | Positional required mode: `init` (scaffold), `lint` (read-only pre-flight), or `score` (score predictions). |
| `--dir <abs>` | Absolute eval directory holding `packets/` and `sealed/`; defaults to `{HARNESS_DIR}/evals/decisions`. |
| `--harness <abs>` | Absolute harness root holding `notes/` and `evidence/`; defaults to the resolved control root or `<cwd>/.mstar`. |
| `--from-overrides` | `init` only: seed redacted discriminating draft stubs from `owner-decisions.md` overrides. |
| `--force` | `init` only: overwrite existing `packets/cases.json` and `sealed/ground-truth.json` (refuses `audit.decision-eval.exists` otherwise). |
| `--arm-b <file>` | `score` only (required): path to a `closecall-predictions/v1` JSON file for Arm B. |
| `--arm-a <file>` | `score` only (optional): path to a `closecall-predictions/v1` JSON file for Arm A baseline. |

Modes: `init` scaffolds the blind packets and sealed ground truth (`effects: read, write` on `init`; `lint` and `score` are read-only). `lint` runs leakage, schema, and balance pre-flight checks and refuses `audit.decision-eval.lint-failed` on failure. `score` scores Arm B predictions (and optional Arm A) with saturation and `L1` eligibility checks; malformed or missing prediction files refuse `audit.decision-eval.invalid-predictions` / `audit.decision-eval.missing`.

## PR check and bot settlement (`mstar pr checks`)

`mstar pr checks` (command id `pr.checks`, owning skill `mstar-delivery`) is a read-only settlement probe for a pull request's required CI checks and attached review bots. On MCP it is published on `mstar_pr` only under `mstar mcp --profile full`; the CLI is unchanged on both profiles. Options (`pr checks --help` and `schema --command pr.checks` are the authority):

| Option | Meaning |
|---|---|
| `--pr <n>` | Required positive integer pull request number (missing or invalid values exit `2` with `command.invalid-input`). |
| `--provider <id>` | Registered forge adapter id (default `github`). An unregistered id refuses with `pr.checks.unsupported-provider`. |
| `--bot-check <name>` | Optional repeatable exact check-run name of an attached review bot (array input `botCheck` on MCP). Defaults to "mstar-inspector review" when omitted. Every explicitly named bot must settle. At most one marker-publishing bot (the default "mstar-inspector review" bot) is supported per probe; other requested bots are marker-less and settle on current-head check-run evidence only. |
| `--marker-prefix <text>` | Optional HTML comment prefix for the single marker-publishing bot's overall comment. Passing it with multiple `--bot-check` values refuses `pr.checks.marker-prefix-multi-bot`. An empty value for the marker-publishing bot refuses `pr.checks.marker-prefix-required`. |
| `--max-pages <n>` | Page cap per paginated endpoint (100 entries per page; default `50`, integer between `1` and `500`). |

Settlement rules (`data` fields and types from `evaluatePrChecks`):

- `data` returns `head`, `pushIdle`, `settled`, `requiredCi` (`status` one of `green`, `pending`, `failing`, or `none`, plus counts and per-check `bucket`s), `bots`, `warnings`, and `activeBlockers`. If the PR head moves while checks are read, the probe refuses with `pr.checks.head-moved` and names the new head in recovery.
- Each entry in `bots` reports `name`, `state` (`settled`, `running`, `failed`, `neutral`, `unsettled`, or `not-attached`), per-bot `settled`, `conclusion`, `headSha`, `verdict`, `inherited`, `reviewedHead`, and `activeBlockers`. Per-bot `settled` is true only when `state` is `settled`, except for the omitted implicit default bot where `not-attached` is non-blocking. An explicitly named `--bot-check` with no run has `state: "not-attached"` and `settled: false`. Every bot check-run and marker verdict is bound to the current head SHA; marker-less bots settle on a `success` check run on the current head, while the marker-publishing bot also checks its `publication:v1` `sha=` comment, omitted-finding count, blocking verdict, and proven empty-increment inheritance.
- Aggregate `settled` is true only when `pushIdle` is true, `requiredCi.status` is `green`, every entry in `bots` has `settled: true`, and `activeBlockers` is empty. Any attached bot that is not settled on the current head therefore sets `settled: false` and adds `bot:<name>:...` reasons to `activeBlockers`.
- When no required checks are configured, `requiredCi.status` is `"none"` and `warnings` includes `"requiredCi: no required checks configured; cannot prove required CI is green"`, so aggregate `settled` stays `false`.
- Settlement uses generic check-run status/conclusion and the optional marker comment fields only. It adds no bot-specific score format parser, so bot score bars from other review systems are outside this probe's judgment.

## PR merge gate (`mstar pr merge-gate`)

`mstar pr merge-gate` (command id `pr.merge-gate`, `effects: read, validate, process, service`, owning skill `mstar-delivery`) evaluates a pull request for merge readiness: it resolves the PR head against the provider, refuses while unresolved review threads remain unless `--confirm <file.json>` supplies the two-confirmation waiver record, and enforces the open-Steering-Memo gate. On MCP it is an action of `mstar_pr` under `mstar mcp --profile full`. Options (`pr merge-gate --help` and `schema --command pr.merge-gate` are the authority):

| Option | Meaning |
|---|---|
| `--pr <n>` | Required positive integer pull request number. |
| `--confirm <file.json>` | Optional two-confirmation record `{head, confirmations: 2, threads: [<thread id>...], digest}` that authorizes merging while threads stay unresolved. |
| `--max-pages <n>` | Page cap for the thread scan (100 threads per page; default `50`). |
| `--provider <id>` | Registered forge adapter id (default `github`); an unregistered id refuses. |
| `--run <id>` | Optional active run id whose open Steering Memos gate this merge instead of matching the PR head branch against run tracks. |

Steering gate: an explicit `--run <id>` must resolve to a readable run ledger; a missing or unreadable ledger refuses `pr.merge-gate.run-unreadable` (exit `1`, recovery `mstar run status --run <id>`), while a readable non-active run ledger passes the gate without blocking. Without `--run`, every active run ledger under `{RUNS_DIR}` whose track `branch` matches the PR head branch is checked; a run ledger that cannot be read while scanning also refuses `pr.merge-gate.run-unreadable`. When any selected active run has an open Steering Memo, the gate refuses `coordination.steering-unresolved` (exit `1`) with `details.open_memos` and `details.blocked_runs`, naming the `mstar verify record`, `mstar verify resolve-memo`, and `mstar view decide` recovery routes.

## Verification evidence (`mstar verify`)

The `verify` family (`mstar-harness verify`, MCP `mstar_verify`) manages Base-first verification manifests, blind verifier packets, verdicts, Steering Memos, and owner digests across both `sync-checkpoint` and `async-sidecar`. Command help (`mstar-harness verify <verb> --help` / `mstar-harness schema --command verify.<verb>`) is the flag authority.

- **Evidence storage boundary (`verify.invalid-input`):** All verification observations, captures (`captures/<scenario-id>.png`), and blind verifier reports live exclusively under `<harnessRoot>/evidence/<run-id>/{base,cp-<k>}/<attempt>/` (or `<run-id>/<plan-id>/` when distinct). Any `--observation`, `--base-observation`, `--cp-observation`, or `--report` resolving inside `<harnessRoot>/sdd/` is refused with `verify.invalid-input` and recovery naming `<harnessRoot>/evidence/<run-id>/`.
- **Base-first model (`--base-status`, `--base-reason`):** `init`, `packet`, and `record` accept `--base-status <captured|feature-absent|not-applicable>` and `--base-reason <text>`. Both fields are persisted in `manifest.json` and surfaced in `verify status` and `digest.md` alongside Base ↔ CP capture pairing counts.
- **`verify.base-missing` visual gate:** Under `verification_surface: visual` (both `sync-checkpoint` and `async-sidecar`), `verify packet` hard-refuses `verify.base-missing` when neither paired Base observation/captures nor `--base-status feature-absent --base-reason "<proof>"` is supplied, and `--surface <visual|behavioral|none>` persists the surface on the manifest. Under the visual surface with a confirmed prototype, both the prototype and CP renders are required (`verify.visual-captures-missing`); `--fixture-file` must be readable and tracked (`git ls-files`; a newly staged file passes; else `verify.fixture-not-tracked`); an in-slice claim that waives or deviates from the confirmed prototype requires an active Owner waiver receipt on `verify packet` (`--owner-waiver-receipt`, else `verify.prototype-waiver-unattested`). Packets carry deterministic `## Visual Captures` sections and a self-contained offline `visual-compare/index.html`. Under `async-sidecar`, an unpaired lone `--observation` is also refused unless `feature-absent` + reason is recorded. Unresolved Steering Memos remain the hard refusal boundary (`coordination.steering-unresolved`).
- **Paired diff index:** `diff-index.md` is generated for both `sync-checkpoint` and `async-sidecar` whenever paired Base and CP observations exist.
- **Ability-to-fail proof (`--ability-to-fail`):** `verify record` and `verify journey` accept `--ability-to-fail <text>` to record a falsifiable regression condition in `manifest.json` and `digest.md`.
- **Blind-packet observation guards (`verify packet`):** `verify packet` enforces stricter observation checks than `verify record` on observation files (`--observation`, or `--base-observation` with `--cp-observation`) and inline `--observation-text`.
  - Prior-verdict and score markers in observation content refuse with `verify.packet-contaminated` (exit `1`) on both `verify packet` and `verify record`. The refused labels are `prior verdict`, `Verification Verdict`, `QC Verdict:` (line form), `Verdict: <verdict>`, `score: <n>/<n>`, and `N/N score/verdict line`. Raw `diff --git` headers, diff hunk markers (`@@ -`), review/diff/report filenames, and source-code file extensions also refuse `verify.packet-contaminated`.
  - A `verify.packet-contaminated` refusal names the matched text marker in `details.matched_marker` (or the filename/extension rule in `details.matched_rule`), along with `field` and resolved paths where applicable, and returns an executable `recovery` command to rerun `mstar verify packet` after removing prior verdict/score lines and contaminated inputs.
  - Observation content without test-output evidence (recognized test commands or pass/fail counts) does not block packet creation. Instead `data.warnings[]` receives the non-blocking advisory `"Observation contains no test output (command, exit code, or pass/fail counts); confirm this checkpoint is non-executable or add the test run."`. Borderline markers (`## Findings`, `mstar-feedback`, `PM Acceptance Report`) and observation paths under a `review/` directory also produce non-blocking entries in `data.warnings[]`.
- **Steering Memo resolution (`verify resolve-memo`):** dispositions are `fixed-and-reverified`, `plan-reopened`, and `owner-waived` (`verify.leaf-seat-forbidden` for leaf-seat callers, as for `verify unlock-tests`). `fixed-and-reverified` requires a post-failure `on-track` attempt for the same checkpoint (auto-binding the latest post-failure attempt, or an explicit `--recovery-attempt <attempt-id>`), checks latest-attempt freshness, and does not accept `--reason` as a bypass. `owner-waived` requires a non-empty `--reason <text>` and a matching active Owner decision receipt (`owner-decisions.md`, or `--owner-waiver-receipt <OD-NNN|dec-...>` with optional `--owner-decision-file <abs-path>`), else `verify.recovery-invalid`. `plan-reopened` records the reopen and does not waive checkpoints or `async-sidecar`.
- **Packet provenance and revision binding (`verify packet`, `verify record`, `verify init`):** `verify packet` scans both `--in-slice` and `--deferred` for prototype-waiver claims (`verify.prototype-waiver-unattested`), rejects `code-review.md`, diff/review filenames, and expanded source-code extensions (`verify.packet-contaminated`), and redacts secrets in observation content. `verify record` requires canonical `--packet` provenance (target `run_id`/`cp`/`plan_id` binding plus revision headers, else `verify.packet-contaminated`), requires `--packet` for an `on-track` verdict on `visual` or `behavioral` surfaces except `verify journey` records, and stamps `goal_contract_revision` / `prototype_revision` on recorded attempts and Steering Memos. `verify init` works for Direct Contract runs with no run ledger and no prior `mstar run init`; `verify init`, `verify packet`, and `verify record` advance revisions forward while refusing plan `goal_contract_revision` drift or a backward `--prototype-revision` with `verify.manifest-conflict`.
- **Tamper-lock, bootstrap, doctor, and hermetic journeys:**
  - `mstar-harness verify lock-tests [--paths <p1,p2,...>] [--path <path>] [--reason <text>] [--harness <dir>]` adds validated repo-contained paths to `<harness>/locked-paths.json` (`{ paths, reason, unlocked_records? }`).
  - `mstar-harness verify unlock-tests [--paths <p1,p2,...>] [--path <path>] [--all] --reason <text> [--actor <name>] [--harness <dir>]` removes locked paths from `<harness>/locked-paths.json` and appends an audit entry (`{ path, reason, actor, timestamp }`) to `unlocked_records[]`; `--reason <text>` is enforced as non-empty by the engine at runtime. Recovery for a blocked locked-path edit or CI gate failure is `mstar verify unlock-tests --paths <path> --reason "<why>"`.
  - `mstar-harness verify bootstrap [--project-dir <abs-path>] [--app <name>] [--force] [--harness <dir>]` scaffolds a project-local `.agents/skills/verify-<app>/` behavioral verification checklist and `features/README.md` (this repository's local hermetic cockpit lives at [`.agents/skills/verify-mstar/`](../.agents/skills/verify-mstar/SKILL.md)). The `SKILL.md` frontmatter carries `kind: "verify"`, `sync_commit`, and starter `covered_paths`; when the root `AGENTS.md` carries the `mstar:repo-skills` marker block, bootstrap also refreshes its index.
  - `mstar-harness verify doctor [--project-dir <abs-path>] [--app <name>] [--covered-paths <p1,p2,...>] [--harness <dir>]` runs a read-only health check on `.agents/skills/verify-<app>/` for structure, `sync_commit` drift, and hermetic isolation cues. Declared `covered_paths` (from `SKILL.md`, `features/README.md`, or `--covered-paths`) are matched as glob and brace-glob patterns; the `covered-paths` / `covered-paths-missing` checks report declared paths that do not exist on disk.
  - `mstar-harness verify journey --run <id> --scenario <id> [--plan <id>] [--command <cmd>] [--outcome <passed|failed|blocked>] [--ability-to-fail <text>] [--evidence-dir <abs-path>] [--summary <text>] [--counterexample <text>] [--cp-sha <sha>] [--lang <auto|zh|en>] [--harness <dir>]` executes or records a hermetic journey scenario into the verification manifest, rejecting unit-only probes targeting `src/` and emitting a Steering Memo on failure.

## Repository lint gates (`mstar lint`)

The `lint` command (`mstar-harness lint`; MCP `mstar_lint` is published only on `mstar mcp --profile full`, while the CLI is unchanged) supports `--type` values `plan | skill | report | code | finding | provenance | specs | adr | acceptance | iteration | knowledge | markdown | compound | design-md | repo-skills | decisions | test-hygiene | locked-paths | arch-boundary`. The three diff-scoped repository checks (`test-hygiene`, `locked-paths`, `arch-boundary`) default their target to the git checkout root when omitted; run them against `origin/main` (falling back to `HEAD~1`) via `bun run lint:test-hygiene`:

- `mstar-harness lint --type test-hygiene --diff-base <ref>` — runs the diff-scoped (changed files and lines) test-hygiene ratchet for internal relative collaborator mocks, test-only exports, new non-invariant `src/*.test.*` mirrors, and V2 anti-accretion checks (`lint.test-hygiene.twin-file`, `lint.test-hygiene.bloated-file-growth`, `lint.test-hygiene.accretion-ratio`). Controlled by `.mstarc [testing]`: `ratchet` (`warn | error | off`, default `warn`; `ratchet = off` disables all `test-hygiene` checks), `invariant_paths` (comma-separated globs), `twin_file` (`error | warn | off`, inherits `ratchet`), `bloated_file_growth` (`warn | error | off`, default `warn`), `max_test_file_lines` (positive integer, default `1500`), `accretion_ratio` (`warn | error | off`, default `warn`), and `max_test_to_prod_ratio` (positive finite decimal matching `/^(?:\d+(?:\.\d+)?|\.\d+)$/`, rejecting `2e0` / `+1.5`, default `1.5`). The `accretion_ratio` check enforces the anti-noise floor `MIN_ACCRETION_NET_TEST_LINES = 80` (evaluates only when `diffTotals.prodAdded > 0` — added non-test production lines only, excluding deletions — `netTestLines = diffTotals.testAdded - diffTotals.testDeleted >= 80`, and `netTestLines / diffTotals.prodAdded > max_test_to_prod_ratio`).
- `mstar-harness lint --type locked-paths --diff-base <ref>` — runs the symmetric CI tamper-lock diff gate against `.mstar/locked-paths.json` (`{ paths, reason, unlocked_records? }`). Locked paths pass only with matching `unlocked_records[]` entries recorded via `mstar verify unlock-tests --paths <path> --reason "<why>"`.
- `mstar-harness lint --type arch-boundary [--diff-base <ref>]` — checks extracted imports against repeatable `.mstarc [architecture] deny_import=<fromGlob>-><toGlob>` rules (no-op when unconfigured; omits `--diff-base` for a full-repo scan).
- `mstar-harness lint --type decisions [target]` — validates the resolved `{DECISIONS_DIR}` corpus (`principles.md`, `goals.md`, `autonomy.md`, and `precedents/*.md` excluding `README.md`): frontmatter `kind`, `sync_commit` and `covered_paths`, balanced fences, zero local-harness path leaks, `goals.md` Subsystem/Goal/Guardrail table, `autonomy.md` L0/L1/revocation declarations, precedent filenames (`YYYY-MM-DD-<slug>.md`) and frontmatter, and a non-blocking 80-line `decisions.length-advisory` on `principles.md`/`goals.md`. Stale `sync_commit` (`decisions.sync-commit-stale`) is an advisory warning/marker (`exit 0` when nothing else fails); missing or unreachable `sync_commit` and missing core files (`decisions.file-missing`) remain hard violations (`exit 1`). A precedent with `status: superseded` that names no replacement refuses `decisions.precedent-superseded-without-replacement`. Symlinked paths refuse `decisions.symlink-refused`, and an absent corpus fails `decisions.corpus-missing`.
- `mstar-harness lint --type repo-skills [target]` — checks project-local `.agents/skills/*/SKILL.md` structure/frontmatter, links, and budgets, plus `sync_commit` metadata and the root `AGENTS.md` `mstar:repo-skills` index block. `repo-skills.sync-commit-stale` and `repo-skills.agents-index-drift` are non-blocking advisory warnings/markers (recover the index with `mstar harness sync-agents --apply`); `repo-skills.sync-commit-missing`, `repo-skills.sync-commit-invalid`, broken links, and structural violations refuse with `exit 1`.
- `mstar-harness lint --type design-md [target]` — validates `DESIGN.md` token frontmatter groups and references, contrast and fixture parity, `designSystem.generatedStylesheet` / `designSystem.consumerRoots` custom-property resolution, consumer dangling `var(--*)` / `bg-(--*)` references, and the single-source guard (`singleSource.consumerMode` is `"diff-base"` when `--diff-base <ref>` is passed with `designSystem.consumerRoots` declared, `"skipped-no-diff-base"` when roots exist without `--diff-base`, and `"skipped-no-consumer-roots"` when `DESIGN.md` declares no `designSystem.consumerRoots` regardless of `--diff-base`). A `.mstarc` `[config] design_system_check` command is surfaced in the result as `configuredCheck` and is never auto-executed. Target may be omitted (defaults to the checkout root) or point at the directory/file to check.
- `mstar-harness lint --type knowledge` / `--type compound` [target] [--diff-base <ref>] — validates knowledge documents against the schema contract, `sync_commit` staleness, and referenced repository paths. Without `--diff-base`, missing explicit repository paths surface as advisory `compound.reference-missing` markers; with `--diff-base <ref>`, a missing explicit repository path on a changed line escalates to a blocking `compound.reference-missing` violation.

Rule profiles: `--profile generic` (default) runs rules that hold for any repository and refuses explicit mstar-only types (`plan`, `report`, `finding`, `acceptance`, `iteration`, `provenance`) with a usage error naming `--profile mstar`; `--profile mstar` adds the harness methodology rules. Pass `--diff-base <ref>` to scope findings to the change against that ref, and `--annotations` to emit GitHub Actions `::error` annotations.

## /amazing-audit

```text
/amazing-audit [quick|deep] [category|prompt|harness|simplify|branch|next|roadmap]
```

**Purpose** — a read-only survey of a codebase as a senior advisor, producing a prioritized, evidence-backed review report under the review tree (`{REVIEW_DIR}/<date>-codebase-<level>-<round>/`). No source edits, no workflow or plan write, no commits: the audit is advisory and its only deliverable is the report. Findings stay in the report — nothing is captured to the issue store unless the user separately asks.

**When** — before an iteration (`pm-iteration`), to discover what is worth doing; or standalone, to build a prioritized backlog. `/amazing-pr-review` reviews an existing change rather than surveying the codebase, `/amazing-test-audit` audits the test suite rather than the whole codebase, and `/amazing-e2e-check` verifies behaviour rather than reading code.

**Args** — `quick` / `deep` set the effort level; an optional scope keyword narrows the pass (a category focus such as `bug`, `security`, `perf`, `tech-debt`, or the `branch` / `next` / `roadmap` scopes); the `simplify` variant runs a debt-focused deep pass over dead, duplicated, speculative and over-built surfaces. The `prompt` and `harness` scopes audit agent-visible text and runtime structure for target-model fit: assumptions, provenance, dated patterns, keep/measure decisions and a proposed change list, with no source edits or model calls.

**Hosts** — the direct entry is single-seat and dispatches no `scout` / `explore` or other seat; parallel audit lanes belong to an `mgr` / `pm` dispatch.

**Defined in** — [`commands/amazing-audit.md`](../commands/amazing-audit.md); direct card → `mstar-audit/references/command-entries/amazing-audit.md`; triggered direct pages → `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/model-fit-audit.md` (`target-model`); lead-only detail, never the startup path → the `mstar-audit` skill body; parallel audit lanes belong to an `mgr` / `pm` dispatch.

## /amazing-wish

```text
/amazing-wish [product|goal] [constraints]
```

**Purpose** — rewrite one product desire as a deliberately delusional, observable wish and hand back the cheapest way to prove it wrong. The report leads with a 10×/100× target on the measured baseline, compares it against an ambitious and a conservative baseline (mechanism, feasibility/cost/risk, validation each), and closes on a metric package — primary user-value metric, guardrails, baseline → target, cheapest falsifying experiment, and the kill and change-mind criteria. A rewritten Wish Prompt is omitted by default and appended only when requested. When no measurement exists the baseline is labelled `unknown`, the first measurement (source, segment, window) is named, and the target stays a direction-aware formula against it, using the same selected factor — `target = measured baseline × factor` when higher is better, `target = measured baseline ÷ factor` when lower is better (a 100× factor on a duration gives p75 at or below baseline ÷ 100) — with its decision rule; no number is invented. Nothing is implemented, captured or written: no source edit, issue, plan or workflow row, and findings stay in the report.

**When** — the goal itself is the question rather than a defect in the code: "improve the product", "make this 10×", a new product direction, or a plan that feels incremental. `/amazing-audit` finds what is worth doing inside the existing code; this entry reimagines what the product should be before any of that work is planned.

**Args** — `product|goal` is the subject and `constraints` are fixed as hard constraints; with no argument the current repository's product is the subject. `delusional` is the default lead recommendation, not an opt-in flag.

**Method** — first-principles reframing → evidence pass → hard-constraint/assumption split → problem-existence challenge → delusional / ambitious / conservative approaches → metric and falsifying experiment (optional rewritten wish prompt only when requested). The method and its anti-gaming rules live in `mstar-wish`.

**Next step** — this entry stops after the report (and optional Wish Prompt when requested). To turn it into work, hand off cross-session to `orche` (`handoff` stage: save the lead design and launch/patrol an independent `pm` or `mgr` session), or directly in this session to `pm` (single plan/hotfix) or `pm-iteration` (multi-plan iteration).

**Defined in** — [`commands/amazing-wish.md`](../commands/amazing-wish.md); procedure → `mstar-wish` (`SKILL.md`; optional reusable prompt and report contract in `references/wish-prompt.md`, omitted by default).

## /codebase-comment-cleanup

```text
/codebase-comment-cleanup [path|subsystem] [dry-run]
```

**Purpose** — triage every code comment into four outcomes: a tautology or a stale comment is deleted; an Excuse is a confirmed defect, so it is captured per `mstar-collaboration` § Issue capture whether or not the fix lands here; the code is then corrected in this change when the correction fits, otherwise the fix stays with the captured issue; the excusing comment is deleted after that, and a failed capture keeps it; a decision record moves into `{ADR_DIR}` and leaves at most one contract pointer, and anything else must take a declared shape or go. The pass closes on the measured `unclassified-comment net change`, never an estimate.

**When** — the comment corpus itself is the problem: a stale or noisy codebase, or a cleanup pass before the ratchet hardens. `/amazing-audit` surveys the code rather than its comments, and `/amazing-test-audit` audits the test surface.

**Args** — a `path|subsystem` token narrows the pass; `dry-run` is a read-only exit that reports the triage and, optionally, the measured baseline, and claims no net-change figure; no token means the whole codebase. Otherwise the pass is a direct writable unit: it publishes its AC list before the first edit and an `AC | Evidence | Result` table at the end, and writes no plan file, workflow row or Done.

**Gate** — no repo-wide comment ban ships: the per-PR `--diff-base` ratchet is the ban's equivalent. It reads only the comments a diff touches, so an untouched *unclassified* comment never trips it, and CI asserts no whole-corpus count — a lower bound cannot distinguish a detector regression from a genuine cleanup, so the detector itself is pinned by `packages/cli/test/lint-cli.test.ts`.

**Defined in** — [`commands/codebase-comment-cleanup.md`](../commands/codebase-comment-cleanup.md); direct card → `mstar-coding-behavior/references/command-entries/codebase-comment-cleanup.md`; triggered direct page → `references/direct/comment-cleanup.md` (`classify`); lead-only detail, never the startup path → `mstar-coding-behavior` (`references/comments.md`); Decision Record promotion → `mstar-doc-corpus` → `references/adr.md`.

## /codebase-arch-governance

```text
/codebase-arch-governance [path|subsystem] [dry-run] [rounds N]
```

**Purpose** — converge the codebase toward the shape its current requirements would have produced, one closed batch at a time, after a recon that reads the codebase — or the scope the invocation names — into six inventories — architecture map, dependency graph, state ownership, duplicate implementations, technology options, spec deviations — because every candidate comes from that recon rather than from memory. A batch takes the move with the lowest total complexity, migrates every caller, deletes the replaced path, proves behaviour preserved against a baseline, and lands the settled rule on the strongest available constraint. An abstraction added without migrating its callers is not a complete move and is never counted as progress.

**When** — the shape itself is the problem: one semantic implemented several ways, a concept scattered across callers, forwarding layers, or a convention held only by prose. `/amazing-audit` reports the same surfaces read-only; this entry executes the batches itself under the direct writable contract — AC list before the first edit, `AC | Evidence | Result` at the end, no plan file or workflow row. `/codebase-comment-cleanup` is the same idea for comments alone.

**Args** — a `path|subsystem` token narrows the round and the recon to that scope; `dry-run` is a read-only exit that performs the recon and returns its six inventories plus the ranked candidates and their already-observed baseline in the response — no audit run directory, report or evidence file, scout dispatch, issue capture, ADR write or edit — and claims no net-complexity figure; `rounds N` bounds consecutive batches inside one invocation — a positive integer, one by default, refused before the first batch when it is not; under an iteration each batch is one of its business plans, so the iteration's own plan budget can end the work earlier.

**Stop conditions** — a recon that cannot be completed selects no batch, names the missing evidence and the read that would close it, and reports that in the response with nothing written when `dry-run` was given; the budget (`rounds N`, one batch by default) is spent; no candidate survives the rejected-move list with a proven net reduction; or the next move needs a product or architecture decision or a destructive migration (captured as an issue, then the round ends, and a later run needs that decision plus the captured issue). A candidate with no behaviour baseline is skipped with its missing evidence named and stays in the pool; the round then ends under one of those conditions.

**Defined in** — [`commands/codebase-arch-governance.md`](../commands/codebase-arch-governance.md); direct card → `mstar-coding-behavior/references/command-entries/codebase-arch-governance.md`; triggered direct page → `references/direct/architecture-governance.md` (`batch`); lead-only detail, never the startup path → `mstar-coding-behavior`; structural decisions → `mstar-doc-corpus` → `references/adr.md`.

## /codebase-test-rebalance

```text
/codebase-test-rebalance [path|subsystem|--domain <name>] [dry-run] [rounds N] [--from-audit <report>]
```

**Purpose** — rebalance tests in closed batches across seven dispositions (`Delete`, `Promote -> Contract Integration`, `Promote -> Hermetic E2E`, `Consolidate -> Invariant Unit`, `Promote -> Static Check`, `Deduplicate -> Single Owner` requiring Cross-Layer Ability-to-Fail proof, and `Compress -> Table-Driven / Journey`) under the Single-Owner Layer Contract: `engine` (domain transitions, storage/SQLite invariants, pure parsers/lints, concurrency/idempotency), `commands` (verb schema admission, routing/family wiring, refusal envelope shaping), `cli` (argv parsing, stdout/stderr formatting, exit codes, built-CLI `hermetic-e2e` journeys), and `hosts` (thin host adapter / hook integration). Baseline-failing tests stay frozen as suspected product bugs. Every writable round reports a Contract Keeper map, split Test/Production LOC net delta, and the Hard Guardrail 6 (**Anti-Relocation-Only Gate**) verdict: `< 15%` net Test LOC reduction where `>= 80%` of file changes are pure `git mv`, or creating any same-package twin file (`*-family.test.*`, etc.), fails as `Layout-Only (Rebalance Incomplete)`.

**Args** — `path|subsystem` narrows scope; `--domain <name>` scans both `test/` and `src/` vertically across `engine`, `commands`, `cli`, and `hosts`; `dry-run` performs read-only recon and prints the disposition plan with no writes; `rounds N` bounds consecutive closed batches (positive integer, default `1`); `--from-audit <report>` consumes a prior `/amazing-test-audit` report.

**Defined in** — [`commands/codebase-test-rebalance.md`](../commands/codebase-test-rebalance.md); direct card → `mstar-coding-behavior/references/command-entries/codebase-test-rebalance.md`; triggered direct page → `references/direct/test-rebalance.md` (`rebalance`).

## /codebase-skills-improve

```text
/codebase-skills-improve [path|subsystem] [dry-run]
```

**Purpose** — audit and compress agent-facing text by climbing each requirement to its strongest carrier: an executable constraint, a validated canonical link, or concise judgment prose. The round inventories every claim with its citation, classifies the carrier it has today, and removes prose only after a stronger carrier or obligation-free no-op behavior is proven. The ladder, the link bar, the deletion proofs, the safety stops and the efficacy protocol are owned by **`mstar-skill-authoring` → `references/agent-text-ablation.md`**; the entry publishes its AC list and reuses that method rather than restating it.

**When** — the prompt corpus itself is the problem: a skill body at its ceiling, a reference that restates a check the repo already runs, or a rule whose only copy is prose. `/amazing-audit prompt` reports target-model fit and dated patterns without editing, `/codebase-comment-cleanup` is the same idea for code comments, and `/codebase-arch-governance` is the same idea for code shape.

**Args** — a `path|subsystem` token narrows the pass; `dry-run` is a read-only exit that publishes the claim inventory and the gaps it found, and claims no byte saving; no token means the working repository's agent-facing text. Otherwise the pass is a direct writable unit: AC list before the first edit, `AC | Evidence | Result` table at the end, no plan file, workflow row or Done.

**Defined in** — [`commands/codebase-skills-improve.md`](../commands/codebase-skills-improve.md); direct card → `mstar-skill-authoring/references/command-entries/codebase-skills-improve.md`; triggered direct page → `references/direct/agent-text-ablation.md` (`method`); lead-only detail, never the startup path → `mstar-skill-authoring`; HEAD-resolvability of surviving prose → `mstar-prose`.

## /amazing-test-audit

```text
/amazing-test-audit [scope|subsystem] [quick|deep] [campaign]
```

**Purpose** — a read-only audit of the existing test surface: sweep for junk patterns (assertion-free probes, source restatements, mock-tested mocks, test-only production seams), grade every candidate against the value/retention bar, and report prioritized findings to delete, repair, consolidate, or relocate tests. No test edits, no source edits, no workflow or plan write, no commits: the audit is advisory and its output is a review report under `{REVIEW_DIR}`. A baseline test failure is reported as a suspected product bug, never silently deleted.

**When** — when the suite itself is the question: pruning or repairing test debt before an iteration, after a test-heavy change, or as a standalone backlog pass. `/amazing-audit` surveys the whole codebase rather than the test surface, and `/amazing-pr-review` reviews an existing change rather than the suite.

**Args** — a `scope|subsystem` token narrows the sweep to that area; `quick` / `deep` set the effort level (the audit effort table shared with `/amazing-audit`) and default to a whole-repo sweep; the `campaign` token switches to a whole-subsystem campaign that marks every test declaration in an `R` / `F` / `C` / `D` ledger before the report findings are written. `quick` and `campaign` are mutually exclusive — campaign breadth is always the whole subsystem, so the combination hard-stops and asks the user to drop one token.

**Hosts** — the direct entry is single-seat and dispatches no `scout` / `explore` or other seat; parallel audit lanes belong to an `mgr` / `pm` dispatch.

**Defined in** — [`commands/amazing-test-audit.md`](../commands/amazing-test-audit.md); direct card → `mstar-audit/references/command-entries/amazing-test-audit.md`; triggered direct pages → `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/test-audit.md` (`method`); lead-only detail, never the startup path → the `mstar-audit` skill body and lane fan-out routing → `mstar-audit/references/test-audit.md` §6 + `mstar-roles/references/code-reviewer.md` (Mode B).

## /amazing-pr-review

```text
/amazing-pr-review [pr|branch|scope] [quick]
```

**Purpose** — a read-only, evidence-first single-seat review of a PR / branch / diff. It returns findings, single-seat verdict evidence and an archived report; it never approves, requests changes, merges, edits source or posts a GitHub Review. State `single-seat direct review - not the tier's independent synthesis`; a request needing independent seats, synthesis or posting stops and names the owning lead route — an `mgr` multi-seat review session for non-delivery PR audit, or `pm` / `pm-iteration` for a delivery PR review. Posting requires explicit Owner authorization for that PR; without it the lead round is a local-report round.

**When** — assessing a change you did not author. Do not use it to self-check your own work.

**Tiers** — `quick` is the direct single-seat path. `default` and `deep` require the lead pipeline; this direct entry stops and names the owning lead route (`mgr` for non-delivery multi-seat PR audit, or `pm` / `pm-iteration` for delivery) rather than claiming a tier verdict. Two tier tokens together hard-stop and ask the user. Lead-only tier contracts and wall-clock budgets live in `mstar-audit` → `references/pr-review.md`.

**Hosts** — the direct entry owns no seat dispatch. The lead-only multi-seat pipeline belongs to an `mgr` review session or a delivery `pm` / `pm-iteration` session; that pipeline is not the direct startup path.

**Batch** — one direct session reviews one PR; remaining PRs from a multi-PR input are reported in the response and the report, and each needs its own invocation. The direct session performs no synthesis or GitHub post and dispatches no seats; independent review and Owner-authorized posting belong to the lead pipeline.

**Defined in** — [`commands/amazing-pr-review.md`](../commands/amazing-pr-review.md); direct card → `mstar-audit/references/command-entries/amazing-pr-review.md`; triggered direct pages → `references/direct/finding-format.md` (`report`), `references/direct/pr-review.md` (`method`); lead-only detail, never the startup path → `mstar-audit/references/pr-review.md` (tier resolution, pipeline, worktree isolation, same-target re-review, posting, and the report archive under `{REVIEW_DIR}/<date>-pr<N>/`); shared security review rules → [security-engineering.md](../skills/mstar-coding-behavior/references/security-engineering.md) (`mstar-coding-behavior`).

## /amazing-e2e-check

```text
/amazing-e2e-check [environment/device] [scenarios]
```

**Purpose** — run explicitly requested E2E, browser, device or installed-deployment scenarios as an independent verification workflow. The owning skill covers registration, evidence, scope boundaries and closure.

**When** — explicit user request only, never a routine development/iteration acceptance gate.

**Execution** — the session is the `ops-engineer` view and runs the scenarios itself under the request's explicit authorization; routine development acceptance does not authorize E2E or insert it into an iteration. The deliverable is the evidence report naming each command, environment and result.

**Defined in** — [`commands/amazing-e2e-check.md`](../commands/amazing-e2e-check.md); direct card → `mstar-e2e/references/command-entries/amazing-e2e-check.md`; triggered direct pages → `references/direct/verification.md` (`method`), `references/report-template.md` (`report`); lead-only detail, never the startup path → the `mstar-e2e` skill body.

## /amazing-help

```text
/amazing-help [question|topic|symptom]
```

**Purpose** — a read-only, state-aware manual and router for Morning Star. It inspects live workspace state only when it changes the answer (using read-only CLI checks when available), reads the owning skill or `--help` / `schema --command <id>` output before quoting flags, disambiguates close-call entries, and returns exact pointers with at most one copy-ready prompt. It never writes tracked files, opens plans, or runs the underlying task.

**When** — when an operator asks how Morning Star works, which entry or skill fits a task, how to troubleshoot a refusal/error/stalled run, or which CLI/MCP command answers a need. If the request asks to build, fix, audit, or review directly, route straight to the owning entry instead.

**Args** — `question|topic|symptom` names the question, skill/entry topic, or runtime symptom to diagnose; with no argument it summarizes the entry and skill map.

**Defined in** — [`commands/amazing-help.md`](../commands/amazing-help.md); direct card → `mstar-man/references/command-entries/amazing-help.md`; troubleshooting reference → `mstar-man/references/troubleshooting.md`; procedure → the `mstar-man` skill body.

## /amazing-impact-check

```text
/amazing-impact-check [pr|branch|scope]
```

**Purpose** — a read-only, non-grep change-impact analysis that isolates "the one fact it is safe because of" and drives it down the 5-rung Safety Evidence Ladder (asserted → cited `file:line` → branch walk → executed script/test → reproduced in running app). It inspects pinned dependency source, async/teardown ordering, wire/DB formats, and downstream consumers up to three hops, separating confirmed risks from cleared items. No source edits, plan rows, or PR publication.

**When** — when assessing what a diff or small change could break outside itself, or populating the `Blast radius` line under `## Merge danger` in a PR description. Use `/amazing-audit` for broad codebase findings, `/amazing-pr-review` for full pre-merge review, and `why` for design rationale.

**Args** — `pr|branch|scope` names the PR, branch, diff, or subsystem to trace; with no argument it inspects the current diff or HEAD change.

**Defined in** — [`commands/amazing-impact-check.md`](../commands/amazing-impact-check.md); direct card → `mstar-blast-radius/references/command-entries/amazing-impact-check.md`; procedure → the `mstar-blast-radius` skill body.

## /amazing-perf-check

```text
/amazing-perf-check [vet|forensics] [target|artifact]
```

**Purpose** — a read-only performance vetting and forensics pass. In `vet` mode it checks benchmark claims, library/config comparisons, and hillclimb harnesses against the anti-gaming checklist; in `forensics` mode it inspects captured CPU/heap/trace/spindump artifacts or live runtime bottlenecks and applies the 7 Performance Mantras. Every number closes with one strict verdict (`faster` | `slower` | `no measurable difference` | `inconclusive`) carrying unit, run count, median plus range, and profiled limiter. No source edits, issues, plan/workflow rows, or commits.

**When** — when vetting a speedup/regression claim or PR performance table, diagnosing captured trace/profile artifacts, or preparing a metric-driven hillclimb baseline. Pair with `mstar-verification` when a deliverable also owes functional or visual evidence.

**Args** — optional mode token (`vet` or `forensics`) plus the target claim, benchmark, code path, or captured artifact path to inspect.

**Defined in** — [`commands/amazing-perf-check.md`](../commands/amazing-perf-check.md); direct card → `mstar-perf/references/command-entries/amazing-perf-check.md`; triggered direct pages → `mstar-perf/references/direct/perf-forensics.md`, `mstar-perf/references/benchmark-checklist.md`; full reference → `mstar-perf/references/hillclimb-and-forensics.md` and the `mstar-perf` skill body.

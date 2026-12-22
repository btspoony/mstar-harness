# Architecture: system overview

## Scope

This page describes the monorepo's current package layout and the fixed layer chain a harness operation travels. It states which component owns which responsibility and where authority sits; the rationale behind those choices lives in `docs/adr/`, the execution store is detailed in [store-authority.md](store-authority.md), and the repository's collaboration authority in [collaboration-authority.md](collaboration-authority.md).

## Current state

### Repository layout

The monorepo root carries the shared TypeScript packages, the host plugins built on them, and the agent-facing content:

- `packages/engine/` — `@mstar-harness/engine`, the deterministic workflow-enforcement library: `.mstarc` and path resolution, the SQLite store and its migrations, execution authority, issues (including the `issue-sync/` subtree), milestones, projection, and the workflow gates. Host state and gate path glue live here too.
- `packages/commands/` — `@mstar-harness/commands`, the canonical command contracts (definitions, payload schemas, effects, envelopes) shared by every surface.
- `packages/cli/` — `@mstar-harness/cli`, publishing the `mstar` / `mstar-harness` binaries: installer bootstrap (`global-cli.ts`), the command adapter that projects command contracts onto the engine (`command-adapter.ts`), and the stdio MCP server (`mcp/server.ts`, `mcp/stdio.ts`).
- Host plugins — `packages/dsh/` (`@mstar-harness/dsh`, including the read-only fan-out workflow `mstar-qc-dual` and authorized `mgr` child dispatch), `packages/omp/` (`@mstar-harness/omp`, recognizing confirmed `{NOTES_DIR}` Anchor Bundles), `packages/opencode-v2/` (`@mstar-harness/opencode-v2`), `packages/ui/` (`@mstar-harness/ui`, three collaboration-only tabs: `Overview`, `Issues`, `Milestones`).
- `skills/` — runtime skills (`mstar-*` topics plus the 9 bundled auxiliary skills listed in `mstar-harness-core/references/entry-inventory.md`, and the Layer 0 identity entries `orche` / `mgr` / `pm` / `pm-iteration` / `drt`), with role behavior in `skills/mstar-roles/references/`.
- `agents/` and `codex/agents/` — per-host agent shells (`.md` role shells; Codex `.toml` definitions).
- `commands/` — the eleven direct user-facing slash commands (`amazing-audit`, `amazing-wish`, `amazing-pr-review`, `amazing-test-audit`, `amazing-e2e-check`, `amazing-help`, `amazing-impact-check`, `amazing-perf-check`, `codebase-comment-cleanup`, `codebase-arch-governance`, `codebase-skills-improve`), indexed by `docs/commands.md`. Lead work has no slash command: `pm` covers one request/hotfix and `pm-iteration` covers an iteration.
- `hooks/` — runtime process hooks bundled for ZCode and Qoder CLI sessions: `hooks.json`, and the four bundles built via `scripts/build-zcode-hooks.ts` with shared zero-engine helpers in `hooks/src/_shared.ts` — `git-guard.mjs` (from `hooks/src/git-guard.ts`, evaluating each invocation's `-C` directory independently and blocking `git checkout .` / `git checkout HEAD .`), `session-context.mjs` (from `hooks/src/session-context.ts`, reporting storeless `{HARNESS_DIR}` directories cleanly as standalone workspaces), `mstar-write-gate.mjs` (from `hooks/src/mstar-write-gate.ts`), and `mstar-verify-stop.mjs` (from `hooks/src/mstar-verify-stop.ts`).
- `scripts/check.sh`, `.github/CODEOWNERS`, and `REVIEW.md` — the shared verification command invoked locally, in CI, and by the autonomous `Stop` hook; ownership protection for CI, hooks, scripts, review rules, dependencies, and skill budgets; and the concise code-review guide.
- `docs/` — human documentation: `commands.md`, `runtime-reference.md`, and the tracked corpora `docs/adr/`, `docs/knowledge/`, `docs/specs/`.

### Layers and data flow

A harness operation travels through fixed layers, each with one responsibility:

1. **Host surface.** A host (CLI, MCP client, or plugin hook) receives a user or agent action. `orche` is the top-level cross-session identity (Mode `orchestration`); `pm` / `pm-iteration` own delivery orchestration; `mgr` owns persistent multi-`drt` non-delivery orchestration; the `drt` skill entry completes one bounded unit; every slash command completes one bounded direct unit — direct work ends at a report, an AC evidence report or a verification report and never becomes a coordinator. CLI verbs (`mstar plan run`, `mstar plan status`, `mstar issue add`, …) and MCP tools carry the same `@mstar-harness/commands` contracts — CLI and MCP are two projections of one contract set (`docs/commands.md`, `packages/cli/src/mcp/`). A non-interactive host session (`omp -p`, `opencode run`, `codex exec`) is the same surface without a user turn: it loads whatever the installed plugin tree or agent install supplies, and there is no separate headless entry path. A session asserts that surface with `mstar doctor --target <host>`, `mstar host skill-root --host <host> --skill <name>`, and `mstar roles direct --role <id> --host <host>`; these prove the installed bytes and the resolvers, not the host's print-mode runtime (per-host detail → `skills/mstar-host/references/hosts/<host>.md`).
2. **Command contracts.** `packages/commands` defines the verb families, payload field schemas, and effect envelopes; `packages/cli/src/command-adapter.ts` maps a contract invocation onto engine domain calls. Contracts are the only shape hosts and clients program against.
3. **Engine.** `packages/engine` implements the programmatic rules: path resolution and `.mstarc` reading, the SQLite store and migrations, execution authority, document discovery and Git input pins, issues, milestones, projections, and the workflow gates (dispatch, SDD, iteration, lint, status, worktree, PR review, QC review).
4. **State authority.** Four lanes own state: Git-tracked documents and their derivable metadata (discovered directly from the configured roots); collaboration facts (issues, findings, repository milestones and the optional singleton Linear binding) in one user-level SQLite database per canonical repository under `local`/`mirror`, or the singleton bound provider project under `remote` with that database as observation cache and outbox; the short-term `{HARNESS_DIR}/planboard.md` pointer queue; and active execution state (workflows, plans, iterations, sessions, leases, receipts, host state) in `{HARNESS_DIR}/store.db` on the control checkout, disposable once its durable results are promoted (see [store-authority.md](store-authority.md) and [collaboration-authority.md](collaboration-authority.md)). Feature worktrees never hold any authority. Ordinary execution verbs open only the execution store; the collaboration lane is opened by collaboration verbs, by read-only project lookups and by the cross-domain composites that write issues, and a read that needs both composes a collaboration snapshot and an execution snapshot in memory rather than joining across files.
5. **Host gates.** Before any host-mediated write lands, the authority route classifies the target against the execution store, the user-level collaboration database, and retired coordination documents (`host-gate-paths.ts`, imported by every host gate). Enforcing plugin hosts (`dsh`, `omp`, and `opencode-v2`) hard-refuse direct store writes through native tool hooks. Process-hook CLI hosts (`zcode` CLI and `qoder`) run `hooks/git-guard.mjs` (default-branch commit, bare force push, irreversible destructive Git, PR merge, and direct publish guards), `hooks/mstar-write-gate.mjs` (coordination-write, authority-invariant, and opt-in tamper-lock with manifest self-protection), and `hooks/mstar-verify-stop.mjs` (opt-in autonomous `Stop` hook running `scripts/check.sh` with a 3-try circuit breaker). Across every host, especially cloud and hook-less environments, CI (`scripts/check.sh` and GitHub Actions) plus `.github/CODEOWNERS` enforced by protected-branch review form the universal backstop (decision and tradeoffs → [`docs/adr/implemented/architecture/2026-12-19-setup-era-deterministic-hook-backstops.md`](../../adr/implemented/architecture/2026-12-19-setup-era-deterministic-hook-backstops.md)).
6. **Agent content.** Skills, role references, and agent shells encode the judgment half — review verdicts, dispatch discipline, prose rules. They consume the engine through the documented engine-check commands but remain self-sufficient when the engine is absent.

### Process boundaries

- **Three-domain write model** (`CONCEPTS.md`): process SSOT lives on the control worktree's filesystem, its `store.db`, and the user-level repository collaboration database; tracked results (knowledge, specs, ADR, contract homes) follow Git branches; product source changes happen only in feature worktrees. A linked worktree never bootstraps a second process SSOT.
- **Engine vs skills.** The engine implements the machine-checkable subset (schemas, state machines, path conventions, gates); skills remain the semantic authority for both halves and cite the engine through engine-check callouts rather than depending on it at load time.
- **Authority per fact.** Document identity, path, kind and content hash derive from Git; issue, milestone and repository-binding facts live in collaboration; active execution facts live in the store. README tables are prose, never registries.

## Invariants

- **One contract set, two projections.** CLI verbs and MCP tools never diverge: both project `@mstar-harness/commands`, and a new operation lands in the contract package before any surface exposes it.
- **Four authority lanes, one owner each.** Git owns documents; collaboration (or the bound provider under `remote`) owns issues, repository milestones and the optional singleton Linear binding; `{HARNESS_DIR}/planboard.md` is a short-term pointer queue that carries ordering evidence and no status authority; execution state is a disposable working set that exists only in the control checkout's store and is discarded after its durable results are promoted. No second writer, file mirror, cross-domain join, or worktree-local store is authoritative; caches and projections are derived.
- **Hosts never write a protected SQLite authority directly.** The execution store and the collaboration database are gated: every host-mediated write passes the shared gate path glue, which classifies the target before any document judgment. Git-tracked documents and source remain ordinary edit targets.
- **Engine and skills stay separable.** The engine owns what a program can check; skills own what requires judgment, and neither becomes a hard load-time dependency of the other.
- **Lookup facts have one owner.** Document identity derives from the Git path, work items from collaboration, planboard ordering pointers from `{HARNESS_DIR}/planboard.md`, and active execution state from the store; prose tables are navigation.

## Where it lives

| Concern | Location |
| --- | --- |
| Tracked documents | Git-tracked files discovered by `listDocuments` / `getDocument`; prepared inputs frozen as a `GitInputPin` in `execution_inputs.input_pin_json` (see [document-corpus.md](document-corpus.md)) |
| Execution state | `execution_*` and `store_meta` tables in the ACTIVE `store.db` (see [store-authority.md](store-authority.md)) |
| Planboard queue | `{HARNESS_DIR}/planboard.md` — issue pointers, ordering reasons and `review_after`; no status authority |
| Issue, repository-identity, and milestone authority | Under `local`/`mirror`: the corresponding table domains in the repository's user-level collaboration database. Under `remote`: the bound provider project is the authority and that database holds only the observation cache and outbox (see [collaboration-authority.md](collaboration-authority.md)) |
| Projection state | `projection_*` and dsh tables in the ACTIVE `store.db` |
| Path and layout resolution | `packages/engine/src/kernel/path.ts`, configured by `.mstarc` |
| Command contracts and their projections | `packages/commands`, `packages/cli/src/command-adapter.ts`, `packages/cli/src/mcp/` |
| Host write gates | `packages/engine/src/domains/workflow/host-gate-paths.ts` plus each host's gate module |
| Behavioral contracts | `docs/adr/` for decisions, `docs/specs/` for current state, `docs/knowledge/` for methodology |

This repository's `.mstarc` pins `specs_dir=docs/specs`, `adr_dir=docs/adr`, and `knowledge_dir=docs/knowledge`, so those directories are used as declared and the candidate chains are skipped. The harness root itself is fixed at `<main worktree>/.mstar` and is not declared in `.mstarc`. The same file declares the collaboration mode in a `[collaboration]` section (`mode=local`), which selects the repository's local user-level authority; resolution and the operator commands are in [collaboration-authority.md](collaboration-authority.md).

## Change obligations

- **New package, host plugin, skill family, or slash command** → update the repository layout in the same PR and, for a new command, `docs/commands.md`.
- **New layer, projection, or gate in the request path** → add it to the data-flow list at its actual position and state its responsibility.
- **New authority location or resolver** → update the authority table and the `.mstarc` pin statement here; a collaboration change also updates [collaboration-authority.md](collaboration-authority.md), and a resolver precedence change updates [document-corpus.md](document-corpus.md).
- **Rationale for a structural decision** → an ADR under `docs/adr/`, linked from here; this page states only the resulting structure.

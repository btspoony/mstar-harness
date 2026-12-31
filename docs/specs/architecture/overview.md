# Architecture: system overview

## Scope

This page describes the monorepo's current package layout and the fixed layer chain a harness operation travels. It states which component owns which responsibility and where authority sits; the rationale behind those choices lives in `docs/adr/`, file-native run state is detailed in [store-authority.md](store-authority.md), and the repository's collaboration authority in [collaboration-authority.md](collaboration-authority.md).

## Current state

### Repository layout

The monorepo root carries the shared TypeScript packages, the host plugins built on them, and the agent-facing content:

- `packages/engine/` — `@mstar-harness/engine`, the deterministic enforcement library. Public subpaths: `./kernel` (`.mstarc` and path resolution, documents, contracts, host definitions, collaboration identity/store/schema, SQLite runtime, refusal-recovery and gate registries, error taxonomy), `./run` (file-native run ledgers, locks, landing proof, verification manifests and journeys, dispatch gates, host write gate, planboard, compass, drift miner, cleanup), `./collaboration` (provider binding, remote observation reads, findings, planboard), `./issue` (issue lifecycle, milestones, `issue-sync`), `./review-qc` (PR review scoring and `mstar-inspector` contract), `./lint`, `./view`, `./artifact` (offline portable artifact bundles, `mstar-artifact/1`), `./skill-draft`, and `./application` (collaboration reads and views, issue use cases, scaffold).
- `packages/commands/` — `@mstar-harness/commands`, the canonical command contracts (definitions, payload schemas, effects, envelopes, tool profiles, gate registry, refusal recovery) shared by every surface.
- `packages/cli/` — `@mstar-harness/cli`, publishing the `mstar` / `mstar-harness` binaries: installer bootstrap (`global-cli.ts`), the command adapter (`command-adapter.ts`), the stdio MCP server (`mcp/server.ts`, `mcp/stdio.ts`), and the repo-local readiness and Git hooks setup (`setup/`, `git-hooks/`) with skill tiers (`setup/skill-tiers.ts`).
- Host plugins — `packages/dsh/` (`@mstar-harness/dsh`, in-process gates, file-native host state under `{HARNESS_DIR}/evidence/dsh-state.json`, agent-flow ledger under `{RUNS_DIR}/<run-id>/agent-flow.jsonl`, the read-only fan-out workflows, and the right-sidebar iframe shell that mounts `mstar view serve --embed=sidebar`), `packages/omp/` (`@mstar-harness/omp`, the pre-hook gates plus `goal-verification`, `mcp-identity`, and `skill-tier` extensions), `packages/opencode-v2/` (`@mstar-harness/opencode-v2`, write/edit and subagent gates). Default host packages expose 0 MCP tools; MCP is an explicit `--with-mcp` opt-in.
- `design-system/` — the design system source (`tokens.css`, `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts`); `mstar view` builds its CSS from `design-system/tokens.css`.
- `skills/` — runtime skills (`mstar-*` topics, the 9 bundled companion skills, and the Layer 0 identity entries `orche` / `mgr` / `pm` / `pm-iteration` / `drt`), with role behavior in `skills/mstar-roles/references/`. Skill exposure defaults to `full` (all bundled skills, including the orchestration entries `orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core` and the remaining `mstar-*` topic skills). The `core` tier is explicit opt-in (`--level core`, omp's `skillTier` plugin setting, or `MSTAR_SKILL_LEVEL=core` for opencode-v2) and exposes the six method-core skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, `drt` — `CORE_ENTRY_SKILLS` in `packages/engine/src/kernel/host.ts`) plus `COMPANION_SKILLS`; hidden skills stay package-readable by path.
- `agents/`, `agy/agents/` and `codex/agents/` — per-host agent shells (`.md` role shells; Codex `.toml` definitions).
- `commands/` — the twelve direct user-facing slash commands (`amazing-audit`, `amazing-wish`, `amazing-pr-review`, `amazing-test-audit`, `amazing-e2e-check`, `amazing-help`, `amazing-impact-check`, `amazing-perf-check`, `codebase-comment-cleanup`, `codebase-arch-governance`, `codebase-test-rebalance`, `codebase-skills-improve`), indexed by `docs/commands.md`. Lead work has no slash command: `pm` covers one request/hotfix and `pm-iteration` covers an iteration.
- `hooks/` — runtime process hooks bundled for ZCode and Qoder CLI sessions: `hooks.json`, and the four bundles built via `scripts/build-zcode-hooks.ts` with shared zero-engine helpers in `hooks/src/_shared.ts` — `git-guard.mjs`, `session-context.mjs` (summarizes active file-native run ledgers), `mstar-write-gate.mjs` (authority and tamper-lock gate over `evaluateHostWriteGate`), and `mstar-verify-stop.mjs`.
- `scripts/check.sh`, `.github/CODEOWNERS`, and `REVIEW.md` — the shared verification command invoked locally, in CI, and by the autonomous `Stop` hook; ownership protection for CI, hooks, scripts, review rules, dependencies, and skill budgets; and the concise code-review guide.
- `docs/` — human documentation: `commands.md`, `runtime-reference.md`, `migration-*.md`, and the tracked corpora `docs/adr/`, `docs/knowledge/`, `docs/specs/`, `docs/decisions/` (`{DECISIONS_DIR}`).

### Layers and data flow

A harness operation travels through fixed layers, each with one responsibility:

1. **Host surface.** A host (CLI, MCP client, or plugin hook) receives a user or agent action. `orche` is the top-level cross-session identity (Mode `orchestration`); `pm` / `pm-iteration` own delivery orchestration; `mgr` owns persistent multi-`drt` non-delivery orchestration; the `drt` skill entry completes one bounded unit; every slash command completes one bounded direct unit. CLI verbs (`mstar run init`, `mstar planboard show`, `mstar issue add`, …) and MCP tools carry the same `@mstar-harness/commands` contracts — CLI and MCP are two projections of one contract set. Default installs expose 0 MCP tools; an explicit `--with-mcp` opt-in writes the host launch config.
2. **Command contracts.** `packages/commands` defines the verb families, payload field schemas, effects, tool profiles, risk tiers, and envelopes; `packages/cli/src/command-adapter.ts` maps a contract invocation onto engine domain calls. Contracts are the only shape hosts and clients program against.
3. **Engine.** `packages/engine` implements the programmatic rules: path resolution and `.mstarc` reading, file-native run ledgers and landing proof, document discovery, verification manifests, issues, milestones, provider binding, collaboration views, review scoring, lint, artifact bundles, and host write-gate classification.
4. **State authority.** Four lanes own state: Git-tracked documents and their derivable metadata (discovered directly from the configured roots); collaboration facts (issues, findings, repository milestones and the optional singleton GitHub or Linear provider binding) in one user-level SQLite database per canonical repository under `local`/`mirror`, or the bound GitHub repository or Linear project scope under `remote`; the short-term `{HARNESS_DIR}/planboard.md` pointer queue; and file-native run ledgers under `{RUNS_DIR}/<run-id>/` plus verification evidence under `{HARNESS_DIR}/evidence/`.
5. **Host gates.** Before any host-mediated write lands, `evaluateHostWriteGate` classifies the target against runtime-owned databases (`collaboration.db` and its sidecars, a harness-root `store.db`) and retired coordination documents (`status.json`, run `snapshot.json`), on the target's landed real path. Enforcing plugin hosts (`dsh`, `omp`, `opencode-v2`) refuse direct database writes through native tool hooks; process-hook CLI hosts (`zcode` CLI and `qoder`) run `hooks/git-guard.mjs`, `hooks/mstar-write-gate.mjs`, and `hooks/mstar-verify-stop.mjs`.
6. **Agent content.** Skills, role references, and agent shells encode the judgment half — review verdicts, dispatch discipline, prose rules. They consume the engine through the documented engine-check commands but remain self-sufficient when the engine is absent.

### Process boundaries

- **Three-domain write model** (`CONCEPTS.md`): process SSOT lives on the control worktree's filesystem (`{RUNS_DIR}`, `{HARNESS_DIR}/planboard.md`, dated notes, evidence, reviews) plus the user-level repository collaboration database; tracked results (knowledge, specs, ADR, decisions, contract homes) follow Git branches; product source changes happen only in feature worktrees. A linked worktree never bootstraps a second process SSOT.
- **Engine vs skills.** The engine implements the machine-checkable subset (schemas, file formats, path conventions, gates); skills remain the semantic authority for both halves and cite the engine through engine-check callouts rather than depending on it at load time.
- **Authority per fact.** Document identity, path, kind and content hash derive from Git; issue, milestone and repository-binding facts live in collaboration; run track claims, landing proof and verification attempts live in `{RUNS_DIR}` and `{HARNESS_DIR}/evidence/`. README tables are prose, never registries.
- **Review Packet Workbench boundary.** `@mstar-harness/engine/view` resolves packets and enriched bundle listings (`view list`: `deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`) from `notes`, `iterations`, and `<harnessDir>/evidence` without opening any database, excluding `owner-decisions.md` from bundle file listings. Read-only `status snapshot` combines that store-free review catalog with active file-native run ledgers. Decision extraction, receipt history (`view decisions`, including `--wait` via filesystem watching), and `view decide` operate on the bundle files only.

## Invariants

- **One contract set, two projections.** CLI verbs and MCP tools never diverge: both project `@mstar-harness/commands`, and a new operation lands in the contract package before any surface exposes it.
- **Four authority lanes, one owner each.** Git owns documents; collaboration (or the bound provider under `remote`) owns issues, repository milestones and the optional singleton GitHub or Linear provider binding; `{HARNESS_DIR}/planboard.md` is a short-term pointer queue that carries ordering evidence and no status authority; file-native run ledgers own the active working set under `{RUNS_DIR}`. No second writer, JSON mirror, cross-domain join, or worktree-local run tree is authoritative; caches and projections are derived.
- **Hosts never write a protected database directly.** Every host-mediated write passes `evaluateHostWriteGate`, which classifies the landed target before any document judgment. Git-tracked documents and source remain ordinary edit targets.
- **Engine and skills stay separable.** The engine owns what a program can check; skills own what requires judgment, and neither becomes a hard load-time dependency of the other.
- **Lookup facts have one owner.** Document identity derives from the Git path, work items from collaboration, planboard ordering pointers from `{HARNESS_DIR}/planboard.md`, and active run state from `{RUNS_DIR}`; prose tables are navigation.
- **Three-root review jail.** Review workbench catalog, document, image, and sandbox routes serve only `notes`, `iterations`, and `evidence` under canonical `realpath` containment. Raw `.json` files and sensitive filenames are never served; HTML prototypes run only on capability-scoped `sandbox allow-scripts` opaque origins; `--read-only` and decision-request guards gate the sole append target, `owner-decisions.md`.

## Where it lives

| Concern | Location |
| --- | --- |
| Tracked documents | Git-tracked files discovered by `listDocuments` / `getDocument` (see [document-corpus.md](document-corpus.md)) |
| Run state and host write gate | `{RUNS_DIR}/<run-id>/{ledger.json,ledger.md,merge.lock}`, `{HARNESS_DIR}/evidence/<run-id>/`; `packages/engine/src/domains/run/` (see [store-authority.md](store-authority.md)) |
| Planboard queue | `{HARNESS_DIR}/planboard.md` — issue pointers, ordering reasons and `review_after`; no status authority |
| Issue, repository-identity, and milestone authority | User-level collaboration database (`local`/`mirror`) or the bound provider scope with a verified read-only observation cache (`remote`); see [collaboration-authority.md](collaboration-authority.md) |
| Command contracts and projections | `packages/commands/src/definitions.ts`, `packages/cli/src/command-adapter.ts`, `packages/cli/src/mcp/` (see [object-first-command-surface.md](object-first-command-surface.md)) |
| Host write gates | `packages/engine/src/domains/run/host-write-gate.ts`, `host-gate-paths.ts`; `packages/dsh/src/gates/status.ts`, `packages/omp/src/hooks/pre/mstar-gates.ts`, `packages/opencode-v2/src/gates/write.ts`, `hooks/src/mstar-write-gate.ts` |
| Review workbench and decisions | `packages/engine/src/domains/view/`, `packages/commands/src/families/view.ts`, `packages/cli/web-view/` |

## Change obligations

- **A new package or public subpath** → add it to the repository layout and to the layer data-flow description here, and record the boundary decision in an ADR when it changes ownership.
- **A new authority lane or a moved home** → update this page, [store-authority.md](store-authority.md), [collaboration-authority.md](collaboration-authority.md), and `CONCEPTS.md` in the same change.
- **A new host gate or a changed gate classification** → update the host-gates layer bullet, [store-authority.md](store-authority.md), and `skills/mstar-host` together.
- **A change to the review workbench roots or sandbox boundary** → update the process-boundaries and invariants here and [document-corpus.md](document-corpus.md) when a root changes.
- **A new skill tier or entry skill** → update the `skills/` layout bullet, `packages/engine/src/kernel/host.ts`, and `docs/migration-7.0.md` when it changes default installs.

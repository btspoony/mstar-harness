# @mstar-harness/omp

Morning Star harness plugin for [omp (Oh My Pi)](https://omp.sh).

Install this package with `omp plugin install` — it bundles the engine **inline** (zero runtime `@mstar-harness/engine` dependency), plus `mstar-*` skills, role agents, the `pm` / `pm-iteration` / `mgr` / `drt` entries, and the omp runtime gates (status-write and task-dispatch enforcement), so multi-role workflows (PM routing, SDD implement, QC dual-review, iteration lifecycle) work the same way as in the other host plugins.

## Install

```bash
omp plugin install @mstar-harness/omp
```

Restart / new session to pick up skills, commands, and agents.

Default installs expose the **core** tier only. For the full `mstar-*` topic skill set, select it explicitly: `mstar init --target omp --level full` (or `mstar setup --level full`) registers the installed package's `skills-full` directory in the project `.omp/settings.json` `skills.customDirectories`; core keeps that directory unregistered. The user-global `~/.omp` settings are never written.

Or use the installer CLI. It installs the published plugin for the selected CLI release, replacing a local link. For a prerelease, specify the exact CLI version and pass `--no-global-cli`:

```bash
npx -y "@mstar-harness/cli@$VERSION" init --target omp --scope global --no-global-cli
```

Maintainers / local checkouts: `omp plugin link /path/to/mstar-harness/packages/omp` — the linked package tree needs a local build first (`bun install && bun run engine:build && bun run --cwd packages/omp build`; the linked tree resolves the engine via the workspace member, whose `dist/` is gitignored). Linking the repo root no longer provides the runtime gates; those are built into this package. The stdio MCP server now launches through the CLI `mcp` subcommand, not an OMP-native bridge.

## What you get

| Path in package | Contents |
|-----------------|----------|
| `hooks/pre/mstar-gates.js` | `tool_call` pre-hook — blocking enforcement gate for harness coordination-document writes and task dispatches. Its authority refusals are **unconditional** in every enforcement mode: a direct write to `{HARNESS_DIR}/store.db` (`-wal`/`-shm` included), a write to a retired coordination document while the execution authority is ACTIVE, and an unreadable authority (below-floor runtime, missing `node:sqlite`, corrupt or busy store — fails closed) |
| `extensions/coordinator.js` | Coordinator identity extension: host-derived `mstar_coordinator` tool (`bind` / `show-recovery` / `recover`) and shell identity injection (`MSTAR_HOST_SESSION_ID`, `MSTAR_LEAF_SEAT`) |
| `extensions/goal-verification.js` | Opt-in Goal + Verification routing hints: a `before_subagent_spawn` `note` for `verifier` spawns reporting configured candidate model-family status (different family or `cross-family unavailable`). Because omp 19.6 retains a spawn `note` when `model` is present, the handler echoes the already-configured `event.patterns` unchanged as `model`; it never selects a different model, returns `block`/`reason`, or overrides native configuration. The native plugin setting `prepareSlow` (default `false`) switches a top-level session to `@slow` while `mstar-prepare` runs and restores the prior model once a plan Goal Contract is owner-confirmed (`goal_contract_confirmation: owner-confirmed` with equal non-empty revisions). No notices, advisories, or automatic continuation turns; pending state is in-memory and a reload keeps the current model until `/model` |
| `extensions/mcp-identity.js` | Injects the host session id into eligible Morning Star MCP calls (see the `mcp.json` row) |
| `mcp.json` | Launch configuration for `npx -y @mstar-harness/cli@<version> mcp --trust-caller-session-id` (uses the same published version as this plugin). The flag is omp's explicit opt-in: the `mcp-identity` extension injects this host's own session id per call, which only an opted-in connection publishes, and it REPLACES any caller-supplied `sessionId` (the host is the only identity authority on that connection). Injection is per selected `action` — an action of a folded family that declares no session selector is left untouched. A host that does NOT inject identity should launch without it. |
| `skills/` | Default **core** tier exposed to omp: the nine core `mstar` entry/high-signal skills (`orche`, `pm`, `pm-iteration`, `mgr`, `drt`, `mstar-prepare`, `mstar-verification`, `mstar-coding-behavior`, `mstar-harness-core`) plus all nine companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`) |
| `skills-full/` | Explicit **full** tier: every remaining `mstar-*` topic skill (shipped in the package and readable by path, not loaded by default) |
| `commands/` | `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-skills-improve` |
| `agents/` | Subagent role shells (`fullstack-dev`, `qc-specialist`, …) — no `orche`/`mgr`/`pm`/`drt` shell; `pm`, `pm-iteration`, `mgr` and `drt` run as entry skills, and the `mode: primary` `orchestrator` seat is OpenCode-only |

The engine and command runtime are bundled inline into the hook and extension bundles at build time. MCP is launched separately through the packaged `mcp.json` config with `npx -y @mstar-harness/cli@<version> mcp`, so the published CLI containing `mcp` and Node.js at the `packages/cli/package.json#engines` floor are required. The host package itself keeps its `@oh-my-pi/pi-coding-agent` imports external and resolves them against the running host, declared as an **optional peer** and developed against the host version pinned in `devDependencies` (the exact peer range and dev pin are in [`package.json`](package.json) — that manifest is the single source, this page stays a pointer).

Requires omp's `@oh-my-pi/pi-coding-agent` (optional peer, `peerDependencies`) and an omp host whose runtime exposes the native `node:sqlite` module the store gate enforces (a Bun-hosted omp is not version-gated; the store's Node version floor applies to Node entrypoints). The peer is optional so the package installs on any host: the hooks, MCP bridge, skills and commands are self-contained and unaffected by host resolution. The CLI's own Node entrypoint is a separate contract, not an extra floor here.
The engine and command/MCP runtime are bundled inline into the hook and extension bundles at build time. The coordinator, goal-verification, and mcp-identity extensions retain their host APIs as external imports resolved by omp. The goal-verification verifier hint reports configured candidate model-family status before core resolves the final model; it echoes the already-configured `event.patterns` unchanged so omp 19.6 surfaces the `note`, never selects a different model, returns `block`/`reason`, or overrides native verifier configuration, and emits no background messages.

The `pm-iteration` skill resumes the coordinator's workflow; it takes intent, not command flags. Rows advance directly through revisable prepare, progress and complete, preserving isolated worktrees, SDD/QC/PM Acceptance, CAS/receipts and actual serial integration. Standalone development retains its compound/PR/verified-merge/close tail; report-only follows its registered completion policy and closes from evidence without compound, Git or PR.

## Quick start

1. Install the plugin (above).
2. In omp, enter PM with `/skill:pm`.
3. For a full iteration: invoke the **`pm-iteration`** skill (`/skill:pm-iteration`) — it resumes an active locked iteration or starts Phase 1 (interactive grill-me, or autonomous with an explicit opt-in or scale token). `pm` handles single-plan/hotfix work only; an iteration-scoped request stops there and names `pm-iteration`.

For one bounded unit instead of a lifecycle, invoke the **`drt`** skill entry or an `/amazing-*` / `/codebase-*` command: direct work ends at a report or an AC evidence report, with no plan row, Done or delivery chain.

Entry skills: **`pm`**, **`pm-iteration`**, **`mgr`**, and **`drt`** (each resolves its own role closure; **`orche`** supervises across sessions). All nine curated companion skills are exposed in both core and full tiers.

### Identity declaration

Set `MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>` to declare the calling session's dispatch identity (`main` defaults to `MSTAR_SESSION_IDENTITY` or `pm`; `pm+orche` is a dispatch caller identity only, NOT a wire actor — wire actor remains `pm|mgr|orche`). Leaf/`drt` callers and empty-binding child callers refuse **terminally before Assignment shape checks in every enforcement mode**.

## Docs

- [Monorepo README](https://github.com/btspoony/mstar-harness#readme) — cross-host overview
- Host adapter: `mstar-host` → `references/hosts/omp.md` (`skill://mstar-host/references/hosts/omp.md`)
- Skill tiers: default `core` is exposed from `skills/`; select `--level full` at init/setup for the `skills-full/` topic skills, which remain readable by path on disk.

## Development (this monorepo)

From the repository root:

```bash
bun install
bun run omp:build   # bundle-assets + hooks/extensions bundles
```

Plugin sources: `packages/omp/src/hooks/pre/mstar-gates.ts`, `packages/omp/src/extensions/coordinator.ts` (coordinator identity + shell identity injection), `packages/omp/src/extensions/goal-verification.ts` (verifier family note + opt-in `prepareSlow` handoff), and `packages/omp/src/extensions/mcp-identity.ts`.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).

# @mstar-harness/omp

Morning Star harness plugin for [omp (Oh My Pi)](https://omp.sh).

Install this package with `omp plugin install` — it bundles the engine **inline** (zero runtime `@mstar-harness/engine` dependency), plus `mstar-*` skills, role agents, the `pm` / `pm-iteration` / `mgr` / `drt` entries, and the omp runtime gates (status-write and task-dispatch enforcement), so multi-role workflows (PM routing, SDD implement, Review-Once, iteration lifecycle) work the same way as in the other host plugins.

## Install

```bash
omp plugin install @mstar-harness/omp
```

Restart / new session to pick up skills, commands, and agents.

Default installs expose the **full** tier: every bundled skill is listed out of the box, with no `mstar init` step and no project `.omp/settings.json` mutation. `core` is an explicit opt-in native plugin setting: `omp plugin config set @mstar-harness/omp skillTier core` (or `MSTAR_SKILL_LEVEL=core`). Under `core`, non-core Morning Star skills are hidden from the system prompt listing while `/skill:<name>` and `skill://<name>` stay loadable; custom non-`mstar-*` skills remain visible. `mstar init --target omp` never writes project `.omp/settings.json`; with `--level core` it sets the user-global `skillTier` plugin setting via `omp plugin config set @mstar-harness/omp skillTier core`.

Or use the installer CLI. It installs the published plugin for the selected CLI release, replacing a local link. For a prerelease, specify the exact CLI version and pass `--no-global-cli`:

```bash
npx -y "@mstar-harness/cli@$VERSION" init --target omp --scope global --no-global-cli
```

Maintainers / local checkouts: `omp plugin link /path/to/mstar-harness/packages/omp` — the linked package tree needs a local build first (`bun install && bun run engine:build && bun run --cwd packages/omp build`; the linked tree resolves the engine via the workspace member, whose `dist/` is gitignored). Linking the repo root no longer provides the runtime gates; those are built into this package. The stdio MCP server now launches through the CLI `mcp` subcommand, not an OMP-native bridge.

## What you get

| Path in package | Contents |
|-----------------|----------|
| `hooks/pre/mstar-gates.js` | `tool_call` pre-hook — blocking enforcement gate for authority-database writes, retired coordination documents and task dispatches. Its authority refusals are **unconditional** in every enforcement mode: a direct write to a runtime-owned database (`collaboration.db` and its sidecars anywhere, or `store.db` and its sidecars at a harness root) refuses `store.direct-write-refused`; an unresolved symlink chain refuses `write.symlink-resolution-refused`; active tamper-locked paths and an invalid `.mstar/locked-paths.json` refuse `write.tamper-lock` / `write.tamper-lock.manifest-invalid` (recovery `mstar verify unlock-tests --paths <path> --reason "<why>"`); and direct writes to protected verification state (`runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, `evidence/<run>[/<plan>]/steering/*.md`) refuse `write.verification-state-protected` |
| `extensions/goal-verification.js` | Opt-in Goal + Verification routing hints: a `before_subagent_spawn` `note` for `verifier` spawns reporting configured candidate model-family status (different family or `cross-family unavailable`). Because omp retains a spawn `note` when `model` is present, the handler echoes the already-configured `event.patterns` unchanged as `model`; it never selects a different model, returns `block`/`reason`, or overrides native configuration. The native plugin setting `prepareSlow` (default `false`) switches a top-level session to `@slow` while `mstar-prepare` runs and restores the prior model once a plan Goal Contract is owner-confirmed (`goal_contract_confirmation: owner-confirmed` with equal non-empty revisions). No notices, advisories, or automatic continuation turns; pending state is in-memory and a reload keeps the current model until `/model` |
| `extensions/mcp-identity.js` | Injects the host session id into eligible Morning Star MCP calls (used with the opt-in `--with-mcp` `~/.omp/mcp.json` config) |
| `extensions/skill-tier.js` | Applies the native `skillTier` plugin setting (`full` default, `core` opt-in; env `MSTAR_SKILL_LEVEL`): under `core` hides non-core Morning Star skills from the listing via `ctx.hideSkill` while keeping `/skill:<name>` and `skill://<name>` loadable, and restores them via `ctx.unhideSkill` when switching back to `full`. No notices or blocks. |
| `skills/` | All bundled Morning Star skills, exposed by default (`full` tier). Default installs expose 0 MCP tools; pass `mstar init --with-mcp` (optional `--mcp-profile runtime|full`) to write `~/.omp/mcp.json` launching `npx -y @mstar-harness/cli@<version> mcp --trust-caller-session-id` at the same published version. The `mcp-identity` extension injects the host session id per eligible selected `action`, replacing any caller-supplied `sessionId`. |
| `commands/` | `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, `/codebase-skills-improve` |
| `agents/` | Subagent role shells (`fullstack-dev`, `code-reviewer`, …) — no `orche`/`mgr`/`pm`/`drt` shell; `pm`, `pm-iteration`, `mgr` and `drt` run as entry skills, and the `mode: primary` `orchestrator` seat is OpenCode-only |

The engine and command runtime are bundled inline into the hook and extension bundles at build time. MCP is opt-in via `mstar init --with-mcp`, which writes `~/.omp/mcp.json` launching `npx -y @mstar-harness/cli@<version> mcp`, so the published CLI containing `mcp` and Node.js at the `packages/cli/package.json#engines` floor are required. The host package itself keeps its `@oh-my-pi/pi-coding-agent` imports external and resolves them against the running host — in `goal-verification.ts`, `mcp-identity.ts`, and `skill-tier.ts` (built to `extensions/*.js`) — declared as an **optional peer** (`peerDependencies["@oh-my-pi/pi-coding-agent"]` in [`package.json`](package.json) and developed against the exact `devDependencies["@oh-my-pi/pi-coding-agent"]` pin in that manifest — `package.json` owns the pinned omp host version, and this page points to it instead of copying the number). The bundled `skill-tier` extension applies the `skillTier` plugin setting (with `MSTAR_SKILL_LEVEL` env fallback, including `MSTAR_SKILL_LEVEL=core`).

Requires omp's `@oh-my-pi/pi-coding-agent` (optional peer, `peerDependencies`) and an omp host whose runtime exposes the native `node:sqlite` module the collaboration lane uses (a Bun-hosted omp is not version-gated; the Node version floor applies to Node entrypoints). The peer is optional so the package installs on any host: the hooks, skills and commands are self-contained and unaffected by host resolution. The CLI's own Node entrypoint is a separate contract, not an extra floor here.

The `pm-iteration` skill takes intent, not command flags. Multi-track runs keep file-native ledgers under `{HARNESS_DIR}/runs/<run-id>/` through `mstar run init|track|status|land|archive`, the short-term board lives in `{HARNESS_DIR}/planboard.md` (`mstar planboard`), and verification evidence lives under `{HARNESS_DIR}/evidence/<run-id>/` (`mstar verify --run`). Direct Contract single-track work never creates `runs/`; `collaboration.db` keeps issues, milestones, and GitHub/Linear sync.

## Quick start

1. Install the plugin (above).
2. In omp, start direct work with `/skill:drt` or an `/amazing-*` / `/codebase-*` command; the default `full` tier exposes every bundled skill.
3. For a single plan/hotfix or a full iteration, invoke `/skill:pm` or `/skill:pm-iteration`. `pm` handles single-plan/hotfix work only; an iteration-scoped request stops there and names `pm-iteration`. To opt into the smaller `core` tier, run `omp plugin config set @mstar-harness/omp skillTier core` (or set `MSTAR_SKILL_LEVEL=core`); `/skill:<name>` and `skill://<name>` still load any hidden skill.

For one bounded unit instead of a lifecycle, invoke the **`drt`** skill entry or an `/amazing-*` / `/codebase-*` command: direct work ends at a report or an AC evidence report, with no plan row, Done or delivery chain.

Entry skills: **`drt`**, **`orche`**, **`pm`**, **`pm-iteration`**, and **`mgr`** are exposed by default in the `full` tier (each resolves its own role closure; **`orche`** supervises across sessions). All nine curated companion skills are exposed in both `full` and `core` tiers.

### Identity declaration

Set `MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>` to declare the calling session's dispatch identity (`main` defaults to `MSTAR_SESSION_IDENTITY` or `pm`; `pm+orche` is a dispatch caller identity only, NOT a wire actor — wire actor remains `pm|mgr|orche`). Leaf/`drt` callers and empty-binding child callers refuse **terminally before Assignment shape checks in every enforcement mode**.

## Docs

- [Monorepo README](https://github.com/btspoony/mstar-harness#readme) — cross-host overview
- Host adapter: `mstar-host` → `references/hosts/omp.md` (`skill://mstar-host/references/hosts/omp.md`)
- Skill tiers: default `full` exposes every bundled skill from `skills/`; opt into `core` with the `skillTier` plugin setting (`omp plugin config set @mstar-harness/omp skillTier core`) or `MSTAR_SKILL_LEVEL=core`, keeping `/skill:<name>` and `skill://<name>` loadable.

## Development (this monorepo)

From the repository root:

```bash
bun install
bun run omp:build   # bundle-assets + hooks/extensions bundles
```

Plugin sources: `packages/omp/src/hooks/pre/mstar-gates.ts`, `packages/omp/src/extensions/goal-verification.ts` (verifier family note + opt-in `prepareSlow` handoff), `packages/omp/src/extensions/mcp-identity.ts`, and `packages/omp/src/extensions/skill-tier.ts` (`skillTier` setting). No dedicated host tools are registered.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).

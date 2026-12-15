# @mstar-harness/opencode

Morning Star harness plugin for [OpenCode](https://opencode.ai).

Install this package via OpenCode’s `plugin` array — it bundles `mstar-*` skills, role agents, and the shipped commands so multi-role workflows (PM routing, SDD implement, QC tri-review, iteration lifecycle) work the same way as in the Cursor and Codex plugins.

The published plugin is a `--target node` bundle for the OpenCode host process — a Node entry with a **Node >=24.18.0** floor (`node:sqlite`). The installer CLI is the same Node entrypoint with the same floor, including when it is invoked through `npx`: one runtime requirement covers both, and neither asks you to install a second runtime.

## Install

Add to `opencode.json` (global or project):

```json
{
  "plugin": ["@mstar-harness/opencode@latest"]
}
```

Restart OpenCode.

For a prerelease, replace `latest` with the exact version. The installer pins the managed plugin and MCP launcher to the selected release:

```bash
npx @mstar-harness/cli init --target opencode
```

That command executes the CLI's Node-shebang bin, so it needs **Node >=24.18.0** on PATH — `npx` fetches the package but does not supply the runtime. The equivalent explicit form is `node node_modules/@mstar-harness/cli/dist/mstar-harness.js init --target opencode`.

**OpenCode 2.x hosts:** this package targets the OpenCode 1.x plugin API (`@opencode-ai/plugin` 1.19.6) — on OpenCode 2.x install [`@mstar-harness/opencode-v2`](../opencode-v2/README.md) instead. The installer selects the generation from your host version (`opencode --version`); pass `--opencode-generation <v1|v2>` to override.

## MCP server

The plugin's `config` hook injects `mcp.morning-star` — `npx -y @mstar-harness/cli@<version> mcp` — at runtime, so `opencode.json` needs no MCP entry (`mcp.json` here is the matching template). The connection starts on the default `runtime` tool profile, the executing surface a leaf or coordinator unit calls. To publish the maintenance commands too, extend the command array in `opencode.json`:

```json
{
  "mcp": {
    "morning-star": { "type": "local", "enabled": true, "command": ["npx", "-y", "@mstar-harness/cli@latest", "mcp", "--profile", "full"] }
  }
}
```

The hook refreshes the pinned version spec but keeps every argument after `mcp`, so that tail survives restarts and plugin upgrades. `--profile` changes only which `mstar_*` tools this stdio server registers: a maintenance action inside a tool the runtime profile still publishes refuses as `<id>.profile-hidden`, a family whose every action is maintenance publishes no tool at all (`mstar schema --family <family>` lists it), `store.*` stays CLI-only on both profiles, and OpenCode's own native tools are unaffected.

## What you get

| Path in package | Contents |
|-----------------|----------|
| `harness-skills/` | `mstar-harness-core`, `mstar-iteration`, `mstar-sdd`, roles, phase/dispatch gates, …, plus the `pm`, `pm-iteration` and `drt` entries |
| `harness-agents/` | Role shells (`project-manager`, `fullstack-dev`, `qc-specialist`, …) |
| `harness-commands/` | The eight bundled commands — `/amazing-*` and `/codebase-*`; full set → `docs/commands.md` |

The plugin resolves **only paths inside this package** — not `process.cwd()/skills`, so your app repo root does not affect harness loading.

## Coordination-write gate (hook coverage)

The plugin registers a `tool.execute.before` hook for `write`/`edit` tools that target harness coordination documents. It routes the target through the engine's DB-aware authority route before any document validation:

- a direct write to the issue/catalog store (`{HARNESS_DIR}/store.db`, `-wal`, `-shm`) is decided as `store.direct-write-refused`;
- a write to a retired project register while the store is the **active** authority is decided as `project.register.retired`; before activation (no store, or a staged store) the register keeps its ordinary shape validation;
- an authority the route cannot read — below-floor runtime, missing `node:sqlite`, or a corrupt/busy store — is decided fail-closed (`store.authority-unavailable`, carrying the engine's own refusal code).

**Authority protection is warn-only on this host.** OpenCode's plugin API (`@opencode-ai/plugin` 1.19.6) types `tool.execute.before` as `Promise<void>` — there is no abort or refusal return channel — so the hook cannot stop the tool call. The three authority decisions above are unconditional (they ignore the soft/hard enforcement axis, because re-creating a retired authority is not a document-validity question) and are surfaced as error-level log lines with `hardBlocked: true` set in-process, **but the write still executes**. Do not rely on this host to stop a hand write of the authority bytes; dsh, omp and the ZCode hook enforce the same decisions for real. When OpenCode gains a refusal channel, the existing `hardBlocked` result is what gets wired to abort.

Everything else keeps the original behaviour — `{HARNESS_DIR}/status.json` / snapshot writes are validated against the engine schema and reported as warnings, soft-enforced writes pass silently, and the hook never modifies a write.

Hook coverage follows the engine `resolveHarnessDir` resolution — the fixed `<git main worktree root>/.mstar`. `harness_dir` in `.mstarc` and `MSTAR_HARNESS_DIR` are retired and refused; legacy `.agents/` / `.plans/` / `plans/` directories are never probed for the root, and a repository that carries only one resolves no harness root (no error). `mstar harness init` followed by `mstar store init` is the path to creating the fixed root — a legacy tree whose execution-era inputs would block the init retires them with `store init --discard-legacy` — and `store upgrade` is the collaboration lane's schema ladder, never an execution one. The store API is loaded lazily, so the plugin still mounts on an engine that predates it.

## Dispatch presence lint (hook coverage)

The plugin registers a non-blocking `tool.execute.before` lint for the `task` tool (subagent dispatch): the prompt is parsed for the three core Assignment header fields — `Execute as: <role-id>`, `Delegation: allowed|forbidden`, `Task category: <category>` — and each missing field is logged as a warning (`assignment.presence.missing-*`, `high` for `Execute as`, `medium` otherwise). The hook never blocks and never modifies the prompt; prompts that are not Assignment-shaped (no `## Assignment` heading and none of the three fields) stay silent. Field **presence** only: value-level Assignment validation (Working-branch forms, N→seat mapping, tri identity) is a later-slice extension via `dispatch.validateAssignmentFields`.

## Quick start

1. Install the plugin (above).
2. In OpenCode, start with the **Project Manager** agent (`project-manager`) for lead entries, or the **Direct** agent (`drt`) for direct entries.
3. For a full iteration: invoke the **`pm-iteration`** skill — it resumes an active locked iteration or starts Phase 1 (interactive grill-me, or autonomous with an explicit opt-in or scale token). The `project-manager` agent handles single-plan/hotfix work via the `pm` skill only; an iteration-scoped request stops there and names `pm-iteration`.

Entry skill: **`mstar-harness-core`** (loaded before other `mstar-*` skills).

The `pm-iteration` skill takes intent, not command flags. One primary PM directly prepares/progresses/completes all selected workflow rows and dispatches native leaf tasks, never another per-row primary. One primary PM directly prepares/progresses/completes all selected workflow rows and dispatches native leaf tasks, never another per-row primary. Configuration is revisable with mandatory QA/allow-residual defaults; normal SDD, QC tri, QA, checkout isolation and actual serial integration remain. Iteration rows run compound after Done and leave parent specs/ADR promotion and delivery intact; standalone development keeps compound/PR/verified-merge/close; report-only follows its registered completion policy and closes from evidence without compound, Git or PR. Command details live in `mstar-use-cli/references/plan-and-workflow.md`; Cursor and OpenCode use this same canonical policy.

## Docs

- [INSTALL.md](./INSTALL.md) — setup, monorepo checkout, migration from legacy git plugin, troubleshooting
- [Monorepo README](https://github.com/btspoony/mstar-harness#readme) — cross-host overview
- [CHANGELOG.md](./CHANGELOG.md) — package release notes

## Development (this monorepo)

From the repository root:

```bash
bun install
bun run opencode:bundle-assets   # syncs harness-skills/ + harness-agents/
```

Plugin entry: `packages/opencode/src/mstar.ts` → `dist/mstar.js`.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).

# Installing Morning Star for OpenCode v2

This package (`@mstar-harness/opencode-v2`) is the OpenCode v2 entry.

## Prerequisites

- [OpenCode.ai](https://opencode.ai) **v2** installed — the `opencode` CLI must be on `PATH` for a real (non-`--dry-run`) install: the installer refuses a real install when the host binary is missing, naming the OpenCode install, before any config is written.
- **Runtime:** the published plugin runs in OpenCode's Node process and needs **the Node floor declared in `packages/opencode-v2/package.json#engines`** (`node:sqlite`; the CLI manifest `packages/cli/package.json#engines` matches). The installer CLI is the same Node entrypoint with the same floor, including when it is invoked through `npx`; no second runtime is involved for either entry. Building this monorepo from source is development work with its own documented setup.

## Installation

Run the installer:

```bash
npx @mstar-harness/cli init --target opencode
```

The command edits `opencode.json` (global or project scope; `init` defaults to `--scope project`), then installs the matching `@mstar-harness/cli` globally unless `--no-global-cli` is passed. Preview the write set without touching the config or probing the host binary:

```bash
npx @mstar-harness/cli init --target opencode --dry-run
```

Alternatively, add the plugin entry by hand — the same key the installer writes:

```json
{
  "plugins": ["@mstar-harness/opencode-v2@latest"]
}
```

Restart OpenCode. The plugin installs from npm and registers Morning Star runtime paths.

## What the installer writes

One `init` pass produces, in the resolved `opencode.json` (the `agents` block appears only when you supplied model overrides):

```json
{
  "plugins": ["@mstar-harness/opencode-v2@latest"],
  "agents": {
    "orchestrator": { "model": "<your override>" }
  }
}
```

Default installs write no `mcp` row (0 MCP tools). With `--with-mcp` (optional `--mcp-profile runtime|full`), the installer also writes:

- `plugins` — the owned `@mstar-harness/opencode-v2@latest` slot is appended after dedupe; every unrelated entry keeps its position and shape.
- `agents.<role>.model` — written **only** for overrides you supplied (`--orche-model`, `--strategic-models`, `--dev-models`, `--qc-models`, `--other-models`); `--orche-model` writes `agents.orchestrator.model`; without an override the key is left to OpenCode's default model.
- The retired `agents.project-manager.model` key is neither written nor auto-mapped; `doctor` warns about it and recovery is to rename it to `agents.orchestrator.model` or remove it.
- `mcp.servers["morning-star"]` — only with explicit `--with-mcp` (optional `--mcp-profile runtime|full`): the installer adds or refreshes the managed command `["npx","-y","@mstar-harness/cli@<version>","mcp"]` to match the selected release (a custom launcher tail and other fields are kept); default installs write no `mcp` row and preserve unrelated servers and other `mcp` keys.
- **`default_agent`** — never forced into config. When absent from the project and global `opencode.json`, the plugin selects `orchestrator`; when you set it explicitly it is respected. Recover the bundled default with `"default_agent": "orchestrator"`, or keep the native entry with `"default_agent": "build"`.
- `$schema` — preserved if your config already has one and never invented (the pinned schema tag publishes no V2 `$schema` id).

Repeat runs are idempotent.

Verify the result:

```bash
npx @mstar-harness/cli doctor --target opencode
```

`doctor` validates the plural-key contract, reports MCP configuration as `aligned` / `mismatch` / `unavailable`, warns about the retired `agents.project-manager.model` key with its rename recovery, and checks the Node floor declared in `packages/cli/package.json#engines`.

## Usage

- Keep your role models and permissions in `opencode.json` (`agents.<role>`); model overrides live at `agents.orchestrator.model`.
- The plugin selects the `orchestrator` primary overlay as the default entry when no explicit `default_agent` is configured; set `"default_agent": "orchestrator"` to restore it or `"default_agent": "build"` for the native entry and `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, `/skill:drt`.
- The plugin loads **only paths inside the `@mstar-harness/opencode-v2` package**:
  - **`harness-skills/`** — core-tier copy of repo `skills/` from the release build (`prepublishOnly` runs `bundle-assets` before `bun build`): the four method-core skills plus nine companion skills (orchestration entries and full-only topics live in `harness-skills-full/`).
  - **`harness-agents/`** — copy of repo `agents/` from the same build, plus this package's single OpenCode-only primary overlay (`orchestrator.md`).
  - **`harness-commands/`** — copy of repo `commands/`.
- It does **not** read `<cwd>/skills` or `<cwd>/agents`, so OpenCode's `process.cwd()` (your app project root) does not affect harness resolution.
- Bootstrap prompt entry is injected once with `<IMPORTANT_FOR_HARNESS>` on the first user message; `system` content is never touched.
- **Capability boundary:** the runtime gates claim exactly `write` / `edit` / `subagent` coverage — `patch`, `shell`, and Code Mode (`execute`/`opencode`/`browser`) are explicit non-claims. **Installed-host behavior is unverified**: the default-agent selection and `instructions` projection are source/declaration-grounded and the packaged artifact is smoke-tested under Node, but no OpenCode v2 host run is claimed (see [`README.md`](./README.md)).

## Monorepo / git checkout of this repository

After `bun install` or `npm install` at the repo root, run once so `harness-skills/`, `harness-agents/`, and `harness-commands/` exist for the plugin (entry `packages/opencode-v2/src/entry.ts` → `dist/mstar.js`):

```bash
bun run opencode-v2:bundle-assets
```

(or `bun run --cwd packages/opencode-v2 bundle-assets`). To produce the published `dist/mstar.js` bundle as well:

```bash
bun run opencode-v2:build
```

## Updating

Change the plugin specifier to pick a new dist tag, for example:

```json
{
  "plugins": ["@mstar-harness/opencode-v2@latest"]
}
```

Or re-run the installer CLI. Restart OpenCode after edits: the running plugin keeps serving its installed build until that restart, and a harness **source** edit is not an install.

## Troubleshooting

### Plugin not loading

1. Check logs: `opencode run --print-logs "hello" 2>&1 | grep -i mstar`
2. Verify the `plugins` line in your `opencode.json` (plural key)
3. Make sure you're running OpenCode **v2**

### Skills not found

1. Use `skill` tool to list what's discovered
2. Check that the plugin is loading (see above)
3. For **npm** installs, use a published build (tarball includes `harness-skills`). For **git** checkout, run `bun run opencode-v2:bundle-assets` once after install

### Installer refuses the install

A real install requires the `opencode` binary on `PATH`; the refusal names the OpenCode install. `--dry-run` skips the presence check and always previews.

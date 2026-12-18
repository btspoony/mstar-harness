# @mstar-harness/opencode-v2

Morning Star harness plugin for [OpenCode](https://opencode.ai) v2, authored on the OpenCode V2 plugin SDK (the `@opencode/plugin` release is pinned by `packages/opencode-v2/package.json`).

The published plugin is a `--target node` bundle for the OpenCode v2 host process — a Node entry with a **Node floor declared in `packages/opencode-v2/package.json#engines`** (`node:sqlite`). The installer CLI is the same Node entrypoint with the same floor, including when it is invoked through `npx`: there is no second runtime to install for either entry.

## Install

Add to `opencode.json` (global or project):

```json
{
  "plugins": ["@mstar-harness/opencode-v2@latest"]
}
```

Restart OpenCode.

Or use the installer CLI:

```bash
npx @mstar-harness/cli init --target opencode
```

That command executes the CLI's Node-shebang bin, so it needs **the Node floor declared in `packages/cli/package.json#engines`** on PATH — `npx` fetches the package but does not supply the runtime. The equivalent explicit form is `node node_modules/@mstar-harness/cli/dist/mstar-harness.js init --target opencode`.

See [`INSTALL.md`](./INSTALL.md) for the full setup flow and the installer's write set.

## What you get

| Path in package | Contents |
|-----------------|----------|
| `harness-skills/` | `mstar-harness-core`, `mstar-iteration`, `mstar-sdd`, roles, phase/dispatch gates, …, plus the `pm`, `pm-iteration` and `drt` entries |
| `harness-agents/` | Role shells (`project-manager`, `fullstack-dev`, `qc-specialist`, …); the OpenCode-only primary-seat overlays (`project-manager`, `drt`) are merged in at build |
| `harness-commands/` | The eight bundled commands — `/amazing-*` and `/codebase-*`; iteration is the `pm-iteration` skill entry; full set → `docs/commands.md` |

The plugin resolves **only paths inside this package** — never `process.cwd()/skills` — so your app repo root does not affect harness loading. On the first user message it prepends the harness bootstrap to the outgoing model call (guarded by the `<IMPORTANT_FOR_HARNESS>` marker, deduplicated across continuations); `system` content is never touched and persisted session history is unchanged.

## Config surface (what `init` writes)

One `init` pass writes:

- **`plugins`** — the canonical `@mstar-harness/opencode-v2@<version>` entry, appended after owned-slot dedupe. Owned slots are the V2 npm entries (string and `{package}` object forms), legacy V1 npm entries, and the legacy `morning-star@git+…` entries; every other entry keeps its position and shape.
- **`agents.<role>.model`** — only for model overrides you supplied (`--pm-model`, `--dev-models`, …): the plural `agents` key, other keys preserved.
- **`mcp.servers["morning-star"]`** — the installer adds or refreshes the managed command `["npx","-y","@mstar-harness/cli@<version>","mcp"]` to match the selected release. It preserves custom launchers, unrelated servers and other `mcp` keys.
- **`$schema`** — preserved when present, never invented: the pinned schema tag publishes no V2 `$schema` id, so the installer writes none.

Preservation guarantees: repeat initialization is idempotent; unrelated plugin entries — **including V2 `{package, options}` objects, not just strings** — keep their positions and shapes.

## MCP server entry

[`mcp.json`](./mcp.json) ships the matching reference row for OpenCode's `mcp.servers` config. The installer merges that row into `opencode.json` as described above — this package has no runtime config hook, so the installer write set is the delivery path. `mstar-harness doctor --target opencode` reports the result (`aligned`, `mismatch`, or `unavailable`).

## Runtime gates: coverage and refusal

The V2 SDK types `execute.before` as a hook that **may fail with a typed `Tool.Error`**, so this package's gates refuse for real.

Claimed coverage is exactly:

- **`write`** `{path, content}` and **`edit`** `{path, oldString, newString, replaceAll}` — authority-route classification first (direct `store.db`/WAL/SHM writes, unreadable authority), then coordination-document validation. The `edit` branch validates the synthesized post-state when the literal replacement composes (a single hit, or `replaceAll`), falling back to the on-disk document otherwise (a non-existent target has nothing to validate).
- **`subagent`** dispatch — Assignment validation on `input.prompt`. The caller is the host-provided `event.agent` (readonly) and the spawn target is `input.agent`; neither is inferred from the other. Because V2 exposes the caller, the anti-recursion leg is **active** on this host, and an empty/absent caller binding fails closed.
- **Authority-class refusals** (`store.direct-write-refused`, `store.authority-unavailable`, `execution.direct-write-refused`) refuse unconditionally in both enforcement modes; document-validity violations follow the repo's enforcement axis (hard → typed refusal, soft → logged warning). A missing or malformed required input on a claimed seam is a typed refusal naming the field and the recovery, never a silent skip.

Explicit **non-claims**: **`patch`** (its input shape at the pinned SDK tag is not contract-verified, so no interception or enforcement claim is made), and **`shell`** / Code Mode's `execute` / `opencode` / `browser` namespaces (arbitrary-execution surfaces outside structured-write interception — there is no arbitrary shell-write protection claim). The coverage statement is “any call that reaches `execute.before` with tool name `write`/`edit`/`subagent`”, and nothing broader.

## Runtime floors

- **Node floor declared in `packages/opencode-v2/package.json#engines`** (the installer CLI shares the floor in `packages/cli/package.json#engines`) — both entries on this host: the OpenCode v2 process runs the plugin bundle, and the installer CLI is the same Node entrypoint. The engine store API uses in-process `node:sqlite` and is loaded lazily, so an engine without that surface still mounts the plugin while a store-backed check refuses with upgrade guidance.
- **Development only**: the monorepo's own build and `bundle-assets` scripts run under the repository's development toolchain; installing or running the published plugin does not need it.

## Verification status

These claims are declaration- and source-grounded at the pinned SDK tag declared in `packages/opencode-v2/package.json`, and the packaged artifact is exercised by a reproducible smoke (`npm pack` → temp-prefix install → a real Node child imports the installed entry and asserts the plugin id, the Effect lifecycle, the bundled agent/command/skill assets, a nested skill reference, and the engine metadata). **Installed-host behavior is not verified**: no OpenCode v2 host run is claimed here.

## Docs

- [INSTALL.md](./INSTALL.md) — setup, config example, upgrade/reload, troubleshooting
- [Monorepo README](https://github.com/btspoony/mstar-harness#readme) — cross-host overview
- [CHANGELOG.md](./CHANGELOG.md) — package release notes

## Development (this monorepo)

From the repository root:

```bash
bun install
bun run opencode-v2:bundle-assets   # syncs harness-skills/ + harness-agents/ + harness-commands/
bun run opencode-v2:build           # bundle-assets + bun build --target node → dist/mstar.js
```

Plugin entry: `packages/opencode-v2/src/entry.ts` → `dist/mstar.js`.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).

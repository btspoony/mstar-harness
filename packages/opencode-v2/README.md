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
| `harness-skills/` | Default **core** tier registered at startup: the six method-core skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, `drt`) plus all nine companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`) |
| `harness-skills-full/` | Explicit **full** tier: every remaining `mstar-*` topic skill, shipped in the package and readable by path; registered only when full selection is set |
| `harness-agents/` | Role shells (`fullstack-dev`, `code-reviewer`, …); the single OpenCode-only primary overlay (`orchestrator`) is merged in at build |
| `harness-commands/` | The 12 bundled commands — `/amazing-*` and `/codebase-*`; iteration is the `pm-iteration` skill entry; full set → `docs/commands.md` |

The plugin resolves **only paths inside this package** — never `process.cwd()/skills` — so your app repo root does not affect harness loading. On the first user message it prepends the harness bootstrap to the outgoing model call (guarded by the `<IMPORTANT_FOR_HARNESS>` marker, deduplicated across continuations); `system` content is never touched and persisted session history is unchanged.

## Skill tiers

Default registration exposes the **core** tier from `harness-skills/`: the six method-core skills plus all nine companion skills. The orchestration entries (`orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`) and full-only `mstar-*` topic skills live in `harness-skills-full/` and stay readable by path without being registered.

Select the full tier explicitly with `MSTAR_SKILL_LEVEL=full` in the OpenCode host environment (the plugin also accepts `MSTAR_SKILL_LEVEL=core` or unset for the core default); an invalid value fails closed naming `core` and `full`. `mstar init --target opencode --level full` prints the same hint because `opencode.json` has no skill-directory surface.

## Default agent and entries

On registration the plugin selects `orchestrator` as the default agent when no explicit `default_agent` is configured in the project or global `opencode.json`. The bundled overlay is `orchestrator.md` (id `orchestrator`, `name: Orchestrator`, `mode: primary`, `instructions: "Use the orche skill."`), so in `--level full` the default entry loads the `orche` skill while keeping OpenCode's default system prompt; in the default `core` tier `orche` is not exposed, so invoke `drt` or another core skill, or set `MSTAR_SKILL_LEVEL=full`.

Other entries use OpenCode's native `Build` agent with `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, and `/skill:drt`.

An explicit `default_agent` is always respected. To recover the bundled default set `"default_agent": "orchestrator"`; to return to the native entry set `"default_agent": "build"`.

## Config surface (what `init` writes)

One `init` pass writes:

- **`plugins`** — the canonical `@mstar-harness/opencode-v2@<version>` entry, appended after owned-slot dedupe. Owned slots are the V2 npm entries (string and `{package}` object forms); every other entry keeps its position and shape.
- **`agents.<role>.model`** — only for model overrides you supplied (`--orche-model`, `--dev-models`, …): the plural `agents` key, other keys preserved; `--orche-model` writes `agents.orchestrator.model`.
- **`mcp.servers["morning-star"]`** — only with explicit `--with-mcp` (optional `--mcp-profile runtime|full`): the installer adds or refreshes the managed command `["npx","-y","@mstar-harness/cli@<version>","mcp"]` to match the selected release. Default installs write no `mcp` row (0 MCP tools) and preserve unrelated servers and other `mcp` keys.
- **`$schema`** — preserved when present, never invented: the pinned schema tag publishes no V2 `$schema` id, so the installer writes none.

Preservation guarantees: repeat initialization is idempotent; unrelated plugin entries — **including V2 `{package, options}` objects, not just strings** — keep their positions and shapes.

The retired `agents.project-manager.model` key is not auto-mapped: `mstar-harness doctor --target opencode` reports it, and you recover by renaming it to `agents.orchestrator.model` (or removing it).

## MCP server entry

Default installs expose 0 MCP tools: this package ships no `mcp.json` launcher. Run `mstar init --target opencode --with-mcp [--mcp-profile runtime|full]` to merge the generated `mcp.servers["morning-star"]` row into `opencode.json` — this package has no runtime config hook, so the installer write set is the delivery path. `mstar-harness doctor --target opencode` reports the result (`aligned`, `mismatch`, or `unavailable`).

## Runtime gates: coverage and refusal

The V2 SDK types `execute.before` as a hook that **may fail with a typed `Tool.Error`**, so this package's gates refuse for real.

Claimed coverage is exactly:

- **`write`** `{path, content}` and **`edit`** `{path, oldString, newString, replaceAll}` — authority-route classification first (direct runtime-owned database writes: `collaboration.db` and its sidecars anywhere, or `store.db` and its sidecars at a harness root; plus symlink-chain refusal), then retired coordination-document validation. The `edit` branch validates the synthesized post-state when the literal replacement composes (a single hit, or `replaceAll`), falling back to the on-disk document otherwise (a non-existent target has nothing to validate).
- **`subagent`** dispatch — Assignment validation on `input.prompt` through the shared engine `DISPATCH_MATRIX`. Caller resolution: `orchestrator` resolves to `orche`; `build`/`plan` read `MSTAR_SESSION_IDENTITY=<orche|mgr|pm|drt|pm+orche>` or default to `pm` (`pm+orche` is dispatch-only, NOT a wire actor — wire actor remains `pm|mgr|orche`); the spawn target is `input.agent` and neither is inferred from the other. Leaf/`drt`/empty-binding callers refuse **terminally before Assignment shape checks in every enforcement mode**.
- **Authority-class refusals** (`store.direct-write-refused`, `write.symlink-resolution-refused`) refuse unconditionally in both enforcement modes; document-validity violations follow the repo's enforcement axis (hard → typed refusal, soft → logged warning). A missing or malformed required input on a claimed seam is a typed refusal naming the field and the recovery, never a silent skip.

Explicit **non-claims**: **`patch`** (its input shape at the pinned SDK tag is not contract-verified, so no interception or enforcement claim is made), and **`shell`** / Code Mode's `execute` / `opencode` / `browser` namespaces (arbitrary-execution surfaces outside structured-write interception — there is no arbitrary shell-write protection claim). The coverage statement is “any call that reaches `execute.before` with tool name `write`/`edit`/`subagent`”, and nothing broader.

## Runtime floors

- **Node floor declared in `packages/opencode-v2/package.json#engines`** (the installer CLI shares the floor in `packages/cli/package.json#engines`) — both entries on this host: the OpenCode v2 process runs the plugin bundle, and the installer CLI is the same Node entrypoint. The collaboration store API uses in-process `node:sqlite` and is loaded lazily, so an engine without that surface still mounts the plugin while a collaboration-backed check refuses with upgrade guidance.
- **Development only**: the monorepo's own build and `bundle-assets` scripts run under the repository's development toolchain; installing or running the published plugin does not need it.

## Verification status

These claims are declaration- and source-grounded at the pinned SDK tag declared in `packages/opencode-v2/package.json`: the `orchestrator` overlay, stem-keyed agent map, `instructions` projection, and `editor.default("orchestrator")` selection follow the pinned `@opencode/schema` and `@opencode/plugin` declarations. The packaged artifact is exercised by a reproducible smoke (`npm pack` → temp-prefix install → a real Node child imports the installed entry and asserts the plugin id, the Effect lifecycle, the bundled agent/command/skill assets, a nested skill reference, and the engine metadata). **Installed-host behavior is not verified**: no OpenCode v2 host run is claimed here.

## Docs

- [INSTALL.md](./INSTALL.md) — setup, config example, upgrade/reload, troubleshooting
- [Monorepo README](https://github.com/btspoony/mstar-harness#readme) — cross-host overview
- [CHANGELOG.md](./CHANGELOG.md) — package release notes

## Development (this monorepo)

From the repository root:

```bash
bun install
bun run opencode-v2:bundle-assets   # syncs harness-skills/ + harness-skills-full/ + harness-agents/ + harness-commands/
bun run opencode-v2:build           # bundle-assets + bun build --target node → dist/mstar.js
```

Plugin entry: `packages/opencode-v2/src/entry.ts` → `dist/mstar.js`.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).

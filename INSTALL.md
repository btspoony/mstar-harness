# Morning Star — Installation

> 中文安装说明的叙述性导读见 [README_CN.md](README_CN.md)；本文档为结构化安装参考（英文为主）。

## Prerequisites

- **Node.js at the floor declared in `packages/cli/package.json#engines`** — the published `mstar-harness` binary is a Node script (`#!/usr/bin/env node`), so every launch form — plain `mstar-harness`, `npx @mstar-harness/cli …`, and the explicit `node node_modules/@mstar-harness/cli/dist/mstar-harness.js …` — executes that same entrypoint on the Node runtime on PATH. A package runner is **not** a runtime: it fetches the package and then executes the bin with the Node already installed. That Node must provide the native `node:sqlite` module (at or above the declared `packages/cli/package.json#engines` floor); no fallback driver exists. Host plugins (dsh, omp, OpenCode) run inside their own host process, not in the CLI. A **Bun**-hosted plugin process is not version-gated by the store — the `engines.bun` fields in the workspace manifests declare the development toolchain, and the only runtime requirement a Bun host must satisfy is the native `node:sqlite` capability.
- Target host installed:
  - [OpenCode](https://opencode.ai)
  - [Cursor](https://cursor.com)
  - [Codex](https://github.com/openai/codex) (with `codex` CLI for marketplace install)
  - [Kimi Code CLI](https://www.kimi.com/code/docs/kimi-code-cli/) (for `/plugins install`)
  - [Step Code](https://platform.stepfun.com/docs/zh/step-code/quickstart) (for `/plugin marketplace add` and `/plugin install`)
  - [Devin](https://docs.devin.ai/cli/extensibility/plugins/overview) (web Customize > Plugins, or `devin plugins install`)
  - [ZCode](https://zcode.z.ai) (for Plugin Management install)
  - [omp (Oh My Pi)](https://omp.sh) (for `omp plugin install` / `omp plugin link`)
  - [dsh (DeepSeek Harness)](https://www.npmjs.com/package/@deepseek-ai/dsh) (for the `dsh` plugin manager; e.g. `npm install -g @deepseek-ai/dsh`)
  - [Antigravity CLI (`agy`)](https://antigravity.google) (for `agy plugin install` and `agy mcp`)
  - [Qoder](https://docs.qoder.com/qoder/plugins) or Qoder CLI (native plugin installation)
  - [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (native plugin marketplace)

## Recommended: CLI install

Package: `@mstar-harness/cli` (command: `mstar-harness`).

```bash
npx @mstar-harness/cli init
```

`npx` fetches the package and then executes the published bin through its `#!/usr/bin/env node` shebang, so **Node at the floor declared in `packages/cli/package.json#engines` must already be on PATH** — the runner fetches the package, it does not supply the runtime. The equivalent explicit form replaces every `npx @mstar-harness/cli …` command in this document, with identical verbs and flags:

```bash
npm install @mstar-harness/cli
node node_modules/@mstar-harness/cli/dist/mstar-harness.js init
```

`init` is target-aware and writes baseline config in one flow. `--scope` defaults to `project` when omitted, except for a target whose host has a single supported scope (omp installs host-wide, so an unscoped `init --target omp` uses `--scope global` and says so). It also resolves the published `@mstar-harness/cli` version before it touches the host: when that `latest` is **newer** than the CLI running it (a cached `npx` resolution can differ), it installs that `latest` globally and reports it; a version ahead of `latest` is left alone. `--no-global-cli` skips both the probe and that install.

`init` never prompts.

`init` reads and writes no `.gitignore`: host-specific install paths (`.cursor/plugins/morning-star-harness`, `.codex/agents/*.toml`, `.agents/skills/<name>`, `.zcode/plugin-checkout`) stay untracked until you ignore them yourself. Add the entries you want by hand, or run `npx @mstar-harness/cli harness init` to create the harness tree and append the canonical `.mstar/` snippet.

`init` also accepts `--level full|core` (default `full`, listed in `init --help`) for skill exposure level. `full` exposes all bundled skill directories in `skills/`, including the orchestration entries (`orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`) and the remaining `mstar-*` topic skills. `core` is an explicit opt-in and exposes only the pure method core: the 6 core entry skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, `drt`) plus the 9 curated companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`). Hidden skills remain package-readable in either tier.

Hosts apply the level as follows:
- `omp` ships all skills in one `skills/` directory and exposes `full` by default through the native `skillTier` plugin setting (`omp plugin config set @mstar-harness/omp skillTier core` opts into `core`; `MSTAR_SKILL_LEVEL` is the fallback). omp stores plugin settings user-wide, so this setting applies to every project. `init --target omp` writes no project `.omp/settings.json`; explicit `--level core` runs the `omp plugin config set ... skillTier core` command (printing it under `--dry-run`).
- `opencode` ships one `harness-skills/` directory and registers every bundled skill by default; `opencode-v2` filters to the core tier when `MSTAR_SKILL_LEVEL=core` is set, and `init --level core` prints that hint.
- Other CLI targets (`cursor`, `codex`, `dsh`, `kimi`, `zcode`, `agy`) record explicit `--level core` in `init` notes and keep their plugin skill mirror. The dsh plugin's `harness-skills/` mirror already contains the whole `skills/` tree, so `--level` does not split what dsh mounts.

`init` and `setup` are CLI-First: default installs expose 0 MCP tools and write no host MCP configuration. `mstar init --with-mcp` writes the host launch config mounting the Morning Star MCP server, optionally with `--mcp-profile runtime|full` (default `runtime`); `--mcp-profile` without `--with-mcp` exits `2`. `mstar setup --with-mcp` records the opt-in in its readiness report (`mcp.enabled` / profile) without writing host files. `mstar mcp` itself remains available on demand regardless of the install flags. See [Installing the MCP tools](#installing-the-mcp-tools).

The native command installs the plugin only and bypasses this CLI entirely — use it when `init` is blocked. Run `npx @mstar-harness/cli@latest init …` when the CLI that runs must itself be the newest release. The published binary is `mstar-harness`; the short alias `mstar` exists only where this package is installed, and an unrelated npm package claims the same name — use the long form when in doubt.

### OpenCode

```bash
npx @mstar-harness/cli init --target opencode
npx @mstar-harness/cli doctor --target opencode
```

Dry-run preview:

```bash
npx @mstar-harness/cli init --target opencode --dry-run
```

Without the CLI — add the published plugin package to `opencode.json` yourself:

```json
{ "plugins": ["@mstar-harness/opencode-v2"] }
```

Restart OpenCode afterwards. This path installs the plugin only and does not run `doctor`.

### Cursor

Global (recommended for personal use):

```bash
npx @mstar-harness/cli init --target cursor --scope global
```

Project (plugin checkout under `.cursor/plugins/morning-star-harness`, untracked until you ignore it yourself):

```bash
npx @mstar-harness/cli init --target cursor --scope project
```

Verify:

```bash
npx @mstar-harness/cli doctor --target cursor --scope global
# or --scope project
```

Restart Cursor or run **Developer: Reload Window** after install.

Without the CLI — clone the repo into the plugin path Cursor loads (a real directory, never a symlink):

```bash
git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness
```

This path installs the plugin only and does not run `doctor`. Re-run `git pull` in that checkout to update it.

**Layout note:** Cursor does **not** discover symlinked plugin directories. The CLI maintains a shared checkout at `~/.mstar/harness` and a **separate real git checkout** at the Cursor plugin path. See [Install path layout](#install-path-layout).

### Codex

The harness repo ships its own Codex marketplace catalog at `.agents/plugins/marketplace.json` (marketplace name `mstar-repo`, plugin root = repo root). `init --target codex` registers that repo as a git marketplace under the `mstar-repo` name:

Global (custom agent TOMLs copied from `~/.mstar/harness` as regular files):

```bash
npx @mstar-harness/cli init --target codex --scope global
codex plugin add morning-star-harness@mstar-repo
npx @mstar-harness/cli doctor --target codex
```

Project (iteration commands additionally linked under `.agents/skills/`):

```bash
npx @mstar-harness/cli init --target codex --scope project
codex plugin add morning-star-harness@mstar-repo
npx @mstar-harness/cli doctor --target codex --scope project
```

Without the CLI (direct marketplace registration):

```bash
codex plugin marketplace add btspoony/mstar-harness --ref main
codex plugin add morning-star-harness@mstar-repo
```

Custom agent TOMLs must be regular files: Codex can discover a symlinked role but fail to load it when invoked. Re-run `init` with the installed scope to repair legacy links; see [agent refresh behavior](#codex-agent-files). After `doctor` passes, ask Codex to use `fullstack-dev` for a short read-only task and confirm that the named subagent actually starts.

#### Codex: project vs global scope

| Scope | Direct command skills (installed by `init`); the `pm` identity entry skills (`pm`, `pm-iteration`) ship with the plugin at both scopes |
|-------|-------------------------------------------------------------------------------|
| **Project** | Installed as project-local skills under `.agents/skills/<name>/SKILL.md` (symlinked from harness `commands/`; left untracked — `init` writes no ignore entry) |
| **Global** | **Not** installed (avoids polluting other projects); `init` prints a warning — re-run with `--scope project` to enable |

#### Codex: agent files

Re-run `init --target codex --scope global` (or `project`) to install from the current `~/.mstar/harness/codex/agents/` source. Identical bytes are left untouched. A differing regular file is backed up as `<role>.toml.<uuid>.bak` before atomic replacement; a legacy symlink to the expected harness source is replaced without writing through it. Unrelated symlinks, non-file destinations, and a symlinked agent directory are refused.

On upgrade, `init` moves a recognized retired Morning Star `qa-engineer.toml`, `product-manager.toml`, `qc-specialist.toml`, `qc-specialist-2.toml`, or `qc-specialist-3.toml` shell to a UUID-suffixed `.bak` outside Codex discovery; `doctor` reports a remaining managed shell and the matching `init` command. Unrecognized or customized files and symlinks are preserved and reported: review and migrate any instructions, then move or remove the file yourself if it should no longer be selectable.

`init` does not pull an existing source checkout: refresh that checkout first when upgrading agent definitions, then re-run `init`. Project iteration skill symlinks are unchanged. After `doctor --target codex --scope <global|project>` passes, have Codex invoke a named role (for example, `fullstack-dev` on a short read-only task) and confirm that it starts; role discovery alone is insufficient.

Full CLI flags: the **`mstar-use-cli`** skill. `doctor` checks and the path tables: each target's own section above and [Install path layout](#install-path-layout) below.

### ZCode

Global marketplace (recommended for personal use):

```bash
npx @mstar-harness/cli init --target zcode --scope global
npx @mstar-harness/cli doctor --target zcode
```

Then in ZCode: **Settings → Plugin Management → Discover** → install **morning-star-harness** from the **mstar-local** marketplace.

Project (plugin checkout under `.zcode/plugin-checkout`, untracked until you ignore it yourself):

```bash
npx @mstar-harness/cli init --target zcode --scope project
npx @mstar-harness/cli doctor --target zcode --scope project
```

**Layout note:** the CLI registers a `mstar-local` marketplace in `~/.zcode/cli/plugins/known_marketplaces.json` pointing at the **`github:btspoony/mstar-harness`** repo (same source shape ZCode uses for built-in marketplaces). Project scope additionally keeps a real git checkout under `.zcode/plugin-checkout` (untracked — ignore it yourself) for local agent-file smoke checks; the registered marketplace always points at the github repo so installs work across machines.

The repo itself ships the marketplace catalog ZCode looks for when refreshing a `github` source: `.claude-plugin/marketplace.json` (probed first), with root `marketplace.json` as fallback. The CLI-written local snapshot is a bootstrap so **Discover** works before the first refresh; after a successful refresh ZCode replaces it with the repo manifest.

The marketplace entry carries `icon` + `displayName`, so the plugin card shows the Morning Star icon after a marketplace refresh or reinstall.

**ZCode hooks (bundled):** the plugin ships `hooks/hooks.json` with four gates, launched by the CLI hook surface — a desktop interface that does not launch plugin process hooks runs none of them, so use the CLI session for gated work there:

- **SessionStart (`session-context.mjs`)** — in a harness-managed workspace (`.mstar/` discovered per `mstar-conventions`), injects a one-line context: harness dir, an active file-native runs summary read from `{RUNS_DIR}/*/ledger.json` (bounded to the first five active runs), and the entry-skill load pointer. Silent no-op outside harness workspaces.
- **PreToolUse (Bash, `git-guard.mjs`)** — deterministic backstop for `mstar-branch-worktree`: blocks `git commit` on the default protected branch (`MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`), bare `git push --force` (use `--force-with-lease=<branch>:<oid>`), irreversible destructive Git commands (`git reset --hard`, `git checkout -- <path>`, working-tree `git restore`, `git stash drop`/`clear`, `git clean -f`; override with `MSTAR_ALLOW_DESTRUCTIVE_GIT=1`), PR merges (`gh pr merge`, `gh api` merge endpoints; override with `MSTAR_ALLOW_PR_MERGE=1`), and direct package publishes (`npm publish`, `bun publish`; override with `MSTAR_ALLOW_PUBLISH=1`). Disable the whole guard with `MSTAR_BRANCH_GUARD=off`.
- **PreToolUse (Write|Edit, `mstar-write-gate.mjs`)** — engine-backed authority and tamper-lock gate: refuses direct writes to runtime-owned databases (`collaboration.db` and its sidecars, `store.db` at a harness root) unconditionally, and in repos with opt-in hard enforcement (`.mstarc`/compass) blocks writes to retired coordination documents (`status.json`, run `snapshot.json`) with an actionable reason; soft-enforced and non-harness writes pass silently. When `.mstar/locked-paths.json` or `MSTAR_LOCKED_PATHS` is active, blocks writes to declared tamper-locked paths (`write.tamper-lock`) and self-protects the manifest itself; invalid manifests fail closed (`write.tamper-lock.manifest-invalid`), unresolved symlinks refuse fail-closed (`write.symlink-resolution-refused`), and direct writes to protected verification state (`runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, `evidence/<run>[/<plan>]/steering/*.md`) refuse `write.verification-state-protected`. The same `evaluateHostWriteGate` checks run in the `dsh`, `omp`, and `opencode-v2` host plugins. The supported unlock is `mstar verify unlock-tests --paths <path> --reason "<why>"`; clearing `MSTAR_LOCKED_PATHS` or updating `.mstar/locked-paths.json` outside the implementation turn is a narrow out-of-band alternative; `MSTAR_WRITE_GATE=off` disables the **entire** write gate (including authority invariants and tamper-lock) for the session. Independently of the enforcement axis it **always** refuses direct writes to runtime-owned database files (`collaboration.db` and its sidecars anywhere, `store.db` and its sidecars at a harness root). Note that `Write|Edit` hooks do not intercept shell writes.
- **Stop (`mstar-verify-stop.mjs`)** — opt-in autonomous verification hook: runs `scripts/check.sh` only when `CLAUDE_CODE_REMOTE=true`, `MSTAR_AUTONOMOUS_STOP=1`, or `.mstar-autonomous-stop` is present; silent no-op in local interactive sessions. Blocks stopping on the first 3 failed attempts (`MAX_TRIES = 3`) using a per-worktree/session counter and trips the circuit breaker on the 4th failure (clearing the counter, emitting a `systemMessage`, and allowing stop). Opt out with `MSTAR_AUTONOMOUS_STOP=0` or `MSTAR_AUTONOMOUS_STOP=off`.

These are process hooks, so ZCode desktop sessions — which do not launch plugin process hooks — run none of the four gates; use a CLI session where they must apply.

No `sessionStart.skill` is declared; enter via `/morning-star-harness:{orche,pm,pm-iteration,mgr}` or `/skill:drt`. Host adapter: **`mstar-host`** → `references/hosts/zcode.md`.

### Devin

Native-only installation (no `init --target devin`):

- Web: **Customize > Plugins**, add `btspoony/mstar-harness`.
- CLI: `devin plugins install btspoony/mstar-harness`.
- Enter via **`/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`** (for example, **`/morning-star-harness:pm`** for a single plan); no automatic session-start entry is declared.
- CLI/Desktop loads shared role shells as `morning-star-harness:<role>` subagents. Cloud does not load plugin subagents: the PM dispatches role-bound board tickets to child sessions instead. Children run on separate VMs; only PM writes run-ledger and collaboration state, and children return pushed refs/PRs and final reports.
- No Devin hooks ship. Full dispatch, approval and isolation rules: **`mstar-host`** → `references/hosts/devin.md`.

#### Using with a Devin Bot (cloud)

1. Create a Bot in Devin as your persistent PM coordinator.
2. In **Customize > Plugins**, add `btspoony/mstar-harness` and enable **morning-star-harness** for the Bot.
3. Give the Bot access to your repository, open its conversation, and enter **`/morning-star-harness:pm`**, then describe the work.

The PM dispatches role tickets on the Bot's tasks board to child sessions. Direct Contract is the default; Coordination Ledger activates only for concurrent writers, stacked iterations, or cross-session recovery. Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; without a PR bot/offline, one unified `code-reviewer` round is optional. The owner approves merges through the Bot's Inbox. Child VMs do not share harness state: report files travel through never-merged handoff refs, and only PM writes run-ledger state. Follow the [Devin host adapter](skills/mstar-host/references/hosts/devin.md) for the isolation, artifact-import and approval contracts. CLI/Desktop instead uses the plugin's named role subagents.

### Kimi

Install the plugin in Kimi TUI (user-scoped — all projects):

```text
/plugins install https://github.com/btspoony/mstar-harness
/plugins reload
```

**Notes:**

- Kimi plugins are **user-scoped** today (no project-level plugin install). Managed copy lives under `$KIMI_CODE_HOME/plugins/managed/`.
- Plugin commands: the 12 direct `commands/` entries — `/amazing-*` and `/codebase-*` for direct work. `pm`, `pm-iteration`, `mgr`, `drt` and `orche` are skill entries, not commands; the retired `/iteration-*` and `orche-with-wish` entries have no alias. Full set → [`docs/commands.md`](docs/commands.md).
- New sessions auto-load **`orche`** via `sessionStart.skill`; use `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt` anytime.
- Project `.agents/skills/` symlinks are **not** required — skills and commands come from the plugin.

### StepCode

StepCode uses its native plugin market; there is no `mstar-harness init --target stepcode` or `doctor --target stepcode` target.

```text
/plugin marketplace add btspoony/mstar-harness
/plugin install morning-star-harness
```

Restart StepCode after installation. Default installs expose 0 MCP tools; StepCode is not a CLI target, so opt in by adding the standard stdio server `npx @mstar-harness/cli mcp` manually (see [Installing the MCP tools](#installing-the-mcp-tools)). The [Node.js floor prerequisite](#prerequisites) applies to that launch.

- Enter with `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt` (do not cold-start with `/skill:mstar-harness-core`).
- `step.plugin.json` declares `skills/`, `agents/`, and `commands/`; `.step-plugin/marketplace.json` points at the repository root.
- StepCode plugin `entry` is record-only and the host has no file-style hooks. This package provides declarative resources, not a runtime hard-gate extension.
- Host adapter: **`mstar-host`** → `references/hosts/stepcode.md`.

### omp

User scope (the only scope omp has):

```bash
npx @mstar-harness/cli init --target omp --scope global
npx @mstar-harness/cli doctor --target omp
```

Or install/link directly:

```bash
omp plugin install @mstar-harness/omp
# maintainer / local checkout (needs a local build first):
# omp plugin link ~/.mstar/harness/packages/omp
#   (the linked tree needs its own build first — see packages/omp/README.md → Maintainers / local checkouts)
```

omp's plugin manager keeps **one user-wide plugin root**: `omp plugin link` and `omp plugin list` ignore `--scope` upstream, so there is no project-scoped omp installation to create. `init --target omp` therefore defaults to `--scope global` (and says so), while an explicit `--scope project` refuses before touching anything and names the scope omp supports.

**Notes:**

- `omp plugin list` package name is root **`morning-star`**; display name remains **morning-star-harness**.
- Enter with `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt`. Direct entries: `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, `/codebase-skills-improve` (`amazing-*` makes no repository writes; `codebase-*` writes the repository). Full set → [`docs/commands.md`](docs/commands.md).
- Host adapter: **`mstar-host`** → `references/hosts/omp.md` (`skill://mstar-host/references/hosts/omp.md`).

### dsh

One CLI command installs the full dsh capability — the `@mstar-harness/dsh` plugin **plus** the optional `dsh-llm-fallbacks` role-configuration plugin:

```bash
npx @mstar-harness/cli init --target dsh
npx @mstar-harness/cli doctor --target dsh
```

The CLI runs **two independent** `dsh plugin --profile web add` calls (mstar first, then `dsh-llm-fallbacks`) — the two-command install contract, never folded into a patch file. Both rows are pinned to the version this run selected, and re-running is idempotent: a row already at that version is skipped (`skipped-existing`), exit 0, while a row installed at another version is re-added (a registry install + profile write; a failed re-add exits non-zero). A row the operator disabled stays disabled, and a skipped row whose installed manifest cannot be read is reported as an unconfirmed plugin version rather than assumed to match. That realignment also replaces a local `link:`/`file:` checkout — pass `--no-fallbacks` to leave the `dsh-llm-fallbacks` row untouched, and `--scope` has no dsh surface (its profile is machine-global).

Skip the `dsh-llm-fallbacks` row (`--no-fallbacks` is a dsh-target-only flag — ignored for other targets):

```bash
npx @mstar-harness/cli init --target dsh --no-fallbacks
```

Or run the plugin-manager commands directly (the same contract the CLI executes):

```bash
dsh plugin --profile web add @mstar-harness/dsh
```

The LLM-fallbacks row is optional and must carry the **pinned** version: an unpinned `dsh plugin --profile web add dsh-llm-fallbacks` follows dsh's own range and can boot-break the installed artifact. `init` adds the pinned spec, and `mstar-harness doctor --target dsh` names the pin whenever the profile's row drifts from it.

- **Notes:**

  - `--dry-run` previews the would-run commands without probing installed state or executing anything.
  - dsh profiles are machine-global; `--scope` is accepted by the shared interface but has no dsh surface.
  - `doctor --target dsh` reports each plugin row as `uninstalled` / `disabled` / `mounted` / `drifted` and exits non-zero when any row is uninstalled or disabled, or when the `dsh-llm-fallbacks` row is `drifted` (profile install ≠ the pinned version; the note names both versions and `init --target dsh` repairs it).
  - Enter via the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill. Host adapter: **`mstar-host`** → `references/hosts/dsh.md` (`skill://mstar-host/references/hosts/dsh.md`).

### Qoder

Download `morning-star-harness-qoder-v<version>.zip` from the desired [GitHub Release](https://github.com/btspoony/mstar-harness/releases); older releases may not include it. In Qoder Desktop, import the ZIP via **Extensions → Plugins → Add Plugins → Import plugin**. In Qoder CLI, extract it to a directory and install that directory:

```bash
qoder plugins validate /path/to/extracted-plugin
qoder plugins install /path/to/extracted-plugin
# In the Qoder CLI session: /plugins reload
```

The ZIP contains Qoder's manifest, hooks, shared skills, commands, and agents, but not other hosts' plugin packages, and ships no default MCP configuration. Node at the declared `packages/cli/package.json#engines` floor and `npx` must be on PATH. Install the CLI matching the ZIP's version with `npm install -g @mstar-harness/cli@<version>` (replace `<version>` with the version without `v`); coordinated workflows use `mstar` on PATH. Select `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`; named roles are registered as `morning-star-harness:<role-id>`. Qoder uses native installation only: `mstar-harness init` and `doctor` have no Qoder target. Plugin discovery does not prove hook execution.

Maintainers can build the ZIP from a checkout with Bun, Git, and `zip` installed:

```bash
bun run release:package-qoder -- /path/to/output-directory
```

The packager uses tracked shared resources and the working-tree versions of those files. It refuses an existing output file; remove that generated ZIP or choose another output directory to rebuild.

### Antigravity CLI (`agy`)

Global (installs the plugin into `~/.gemini/config/plugins/morning-star-harness` via `agy plugin install`):

```bash
npx @mstar-harness/cli init --target agy --scope global
npx @mstar-harness/cli doctor --target agy --scope global
```

Project (additionally symlinks the 12 `commands/*.md` entrypoints under `.agents/skills/<name>/SKILL.md`, untracked until you ignore them yourself):

```bash
npx @mstar-harness/cli init --target agy --scope project
npx @mstar-harness/cli doctor --target agy --scope project
```

Or install directly via Antigravity CLI without the harness CLI:

```bash
agy plugin install https://github.com/btspoony/mstar-harness
```

**Notes:**

- Antigravity native plugins load `.antigravity-plugin/plugin.json`, `skills/`, and `agents/` (not `commands/`), so `--scope project` links `commands/*.md` into `.agents/skills/` for `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, and `/codebase-skills-improve`; the Layer 0 entries are the `orche`, `pm`, `pm-iteration`, `mgr`, and `drt` skills.
- Bare `agy plugin install` mounts plugin `agents/*.md` without explicit `tools:` declarations (read-only fallback), so run `mstar-harness init --target agy --scope <global|project>` on first install and after plugin updates that add or update agent shells. `mstar-harness doctor --target agy --scope <global|project>` verifies the installed active agent shells.
- No Antigravity lifecycle hooks (`hooks.json`) ship; skills, agents, and the CLI carry the workflow. Default installs write no `mcp_config.json`; opt in with `npx @mstar-harness/cli init --target agy --with-mcp` or `agy mcp add morning-star npx -y @mstar-harness/cli mcp`.
- Enter via the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill (skill entries, not slash commands). Host adapter: **`mstar-host`** → `references/hosts/agy.md`.

### Claude Code

Native marketplace installation only (no `mstar-harness init --target claude` or `doctor --target claude` target):

```text
/plugin marketplace add btspoony/mstar-harness
/plugin install morning-star-harness@mstar-local
```

**Notes:**

- `.claude-plugin/marketplace.json` registers the `mstar-local` marketplace and `.claude-plugin/plugin.json` bundles `skills/`, `commands/`, and `agents/` only.
- MCP is opt-in: configure it manually with the standard stdio JSON (`npx @mstar-harness/cli mcp`); see [Installing the MCP tools](#installing-the-mcp-tools).
- Plugin skill, command, and agent loading in Claude Code is **unverified** by mstar checks. No runtime write-gate hooks ship, so local enforcement stays advisory backed by CI and `.github/CODEOWNERS`.
- Host adapter: **`mstar-host`** → [`skills/mstar-host/references/hosts/claude.md`](skills/mstar-host/references/hosts/claude.md).

## Install path layout

Cursor **does not discover symlinked plugin directories**. Use real directories at the plugin paths below.

| Path | Host | Layout | Notes |
| --- | --- | --- | --- |
| `~/.mstar/harness` | Codex (agent `.toml` source), OpenCode dev bundle | git checkout | Codex agent `.toml` files are **copied as regular files** from here into `~/.codex/agents/`; the Codex marketplace itself is git-sourced (`btspoony/mstar-harness`) |
| `~/.cursor/plugins/local/morning-star-harness` | Cursor global plugin | **git checkout (real dir)** | **Not** a symlink to `~/.mstar/harness`; `init` clones or `git pull`s here |
| `.cursor/plugins/morning-star-harness` | Cursor project plugin | **git checkout (real dir)** | untracked — `init` writes no ignore entry, add it yourself; same clone/pull behavior as global |

`init --target cursor` maintains **two** checkouts: `~/.mstar/harness` (shared with Codex) and the Cursor plugin path (independent clone, kept in sync via `git pull` on each init).

**Maintainers** editing this repository in a separate workspace should refresh the Cursor plugin checkout after merging:

```bash
cd ~/.cursor/plugins/local/morning-star-harness && git pull --ff-only
```

Or re-run `npx @mstar-harness/cli init --target cursor --scope global`.

## Installing the MCP tools

CLI-First is the default: `init`/`setup` and every default host plugin package expose **0 MCP tools** and ship no `mcp.json`/`mcpServers` wiring. Opt in explicitly with `npx @mstar-harness/cli init --with-mcp` (optional `--mcp-profile runtime|full`, default `runtime`), which writes the host-specific launch config at the plugin release `npx -y @mstar-harness/cli@<version> mcp`. The published bin is a Node-shebang entry, so the runner executes it on the Node already on PATH and needs **the Node floor declared in `packages/cli/package.json#engines`** ([Prerequisites](#prerequisites)). `mstar mcp` remains directly available on demand regardless of install flags.

| Host | Native install | Opt-in `--with-mcp` MCP configuration |
|------|----------------|---------------------------------------|
| omp | `omp plugin install @mstar-harness/omp` (or `npx @mstar-harness/cli init --target omp --scope global`) | `~/.omp/mcp.json` written by `--with-mcp`, running `npx` with args `["-y", "@mstar-harness/cli@<version>", "mcp", "--trust-caller-session-id"]`. |
| OpenCode | Install `@mstar-harness/opencode-v2` using the OpenCode plugin entry in `opencode.json` (see [OpenCode manual install](#opencode)). | `--with-mcp` merges `mcp.servers["morning-star"]` into `opencode.json` with args `["npx","-y","@mstar-harness/cli@<version>","mcp"]`. Custom launchers, unrelated servers and other `mcp` keys are preserved. |
| dsh | `dsh plugin --profile web add @mstar-harness/dsh` (or `npx @mstar-harness/cli init --target dsh`). The optional `dsh-llm-fallbacks` plugin is separate. | `--with-mcp` writes a profile-layer `cordis.patch.yml` row (`mstar-mcp`, server name `mstar`) launching `npx -y @mstar-harness/cli@<version> mcp` through the `@deepseek-ai/dsh-mcp-client` bridge plugin; install that bridge in the profile (`dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`). |
| Cursor | Install the Morning Star plugin (see [Cursor](#cursor)). | `--with-mcp` writes `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project) with `command: "npx"` and args `["-y", "@mstar-harness/cli@<version>", "mcp"]`. |
| Codex | `codex plugin marketplace add btspoony/mstar-harness --ref main`, then `codex plugin add morning-star-harness@mstar-repo` (or use `init --target codex`). | `--with-mcp` writes `[mcp_servers.mstar]` in `~/.codex/config.toml`. |
| Kimi | Kimi TUI: `/plugins install https://github.com/btspoony/mstar-harness`, then `/plugins reload`. | `--with-mcp` writes `~/.kimi-code/mcp.json` with `command: "npx"` and args `["-y", "@mstar-harness/cli@<version>", "mcp"]`. |
| StepCode | `/plugin marketplace add btspoony/mstar-harness`, then `/plugin install morning-star-harness`; restart StepCode. | No default MCP wiring ships; add a standard stdio `morning-star` server (`npx @mstar-harness/cli mcp`) manually when opted in. |
| Devin | Web Customize > Plugins: add `btspoony/mstar-harness`, or `devin plugins install btspoony/mstar-harness`. | Plugin manifest ships no `mcpServers`; add a standard stdio `morning-star` server (`npx @mstar-harness/cli mcp`) when opted in. |
| ZCode | Install **morning-star-harness** from the `mstar-local` marketplace (see [ZCode](#zcode)). | `--with-mcp` writes `~/.zcode/config.json` with `command: "npx"` and args `["-y", "@mstar-harness/cli@<version>", "mcp"]`. |
| Qoder | Install the ZIP as described in [Qoder](#qoder). | The ZIP ships no MCP configuration; add a standard stdio `morning-star` server (`npx @mstar-harness/cli mcp`) when opted in. |
| Antigravity CLI (`agy`) | `agy plugin install https://github.com/btspoony/mstar-harness` (or `npx @mstar-harness/cli init --target agy`). | `--with-mcp` writes `~/.gemini/config/mcp_config.json`; alternatively `agy mcp add morning-star npx -y @mstar-harness/cli mcp`. |
| Claude Code | `/plugin marketplace add btspoony/mstar-harness`, then `/plugin install morning-star-harness@mstar-local` | Manual stdio config (`npx @mstar-harness/cli mcp`); `.claude-plugin/plugin.json` bundles `skills/`, `commands/`, and `agents/` only. |

There is no separate MCP package, committed per-host stdio bundle, or native bridge.

**Tool profiles.** `mstar mcp --profile <runtime|full>` selects which command ids the connection publishes; the default is `runtime`. The runtime profile publishes the core control-plane families — `status`, `run`, `planboard`, `verify`, `view` and `schema` — as `mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view` and `mstar_schema` (`mstar_store` is not published). `run.status` is already part of the runtime `mstar_run` tool (`RUNTIME_TOOL_PROFILE`). `--profile full` publishes every other MCP command family and the maintenance actions, including `lint`, `design-md.init-skill` (`design-md.*`), `issue.*`, `review.*`, `pr.*`, `issue-sync.*` and `artifact.*`; the CLI command surface is unchanged on both profiles. `--with-mcp --mcp-profile full` writes the launcher with the `--profile full` tail. No runtime-family action is `profile-hidden` today; the `<id>.profile-hidden` refusal remains the contract for any future runtime-family action withheld from the default profile. A family whose members are all full-profile only publishes no runtime tool, so its tool name (`mstar_lint`, `mstar_issue`, etc.) reaches the unknown-tool error naming `mstar mcp --profile full`. CLI-only `store.*`, `view.decide` and `skill-draft.*` commands stay CLI-only on both profiles: no mstar_store or mstar_skill_draft tool is published, `view.decide` is omitted from `mstar_view` (an explicit `decide` action refuses `view.decide.cli-only` with CLI recovery), and `mstar schema --family <name>` lists the contracts. For OpenCode, edit `mcp.servers["morning-star"].command` in `opencode.json` — rerunning `mstar init --target opencode` refreshes only the pinned CLI spec and keeps any appended tail, so the reconnect survives a plugin upgrade. A host's own native tools are unaffected by this flag.

The MCP context contract is host-neutral: optional `host` selects context validated against existing supported-host definitions; it is not a role or authority grant. `sessionId` denotes the main conversation session. The interface neither requires nor provides per-call child-agent attribution; file-native run-ledger ownership, path, Git landing-proof, and issue/milestone revision CAS checks remain authoritative.

Use `npx @mstar-harness/cli doctor --target <opencode|cursor|codex|zcode|omp|dsh|kimi|agy>` to inspect the selected target (Codex and `agy` also support `--scope <global|project>`). **Aligned** means the host's MCP config launches the CLI subcommand with the expected arguments; **mismatch** means those launch settings or the detected runtime (Node.js floor) differ; **unavailable** means the MCP config is missing or unreadable. Doctor does not spawn the MCP server, open the collaboration database, refresh an installed plugin, or prove that the host loaded it.
OpenCode's installer writes the server definition into `opencode.json` (`mcp.servers`); DSH's shipped bundle patch carries no MCP row, and DSH's opt-in row is written by `init --target dsh --with-mcp` into the profile-layer `cordis.patch.yml`, loading through the `@deepseek-ai/dsh-mcp-client` bridge plugin (which must also be installed in the profile). JSON-backed host configs use host-native shapes.

The `drt` **direct entry** is skill-only, so its per-host surface is the same plugin/agent install listed above. Assert it with `npx @mstar-harness/cli roles direct --role <id> --host <host>` (resolves that host's corpus and closure) and `npx @mstar-harness/cli host skill-root --host <host> --skill drt` (resolves the skill root). Host runtime floors are not repeated here: the Node floor is the [prerequisite](#prerequisites), and each host plugin's own minimum host version lives in its manifest — `packages/omp/package.json` (`peerDependencies` for `@oh-my-pi/pi-coding-agent`), `packages/opencode-v2/package.json` (the `@opencode/plugin` pin), `packages/dsh/package.json` (`peerDependencies` for the `@deepseek-ai/*` hosts). A non-interactive session (`omp -p`, `opencode run`, `codex exec`) loads that same installed surface; these commands assert the installed bytes and resolvers, not the host's print-mode runtime.

Development evidence is the targeted unit/component/integration evidence for the CLI server and host config. Installed-host, browser, device, and live-service verification is a separate authorized activity, not a development acceptance gate; these instructions do not claim such a run.

## Manual install

Use when you cannot run the CLI or need to mirror the same layout by hand.

Supported targets: `opencode`, `cursor`, `codex`, `zcode`, `omp`, `dsh` (via the two `dsh plugin --profile web add` commands — see [dsh](#dsh) above), `agy`. Kimi uses Kimi TUI `/plugins install` (see [Kimi](#kimi) above) and supports `doctor --target kimi`. StepCode, Devin, Qoder, and Claude Code use native plugin installation only (see [StepCode](#stepcode), [Devin](#devin), [Qoder](#qoder), and [Claude Code](#claude-code)); this CLI has no init or doctor target for them.

### OpenCode

Add to `opencode.json` (global or project):

```json
{
  "plugins": [
    "@mstar-harness/opencode-v2@latest"
  ]
}
```

Restart OpenCode.

The OpenCode plugin resolves **skills and agents only inside `@mstar-harness/opencode-v2`** (not `process.cwd()`). Published builds ship `harness-skills/`, `harness-agents/`, and `harness-commands/`. If you work from a **git checkout** of this repo, install at the repo root and run the root scripts **`opencode-v2:bundle-assets`** and **`dsh:bundle-assets`** once to populate those directories under `packages/opencode-v2/` (and the dsh mirrors); the repository's development toolchain for those scripts is named in [`AGENTS.md`](AGENTS.md).

Detailed OpenCode setup, migration, and troubleshooting: [`packages/opencode-v2/INSTALL.md`](packages/opencode-v2/INSTALL.md).

### Cursor

Recommended equivalent:

```bash
npx @mstar-harness/cli init --target cursor --scope global
```

Manual (same layout the CLI uses; **do not symlink** the Cursor plugin path):

```bash
git clone https://github.com/btspoony/mstar-harness.git ~/.mstar/harness
mkdir -p ~/.cursor/plugins/local
git clone https://github.com/btspoony/mstar-harness.git ~/.cursor/plugins/local/morning-star-harness
```

Restart Cursor or run **Developer: Reload Window**.

**Maintainers** (develop in a separate workspace; refresh after merge):

```bash
cd ~/.cursor/plugins/local/morning-star-harness && git pull --ff-only
# or
npx @mstar-harness/cli init --target cursor --scope global
```

### Codex

Register the repo marketplace directly:

```bash
codex plugin marketplace add btspoony/mstar-harness --ref main
codex plugin add morning-star-harness@mstar-repo
```

Install custom agents as regular files (also safely replaces legacy harness symlinks):

```bash
npx @mstar-harness/cli init --target codex --scope global
npx @mstar-harness/cli doctor --target codex --scope global
```

Migrating from the legacy personal marketplace: remove the `morning-star-harness` entry from `~/.agents/plugins/marketplace.json`, then install from the repo marketplace (`codex plugin remove morning-star-harness@personal` if previously installed).

Codex plugin source in this repository:

- Manifest: `.codex-plugin/plugin.json`
- Runtime skills: `skills/`
- Custom agents: `codex/agents/`
- Host adapter: **`mstar-host`** → `references/hosts/codex.md`

For project-local iteration skills, prefer `npx @mstar-harness/cli init --target codex --scope project` (see [Codex: project vs global scope](#codex-project-vs-global-scope)).

### Kimi

Install via Kimi TUI:

```text
/plugins install https://github.com/btspoony/mstar-harness
/plugins reload
```

Kimi plugin source in this repository:

- Manifest: `.kimi-plugin/plugin.json` (plugin root is repo root; paths `./skills/`, `./commands/`)
- Runtime skills: `skills/`
- Plugin commands: `commands/`
- Host adapter: **`mstar-host`** → `references/hosts/kimi.md`

### StepCode plugin assets

Install through [StepCode native installation](#stepcode). StepCode plugin source in this repository:

- Manifest: `step.plugin.json` (plugin root is repo root; path arrays for `./skills/`, `./agents/`, `./commands/`; no default MCP wiring)
- Marketplace: `.step-plugin/marketplace.json` (local source `.`)
- Skills: `skills/` → `/skill:<name>`; Layer 0 entries `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, `/skill:drt` (do not cold-start with `/skill:mstar-harness-core`)
- Commands: `commands/`
- Role shells: `agents/` (verify live subagent discovery before binding a role)
- Host adapter: **`mstar-host`** → `references/hosts/stepcode.md`

### Devin plugin assets

Install through [Devin native installation](#devin). Devin plugin source in this repository:

- Manifest: `.devin-plugin/plugin.json` (plugin root is repo root; skills `./skills/`, no default MCP wiring)
- Skills: `skills/` → `/morning-star-harness:<skill>`; Layer 0 entries `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`
- CLI/Desktop agents: shared `agents/*.md`; cloud uses separate child sessions
- Host adapter: **`mstar-host`** → `references/hosts/devin.md`
- No root `hooks.json` is shipped; `hooks/hooks.json` is not loaded by Devin.

### ZCode

The repo is directly discoverable: when ZCode refreshes a `github`-source marketplace it probes `.claude-plugin/marketplace.json` first (root `marketplace.json` as fallback), and this repo ships both. Adding the repo from **Plugin Management → marketplaces** is enough — no manual files needed.

To register it by hand (without the CLI) instead, create `~/.zcode/cli/plugins/marketplaces/mstar-local/marketplace.json`:

```json
{
  "name": "mstar-local",
  "plugins": [
    {
      "name": "morning-star-harness",
      "source": { "source": "github", "repo": "btspoony/mstar-harness", "ref": "main" },
      "displayName": "Morning Star Harness",
      "icon": "https://raw.githubusercontent.com/btspoony/mstar-harness/main/assets/icon.png",
      "description": "Multi-agent code harness framework with unified skills for OpenCode, Cursor, Codex, Kimi Code, and ZCode.",
      "category": "Productivity"
    }
  ]
}
```

Append the marketplace to `~/.zcode/cli/plugins/known_marketplaces.json` (`marketplaces[]`):

```json
{
  "id": "mstar-local",
  "source": { "source": "github", "repo": "btspoony/mstar-harness", "ref": "main" },
  "name": "mstar-local",
  "description": "Morning Star harness marketplace (GitHub source).",
  "addedAt": "1970-01-01T00:00:00.000Z",
  "pluginCount": 1,
  "lastUpdated": "1970-01-01T00:00:00.000Z"
}
```

Then in ZCode **Settings → Plugin Management → Discover** install **morning-star-harness**.

ZCode plugin source in this repository:

- Manifest: `.zcode-plugin/plugin.json` (plugin root is repo root; paths `./skills/`, `./commands/`, `./agents/`)
- Runtime skills: `skills/`
- Plugin commands: `commands/`
- Plugin agents: `agents/`
- Plugin hooks: `hooks/` (`hooks.json`, `session-context.mjs`, `git-guard.mjs`, `mstar-write-gate.mjs`, `mstar-verify-stop.mjs`; see [ZCode](#zcode) install section)
- Host adapter: **`mstar-host`** → `references/hosts/zcode.md`


### omp

User scope (the only scope omp has):

```bash
npx @mstar-harness/cli init --target omp --scope global
npx @mstar-harness/cli doctor --target omp
```

Or install/link directly with the omp CLI:

```bash
omp plugin install @mstar-harness/omp
# local checkout / maintainer link (needs a local build first):
# omp plugin link ~/.mstar/harness/packages/omp
#   (the linked tree needs its own build first — see packages/omp/README.md → Maintainers / local checkouts)
omp plugin list
```

Creating a project scope is refused before anything is touched (omp has one user-wide root); the commands above are the only scope omp supports.

**Notes:**

- Plugin package name in `omp plugin list` is root **`morning-star`** (`package.json` name); display name remains **morning-star-harness**.
- Skills/commands are discovered from the linked/installed package root (`skills/`, `commands/`).
- Enter via `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt`. The direct entries are the 12 filename-based `/amazing-*` and `/codebase-*` commands.
- Host adapter: **`mstar-host`** → `references/hosts/omp.md` (`skill://mstar-host/references/hosts/omp.md`).

omp plugin source in this repository:

- Markers: `.omp-plugin/plugin.json`, `.claude-plugin/plugin.json` (Claude-compatible discovery)
- Runtime skills: `skills/`
- Plugin commands: `commands/`
- Plugin agents: `agents/` (discovered into live `task.agent` after install/link + reload; prefer `agent: "<role-id>"`, keep C5b skill load — see `omp.md` C5/C5b)

### Agent Plugins (generic)

Install this repo as a portable [Agent Plugins v1](https://agent-plugins.org) package (no host-specific glue):

```bash
git clone https://github.com/btspoony/mstar-harness.git ~/.mstar/harness
```

Point any Agent Plugins v1 conformant client at that directory: root `plugin.json` is the portable manifest and `skills/` is the Agent Skills component. Validate:

```bash
npx @mstar-harness/cli host plugin --root ~/.mstar/harness
```

## Repo-local readiness and Git hooks

`@mstar-harness/cli setup` is the installer-layer readiness and Git hook entry of `@mstar-harness/cli`, outside the canonical command registry (`schema` does not list it). Run the `setup` verb of that package's CLI through `npx` or an installed binary, and read `@mstar-harness/cli setup --help` as its flag authority. It never writes global host configuration and never writes global Git config: the only Git config it changes is the repository-local `core.hooksPath`.

### Readiness report and flags

Every run that reaches the readiness report prints one JSON readiness report with `level`, `ready`, `repoRoot`, `mcp` (`enabled` and `profile`), `hosts` (detected host list and per-host detection records), `hooks` (hook status plus the action taken), `skills` (`level` and the sorted `exposed` skill names for that level), and a `checks` array whose entries carry `status` (`pass`, `fail`, or `missing`), `detail`, and `nextStep`. The checks cover:

- **Git root** (`git-root`): resolves the repository root with Git. Outside a Git repository, readiness is not complete and the remaining repository checks report `missing` with creation steps.
- **Detected hosts** (`hosts`): probes host binaries and host markers in the repository and home directory. Under `--level full` (the default) an extra `host` check also requires at least one supported host to be detected for `ready` to be `true`; under explicit `--level core` detection is reported without gating readiness on it.
- **Harness files** (`mstar-dir`, `mstarc`): checks that `.mstar/` is a directory and `.mstarc` is a regular file.
- **Ignore coverage** (`gitignore-mstar`): checks Git's effective ignore rules with `git check-ignore` so `.mstar/` and its contents (including negation-pattern probes) are ignored, naming an uncovered probe when coverage fails.
- **Hook state** (`git-hooks`): checks that `core.hooksPath` resolves to `.mstar/hooks` and that both `pre-commit` and `pre-push` are present and executable, reporting the `core.hooksPath` value and its source (`local`, `global`, or unset).

By default, running `@mstar-harness/cli setup` without flags installs the Git hooks into `.mstar/hooks/` (unless a check or `--no-hooks` flag suppresses writes). Flags:

| Flag | Behavior |
| --- | --- |
| `--level full\|core` | Readiness and skill-report level, default `full`. Selects all catalog skills or the pure-method `core` skills (6 method-core + 9 companion) in `skills.exposed`; `full` also adds the supported-host readiness check. It does not change which skills a host loads. Invalid values exit with code `2`. |
| `--with-mcp` | Reports MCP opt-in as enabled in the `mcp` check (default off, 0 MCP tools). |
| `--mcp-profile runtime\|full` | MCP tool profile reported for `--with-mcp` (default `runtime`); refused without `--with-mcp`. |
| `--hooks` | Install the repo-local Git hooks into `.mstar/hooks` (already the default write behavior). |
| `--no-hooks` | Do not install or change Git hooks. Report readiness and current hook status only. |
| `--check` | Read-only readiness and hook status check. Writes no hooks and changes no Git config; emits deterministic JSON and exits `1` when `ready` is `false` or a hook error occurred. |
| `--ci` | Read-only CI readiness check with the same write-free and exit-`1` behavior as `--check`. |
| `--dry-run` | Preview install or uninstall hook actions (`would-install` / `would-uninstall`) and readiness without writing hooks or Git config. Exits `0` unless a hook preview error occurred, unless combined with `--check` or `--ci`. |
| `--uninstall-hooks` | Remove mstar-owned hook scripts and the hook state file from `.mstar/hooks/`, then restore the previous repo-local `core.hooksPath` or unset the repo-local override so an earlier global or default hooks directory applies again. Leave unowned files alone. |

Real hook install and uninstall failures (without `--dry-run`, `--check`, or `--ci`) throw instead of setting `hooks.error`. The CLI prints `Setup failed: <message>` to stderr and exits with code `1`, with no JSON readiness report on stdout. Only `--dry-run` and the read-only `--check` and `--ci` paths catch hook errors into `hooks.error` in the JSON report. A report with `hooks.error` exits `1`; `--check` and `--ci` also exit `1` when `ready` is `false`.

### Git hooks behavior, chaining, and escapes

Hooks are host-agnostic POSIX shell scripts: Git runs them on `git commit` and `git push` regardless of which agent host (if any) drives the repository. Install writes executable `pre-commit` and `pre-push` scripts into `.mstar/hooks/` for every worktree of the repository and sets repository-local `core.hooksPath` to `.mstar/hooks`. Symlinked hook directories, state files, and script destinations are refused rather than followed on install and uninstall. `--uninstall-hooks` refuses when global `core.hooksPath` resolves to `.mstar/hooks` because uninstall never modifies global Git config. Install records and chains a custom global `core.hooksPath` instead of refusing it.

- **`pre-commit`** blocks two classes and prints a recovery line for each refusal:
  - A commit directly on the default branch (branch of `refs/remotes/origin/HEAD` when set, else `main` if current or present, else `master` if current or present, else `main`). Override for one commit with `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`.
  - Staged changes to a locked path from `MSTAR_LOCKED_PATHS` (comma, space, or colon separated) or `.mstar/locked-paths.json`, and staged changes to `.mstar/locked-paths.json` itself (tamper-lock self-protection). Entries covered by a valid `unlocked_records` record in the manifest pass; an invalid working-tree manifest schema fails closed and tells you to repair it. Recovery suggests unstaging (`git restore --staged <path>`), `mstar verify unlock-tests --paths <path> --reason "<why>"` for manifest-listed paths, or bypassing with `MSTAR_GIT_HOOKS=off`.
- **`pre-push`** blocks pushes to the default branch (updates to `refs/heads/<default>` read from standard input, or a direct push from the default branch when stdin is empty), covering direct and force pushes. It prints the feature-branch recovery and allows a one-off override with `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1`.
- **Chaining, never overwriting.** Existing hooks are chained through the state file `.mstar/hooks/.mstar-hooks-state.json`. The previous hooks directory is the former `core.hooksPath` value (local or effective global) or, when none is set, `git rev-parse --git-path hooks` if that directory holds hooks. After mstar's checks pass, an executable chained `pre-commit` or `pre-push` runs with its original arguments (`pre-push` also receives the push standard input), and its non-zero exit status fails the Git operation. Other hook names in the previous hooks directory get small forwarder scripts in `.mstar/hooks/` so Git still finds them under `core.hooksPath`.
- **Escapes.** Setting `MSTAR_GIT_HOOKS=off` skips the mstar checks in both `pre-commit` and `pre-push` for that command while still running chained hooks. `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1` and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` override only their named default-branch check.
- **Uninstall.** `@mstar-harness/cli setup --uninstall-hooks` deletes only the mstar-owned scripts, recorded forwarders, and state file (leaving files you added yourself), then restores the saved repo-local `core.hooksPath` or unsets the repo-local override if the previous setting was global or unset. Uninstall is a no-op (`unchanged`) when mstar's hooks path is not configured and no owned files remain.

## Post-install

1. **Enter orchestration**
   - OpenCode: start with the `orchestrator` primary overlay (`packages/opencode-v2/agents/orchestrator.md`, `id: orchestrator`, `mode: primary`, loads `orche`; model override via `agents.orchestrator.model` in `opencode.json`). OpenCode-only — `pm`, `pm-iteration`, `mgr`, `drt` use `Build` + `/skill:<name>`.
   - Cursor / Codex: invoke the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill (skill entries, not slash commands).
   - Kimi: use `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt` (`orche` auto-loads on session start).
   - StepCode: use `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt`.
   - Devin: use `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`.
   - ZCode: use `/morning-star-harness:{orche,pm,pm-iteration,mgr}` or `/skill:drt` (no session auto-load).
   - Qoder: select `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`.
   - omp: use `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, or `/skill:drt` (no session auto-load).
   - dsh: invoke the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill.
   - Antigravity CLI (`agy`): invoke the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill (skill entries, not slash commands).
   - Claude Code: invoke the `orche`, `pm`, `pm-iteration`, `mgr`, or `drt` skill (plugin loading is unverified by mstar checks).

2. **Run an iteration** (see [README — Lead entries](README.md#delivery-lead-entries)) with the `pm-iteration` skill (`/skill:pm-iteration` where skills are slash-invoked)
   - **Deep / first iteration (default):** interactive Phase 1 direction lock (grill-me) → continues through execute, close and the delivery chain to Run Close Out; stop after Phase 1 when you choose and resume later through the same entry.
   - **Resume interrupted iteration:** invoke `pm-iteration` again; an active locked iteration resumes execute, close and the delivery chain.
   - **Fast autonomous loop:** invoke `pm-iteration` with an explicit autonomous opt-in or a `scale` (`S` / `M` / `L` / `XL`).

3. **One bounded unit instead of a lifecycle** (see [README — Direct entries](README.md#direct-entries)) — the `drt` skill entry, or an `/amazing-*` / `/codebase-*` command. Direct work finishes at a report or an AC evidence report: no plan row, no Done, no delivery chain. The entry contract — its mode and Boot order — is `mstar-harness-core` → `references/entry-contract.md`; argument forms are in [`docs/commands.md`](docs/commands.md).

4. **Project knowledge and decisions** — bootstrap or refresh knowledge via the `mstar-knowledge` skill (`references/project-knowledge-bootstrap.md`), not a separate install step. Opt into Decision OS and the fourth tracked corpus (`{DECISIONS_DIR}`) with `mstar harness init --decisions` (seeds the static `project-decision` router and `{DECISIONS_DIR}` starters), check them with `mstar lint --type decisions`, `mstar audit health`, and `mstar audit decision-eval`, and keep the root `AGENTS.md` project-skills index current with `mstar harness sync-agents --apply`. Repositories with a design surface can seed the `design-system` project skill with `mstar design-md init-skill`.

### Related CLI features

For feature-level commands routed through the CLI rather than the installer, see [`docs/commands.md`](docs/commands.md):

- **Artifact bundles:** `mstar-harness artifact pack` (also `verify` and `unpack` in that family) packs and verifies portable Artifact Bundles; flags and roles are in [`docs/commands.md`](docs/commands.md#portable-artifact-bundles-mstar-artifact).
- **Drift mining:** `mstar audit drift` runs the read-only drift miner over recorded harness signals; command reference lives in [`docs/commands.md`](docs/commands.md).
- **Skill drafts:** `mstar skill-draft generate` (plus CLI-only `promote`) creates and promotes human-reviewed `SKILL.md` drafts; flags are in [`docs/commands.md`](docs/commands.md#prompt-to-skill-drafts-mstar-skill-draft).
- **Issue sync:** `mstar issue-sync` (`pending`, `apply`, `ingest`) handles host-mediated GitHub or Linear synchronization; workflow and options are in [`docs/commands.md`](docs/commands.md#repository-provider-binding-and-issue-sync).
- **Decision OS:** `mstar harness init --decisions` seeds `{DECISIONS_DIR}` and the `project-decision` router; `mstar lint --type decisions`, `mstar audit health`, and `mstar audit decision-eval` (`init|lint|score`) validate, mine, and calibrate decisions.
- **Project skills and AGENTS.md index:** `mstar design-md init-skill` seeds `.agents/skills/design-system/SKILL.md`; `mstar harness sync-agents --apply` refreshes the root `AGENTS.md` `mstar:repo-skills` block.

### Default entries and session identity

Per-host default entries and session-identity declarations are governed by `mstar-dispatch-gates` (SSOT):

| Host | Default entry | How to declare session identity |
| --- | --- | --- |
| OpenCode | `orche` (primary overlay `orchestrator`) | `MSTAR_SESSION_IDENTITY` (or invoke the entry skill) |
| Kimi Code | `orche` (`sessionStart.skill`) | `MSTAR_SESSION_IDENTITY` (or invoke `/skill:<entry>`) |
| `dsh` | `pm` (root session default when unset) | `Config.dispatchBinding` (or `MSTAR_SESSION_IDENTITY`) |
| All other supported hosts | None (no auto-loaded default entry) | `MSTAR_SESSION_IDENTITY` (or invoke the entry skill explicitly) |

- **Environment declaration:** set `MSTAR_SESSION_IDENTITY` to `orche`, `mgr`, `pm`, `drt`, or `pm+orche` when launching a session. On `dsh`, an explicit `Config.dispatchBinding` takes precedence on root sessions (explicit `''` fails closed; authorized direct `mgr` child sessions always resolve to `mgr`).
- **Composite caller identity (`pm+orche`):** in environments without a separate `orche` orchestrator session, explicitly declare `MSTAR_SESSION_IDENTITY=pm+orche` (or `dsh` `Config.dispatchBinding: "pm+orche"`) to authorize `pm` to spawn `mgr`. `pm+orche` is a **caller identity only** — wire actors remain `pm | mgr | orche`.
- **Single source of truth:** see `skills/mstar-dispatch-gates/SKILL.md` for the full identity permission matrix, anti-recursion rules, and `dispatch.target.mgr-unauthorized` recovery.

## Plugin newer than CLI

If `doctor` reports a newer plugin, compare the installed version with the published CLI versions. `latest` can point to a different release, especially during alpha testing. Before crossing a major version, stop writers and take a verified recovery copy: follow the [combined-store preflight](docs/migration-5.0.md#before-you-start) for 3-series or 4-series, or [Upgrading from 5-series](#upgrading-from-5x) for 5-series.

- **Published version:** set `VERSION` to the exact plugin version and run `npm view "@mstar-harness/cli@$VERSION" version`. If it matches, run `npm i -g "@mstar-harness/cli@$VERSION"` or use `npx -y "@mstar-harness/cli@$VERSION"` without changing the global install.
- **Unpublished checkout:** from that same source tree, run `bun install --frozen-lockfile`, then `bun run engine:build && bun run cli:build`. Use `node packages/cli/dist/mstar-harness.js` for local CLI commands. This does not publish a package for `npx` or change the host's MCP launcher. To use the packaged launcher, install both halves at one published version using the host instructions above; for omp, set `VERSION` to that release and run `npx -y "@mstar-harness/cli@$VERSION" init --target omp --scope global --no-global-cli`.

Restart the host and run `doctor --target <host>` with the matching CLI and the installed scope.

<a id="upgrading-from-3x"></a>
## Upgrading from the 3-series

4-series removes the **plan-PM product route** and replaces it with the ordinary workflow-coordinator route. Two operator habits change:

- **One workflow coordinator drives every row.** The selected workflow's primary coordinator advances each row through the ordinary `prepare`, `progress`, `issue-add` / `issue-close` and direct `complete` operations. Per-plan PM sessions, roles, claims and bindings, sealed Assignment admission, and the handoff / accept / return / integration-start / integration-accept / reconcile / repair / release protocols are gone — there is no alias and no relocated transfer sequence. Coordinator bootstrap/resume and explicit recovery of a stopped workflow coordinator remain.
- **Resuming an iteration is a skill entry, not a command.** `pm-iteration` resumes an active locked iteration through execute, close and the delivery chain; there is no `/iteration-drive` alias and no whole-iteration argument form. Select the workflow explicitly when the context is ambiguous.

**Re-install both halves — the CLI and each host plugin upgrade independently, and version drift is the known failure mode.** `init` is an *installer*, not an upgrader: it reuses the shared checkout at `~/.mstar/harness` when it is valid and skips a marketplace that is already configured, so a 3-series plugin source stays installed until you move it explicitly. Update the CLI, then move each host's own copy:

| Host | What still holds the 3-series copy | Refresh |
| --- | --- | --- |
| CLI | the global npm install | `npm i -g @mstar-harness/cli@latest` (or keep using `npx`, which resolves the registry on every run but may serve a cached older resolution — `init` reports that skew, and `@latest` forces the current release) |
| CLI (version `init` leaves) | — | `init` installs `@mstar-harness/cli` globally at the version the run targeted: the published `latest` when it is newer than the running CLI, otherwise the running version |
| Cursor | the plugin checkout at `~/.cursor/plugins/local/morning-star-harness` (global) or `.cursor/plugins/morning-star-harness` (project) | re-run `npx @mstar-harness/cli init --target cursor --scope <global\|project>` — its adapter `git pull --ff-only`s that checkout — or pull it yourself: `git -C <checkout> pull --ff-only` |
| Codex | the shared `~/.mstar/harness` checkout (the agent `.toml` source, which `init` does **not** pull) and codex's own marketplace snapshot | `git -C ~/.mstar/harness pull --ff-only`, then `codex plugin marketplace upgrade`, then `codex plugin add morning-star-harness@mstar-repo`, then re-run `npx @mstar-harness/cli init --target codex --scope <global\|project>` to re-copy the agent files — re-running `init` alone keeps the old sources ([Codex: agent files](#codex-agent-files)) |
| ZCode | the plugin copy installed from the `mstar-local` marketplace (a 3-series snapshot) | re-run `npx @mstar-harness/cli init --target zcode` to rewrite the marketplace catalogs, then reinstall **morning-star-harness** in ZCode (**Settings → Plugin Management → Discover**); ZCode refreshes a `github`-source marketplace itself |
| omp | published `@mstar-harness/omp` package (replaces a maintainer link) | run `npx -y @mstar-harness/cli@latest init --target omp --scope global`, then restart omp |
| OpenCode | versioned plugin entry (MCP is opt-in via `--with-mcp`) | run `npx -y @mstar-harness/cli@latest init --target opencode` in the installed scope, then restart OpenCode |
| dsh | the profile row installed at the 3-series version | re-run `npx @mstar-harness/cli init --target dsh`: the adapter now pins both rows to the version the run selected and re-adds a row whose installed version differs, so the 3-series row is realigned instead of reported `skipped-existing`. To do it by hand: `dsh plugin --profile web add @mstar-harness/dsh@<selected version>`, and the same for `dsh-llm-fallbacks@<pinned>` if that row has drifted |
| Kimi | the managed copy under `$KIMI_CODE_HOME/plugins/managed/` | in the Kimi TUI: `/plugins install https://github.com/btspoony/mstar-harness`, then `/plugins reload` |
| Antigravity CLI (`agy`) | `~/.gemini/config/plugins/morning-star-harness` | `npx @mstar-harness/cli init --target agy --scope <global\|project>` (or `agy plugin install https://github.com/btspoony/mstar-harness`), then start a new `agy` session |

Check the result with `npx @mstar-harness/cli doctor --target <host>` (per-host scope flags in the sections above), then restart or reload the host — a running host keeps the code it loaded.

An existing `{HARNESS_DIR}/store.db` from 3-series or 4-series does not come forward through `store upgrade`: on the current CLI that verb is the collaboration lane's schema ladder, and it never imports, restores or upgrades execution state — the 4-series import it once performed is gone. The store's issues, milestones and projects are handed on by the reviewed cutover below, and a store the current CLI refuses with `store.schema-unsupported` (an earlier generation, such as schema 18) needs the published bridge line first: [Bridge from a legacy combined store](docs/migration-5.0.md#bridge-from-a-legacy-combined-store) names the compatible releases, the preflight, and the order of adopt, upgrade, move-aside and `store init`. Execution state is not carried; recover work items from Git and collaboration ([Commands reference](docs/commands.md)).

The complete list of 4-series entry changes is the release's entry in [CHANGELOG.md](CHANGELOG.md) (Chinese summary: [CHANGELOG_CN.md](CHANGELOG_CN.md)).

<a id="upgrading-from-4x"></a>
## Upgrading from the 4-series

5.0 moves issues, findings, projects, roadmaps, milestones, and portable catalog identity out of `{HARNESS_DIR}/store.db` into one user-level database per repository, and adds `[collaboration]` mode selection in `.mstarc` (an absent mode selects `local`; `mirror` and `remote` are declared). The move is a reviewed cutover — `store upgrade`, then `store collaboration plan`, `apply`, and `activate` with the operator's stop attestation — not an ordinary upgrade, and a combined store refuses runtime collaboration traffic until it runs. The last released 4.9-series CLI cannot read a cut-over repository's collaboration data: install and reload the 5.0 CLI before you activate.

A combined store at an earlier generation (the last 4.9-series CLI refuses it only after the fence; the current CLI refuses it before) is not published by this build at all. Use the published 5.0 bridge line named in [the migration record](docs/migration-5.0.md) for the upgrade and the cutover, then this build to adopt and upgrade the lane with `mstar store collaboration adopt` and `mstar store upgrade --operator <name>` when no file-era input remains. Leftover file-era inputs are never imported by the current build: bridge them on the 5.0 release line or move them aside deliberately first. See [the 6.0 migration guide](docs/migration-6.0.md) and [the versioned runbook](docs/migration-5.0.md#bridge-from-a-legacy-combined-store).

Step-by-step guide, including remote binding, rebind, backup and restore, and the recovery path for the refusal classes the migration can produce: [docs/migration-5.0.md](docs/migration-5.0.md).

<a id="upgrading-from-5x"></a>
## Upgrading from the 5-series

The 5-series → 6.0 breaking and behavioral changes and the upgrade path are consolidated in [`docs/migration-6.0.md`](docs/migration-6.0.md).

For a prerelease, use **one exact published version** instead of `latest` for the CLI and each plugin. After completing the shutdown and backup below, set `VERSION` to the desired release. For example, for omp:

```bash
npx -y "@mstar-harness/cli@$VERSION" init --target omp --scope global --no-global-cli
npx -y "@mstar-harness/cli@$VERSION" doctor --target omp
```

Restart the host. `--no-global-cli` leaves the global CLI untouched: keep using the explicit version for subsequent commands. For OpenCode, select the installed scope and generation, and update any custom MCP override yourself. Do not use a 5-series installer to select a prerelease.

6.0 removes the command ids the object-first cutover superseded; an old invocation is refused as an unknown command (exit `2`, `command.invalid-input`), and no alias keeps it working. Finish in-flight plans, iterations and sessions on the 5-series CLI before you update — continuing a row across the update is not verified by this release. Then stop every host session and take your own recovery copy of the control checkout's `{HARNESS_DIR}/store.db`: the consistent-copy rules, and the narrower scope of `store backup --out` (the verified image of one `ACTIVE` collaboration lane) with its `store collaboration restore`, are in [Backup and restore](docs/migration-5.0.md#backup-and-restore). Update the CLI, move each host's plugin copy with the per-host refresh in [Upgrading from 3-series](#upgrading-from-3x), then start the host again.

| Retired (5-series) | Current (6-series) |
| --- | --- |
| `harness scaffold` | `harness init` |
| `path resolve` / `path check` | `harness paths` / `harness paths --check` |
| `plan show` / `plan complete` / `plan bind` | `plan status` / `plan done` / `plan run` |
| `session recover` | `session run` |
| `workflow register` | `plan run` for one plan, `iteration run` for an iteration |
| `workflow phase` / `workflow execution-policy` | phase writes ride `iteration run --operation`; the policy is declared in the compass |
| `iteration register` / `iteration gate` / `iteration push-cadence` | `iteration run` / `iteration next` / `iteration push-check` |
| `pr-review <…>` | `review seats` / `run` / `prepare` / `size` / `tally` / `verify`, and `pr review post` to publish a prepared review |
| `audit scaffold` / `audit secret-scan` / `audit supply-chain` | `audit report` / `audit scan secret-scan` / `audit scan supply-chain` |
| `worktree check` | `worktree verify` |

The retired `status` backlog and archive routes have no replacement verb: issues and milestones are read and written through the `issue` and `milestone` families, and `mstar-harness schema --family <name>` prints any family's current actions.

Verify read-only before writing anything: `mstar-harness harness paths --check`, `plan status --plan <id>`, `workflow status --workflow <id>`, `iteration next --iteration <id>`, `doctor --target <host>`, and `schema --family <name>` or `schema --command <id>` for a family's current actions and fields. Keep the recovery copy until those reads answer for the rows you care about. If one of them refuses, stop there, capture the refusal with `mstar-harness harness report`, and restore your own copy with every writer stopped rather than editing the store by hand. A running host keeps the code it loaded until you restart it.

<a id="upgrading-from-6x"></a>
## Upgrading from the 6-series

7.0 is a clean cut across skills, review, MCP exposure, scoring, visual delivery, and execution state; the full change list and recovery steps are in [`docs/migration-7.0.md`](docs/migration-7.0.md). Before upgrading, finish or stop active sessions, keep a recovery copy of your collaboration lane (`mstar store backup --out <abs-manifest>`), and update the CLI and every host plugin to one exact published version.

- The execution-state `store.db` stack and the `plan`, `workflow`, `session`, `iteration`, `sdd`, and `persist` command families are retired with no aliases. Multi-track runs use file-native ledgers under `{HARNESS_DIR}/runs/<run-id>/` via `mstar run init|track|status|land|archive`; `mstar verify --run` replaces `--workflow`. Collaboration data in `collaboration.db` is preserved, but 6-series local and mirror lanes use schema `v13` while 7.0 declares `v14`: after installing 7.0, ordinary issue/milestone reads on an unupgraded `v13` lane fail closed with exit `1` and `collaboration.upgrade-required` until you run `mstar store upgrade --operator <name>` once. Remote-mode local databases are read-only observation caches: replace the binding through a reviewed `mstar store collaboration remote bind --harness <abs> --input <file|->` followed by a fresh observation (see [`docs/migration-7.0.md`](docs/migration-7.0.md)).
- `{HARNESS_DIR}/planboard.md` is managed by top-level `mstar planboard show|add|done|prune`; dated notes and `collaboration.db` form the other two tiers of the memory architecture.
- The legacy `qc-specialist` stack and its commands are retired. `mstar init` moves recognized retired Codex and Antigravity role shells to `.bak` files outside discovery; `mstar doctor` reports any remaining shell and names the matching `init` command. Remove custom copies yourself after reviewing them.
- The default `full` skill tier exposes every bundled skill, including `orche`, `pm`, `pm-iteration`, `mgr`, and the full topic corpus. Select `--level core` (omp's `skillTier` setting or `MSTAR_SKILL_LEVEL=core`; opencode-v2's `MSTAR_SKILL_LEVEL=core`) for the 15-skill core tier: six method-core skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, `drt`) plus the nine companion skills.
- Default installs expose 0 MCP tools. Opt in with `mstar init --with-mcp` (optional `--mcp-profile runtime|full`). The default MCP `runtime` profile publishes `status`, `run`, `planboard`, `verify`, `view`, and `schema`.
- The retired `design-md validate` subcommand is removed; use `mstar lint --type design-md <dir>` instead.
- Verify with `mstar doctor --target <host>` and inspect authored decisions with `mstar view decisions --pending --bundle <id>`.

## Report command

`mstar-harness harness report` generates an offline, redacted issue-report draft. It accepts only explicitly supplied report fields; it does not read credentials, environment variables, files, shell history, or transcripts, and it never submits the issue or makes a network request. Omitted narrative values appear as `absent`; unavailable observed versions appear as `unknown`. Review the generated draft yourself before using it.

CLI example (all values are synthetic):

```bash
mstar-harness harness report \
  --title "Synthetic example" \
  --command "mstar status" \
  --arguments '["--run","run-synthetic"]' \
  --expected "run is listed" \
  --actual "run is missing" \
  --stable-code "run.not-found" \
  --exit-status 1
```

The CLI prints a version-1 JSON envelope containing `issueUrl`, the review prompt, and `redactions` (field plus count). `--arguments` takes JSON string or string-array input; `--version-overrides` takes a JSON object. MCP exposes the same command as `mstar_harness` with `action: "report"`, with the same field names as an input object, for example:

```json
{
  "action": "report",
  "title": "Synthetic example",
  "command": "mstar status",
  "arguments": ["--run", "run-synthetic"],
  "expected": "run is listed",
  "actual": "run is missing",
  "stableCode": "run.not-found",
  "exitStatus": 1
}
```

Redaction uses a finite pattern set; its count is distinct matched line/type findings per field, not every occurrence, and is not a guarantee that every secret was removed. See [Runtime reference — Offline report draft](docs/runtime-reference.md#offline-report-draft) for the pattern categories and privacy details. These examples document the command contract, not an installed-host or live-service run.

## Further reading

- CLI reference: the **`mstar-use-cli`** skill (`skill://mstar-use-cli`)
- OpenCode package install: [`packages/opencode-v2/INSTALL.md`](packages/opencode-v2/INSTALL.md)
- User guide (narrative): [`README.md`](README.md) / [`README_CN.md`](README_CN.md)
- Migration guide (6-series → 7.0): [`docs/migration-7.0.md`](docs/migration-7.0.md)
- Migration guide (5-series → 6.0): [`docs/migration-6.0.md`](docs/migration-6.0.md)
- Migration guide (pre-5.0 cutover): [`docs/migration-5.0.md`](docs/migration-5.0.md)

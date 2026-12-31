# @mstar-harness/dsh

English | [中文](README.zh.md)

[Morning Star](https://github.com/btspoony/mstar-harness) as a first-class dsh (DeepSeek Harness) host — a cordis function plugin that mounts the mstar engine in-process, implements the engine `HostAdapter` (`host: 'dsh'`), guards runtime-owned database writes and retired coordination documents, blocks disallowed subagent dispatches when `Enforcement: hard` is on, lints `SKILL.md` writes under the mounted skill roots, mounts the mstar `skills/` mirror through the dsh skill-filesystem provider (single canonical mount), and appends a durable `mstar-engine` catalog row to every composed agent step.

The plugin's runtime requirement comes from the dsh host: the runtime that host provides must expose the native `node:sqlite` module for the collaboration lane (the capability the host gate requires). A Bun-hosted host is not version-gated — `engines.bun` in the workspace manifests declares the development toolchain — and the Node version floor declared in `packages/dsh/package.json#engines` applies to Node entrypoints only.

## Usage

### Install paths

The package ships as a workspace package (`workspaces: ["packages/*"]`) with the engine bundled into `dist/` at build time (`bun run build`; dist is gitignored). The install path is the **profile bundle**, added to the shipped `web` profile (`dsh --profile web`, `dsh web`) through the `dsh.bundle.patch` manifest. Default installs expose 0 MCP tools: the patch mounts no MCP server row. Opt in with `mstar init --target dsh --with-mcp` (optional `--mcp-profile runtime|full`), which writes a profile-layer `mstar-mcp` row.

**One-command CLI entry (recommended)** — `npx @mstar-harness/cli init --target dsh` installs the full capability in one go: it runs the two `dsh plugin --profile web add` installs below in order (the mstar bundle first, then `dsh-llm-fallbacks`), and `npx @mstar-harness/cli doctor --target dsh` reports each plugin row as `uninstalled` / `disabled` / `mounted` / `drifted`. `--no-fallbacks` skips the second row.

**(a) Registry install (published form)**

```sh
dsh plugin --profile web add @mstar-harness/dsh
```

**(b) Local checkout install (dev)**

```sh
cd <repo>/packages/dsh
bun run build
dsh plugin --profile web add .
```

**(c) Optional capability: `dsh-llm-fallbacks`** — the role-based subagent configuration capability is a separate plugin row:

```sh
dsh plugin --profile web add dsh-llm-fallbacks
```

The two-command install is the contract; folding a `dsh-llm-fallbacks` row into this bundle's patch is rejected because the loader has no insert-if-absent semantics.

### Headless profile (one-shot runs)

The plugin also mounts in the dsh **headless** profile (`dsh --profile headless "<task>"`):

```sh
dsh plugin --profile headless add @mstar-harness/dsh
```

Every plugin capability rides a `dsh-base` seam that headless inherits — status/dispatch/lease/worktree gates, the skill mount, the engine-status catalog, harness-rules system-prompt injection — so the harness is live in a one-shot run. Launch from the repo working directory. Headless caveats: one-shot turns do not await `run_in_background` children (dispatch seats foreground or collect background results before ending the turn); `ask_user_question` and approval prompts fail closed with no answerer, so run under an explicit permission preset; the browser client half is web-profile-only.

### Configuration

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `harnessDir` | `string` | the fixed engine root, `<git main worktree root>/.mstar` | Matching assertion only: a different root is refused. `harness_dir` and `MSTAR_HARNESS_DIR` are retired; legacy `.agents/` / `.plans/` / `plans/` candidates are never adopted. |
| `enforcement` | `'hard' \| 'soft'` | compass, else warn-only | Per-deployment override. Precedence: Config wins; else the Assignment's own `enforcement: hard` front matter flag (dispatch gate only); else the repo `.mstarc` `[config] enforcement`; else the iteration compass frontmatter; else warn-only. |
| `dispatchTools` | `string[]` | `['subagent', 'subagent_fork']` | Delegation tool names the dispatch gate matches. |
| `dispatchBinding` | `string` | unset — derived from the calling session | The dispatching agent's own harness role (the anti-recursion caller). A root session reads `MSTAR_SESSION_IDENTITY` when it names a Layer 0 or dispatch-caller identity (`orche`/`mgr`/`pm`/`drt`/`pm+orche`), else the coordinator seat `pm`. |
| `roleMap` | `Record<string, string>` | unset | mstar role id → dsh-llm-fallbacks role id (taxonomy bridge for logging only). |
| `rolePresets` | `Record<string, string>` | unset | mstar role id → deployed agent preset id selected on `startActivation`. |
| `roleGate` | `'off' \| 'warn' \| 'hard'` | `'hard'` | Dispatch-role normalization at the subagent start seam. |
| `skillRoots` | `string[]` | unset | Additional skill roots registered with the dsh skill-filesystem provider. |
| `bundledSkillDir` | `string` | packaged `harness-skills/` mirror | Bundled skill root registered with the dsh skill-filesystem provider (package-relative, scanned last). |
| `catalogTtlMs` | `number` | `60000` | Pre-step catalog cache refresh interval (ms): how often the per-workspace unified `mstar-engine` catalog row re-reads file-native run ledgers, the collaboration lane, the compass and the knowledge index. |
| `workflowGate` | `'off' \| 'warn' \| 'ask' \| 'hard'` | `'warn'` | Workflow/ralph gate mode (see Gates → Workflow / ralph gate). |
| `workflowNames` | `string[]` | unset | Workflow name allowlist (`meta.name` values treated as known). Recommended: `['mstar-audit-fanout', 'mstar-pr-seats', 'mstar-review-single']`. |

### What the plugin does when mounted

- **Status / authority gate** — `fs/write-intent` + `fs/edit-intent` listeners run the engine's shared `evaluateHostWriteGate`, which enforces four unconditional checks before retired-document validation: landed path symlink resolution (`write.symlink-resolution-refused`), tamper-lock (`write.tamper-lock` / `write.tamper-lock.manifest-invalid`, including manifest self-protection; recovery `mstar verify unlock-tests --paths <path> --reason "<why>"`), runtime-owned databases (`store.direct-write-refused`: `collaboration.db` and its sidecars anywhere; `store.db` and its sidecars at a harness root), and protected verification state (`write.verification-state-protected` for the default harness-root layout: `runs/<id>/ledger.json`, `evidence/<run>[/<plan>]/manifest.json`, and `evidence/<run>[/<plan>]/steering/*.md`; a custom `runs_dir` outside the harness root is not covered). Writes to retired coordination documents (`status.json`, run `snapshot.json`) validate their content and block under hard enforcement while soft mode logs a warning.
- **Dispatch gate** — a `tools/pre-execute` listener on the delegation tool(s) validates subagent Assignment text through the engine's single `composeDispatchGate` composition (field gate, anti-recursion precheck, default-branch gate) plus the dsh lease gate and worktree L1/L2 checks.
- **Skill-authoring lint** — `SKILL.md` writes under the configured skill roots run the engine skill-authoring lints (`lintFrontmatter` + `lintFiveQuestion`).
- **Seam lints** — `DESIGN.md` / review-report (`{REVIEW_DIR}` = `{HARNESS_DIR}/reviews/`) / knowledge-doc / roles-dir writes under the harness get their artifact-specific engine lints.
- **No native model-facing tools** — the plugin registers no `ctx.tools` tool. Runtime capabilities ride the opt-in MCP route, one folded tool per published command family with an `action` argument; on the default `runtime` profile the six control-plane family tools exist (`mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view`, `mstar_schema`). Other families appear only when the row adds `--profile full`. CLI-only commands (`store.*`, `view.decide`, `skill-draft.*`) never execute over MCP.
- **Bundled commands** — `ctx.commands` registrations for the shipped mstar commands from the packaged `harness-commands/` mirror; each declares a frontmatter `input` hint so the web client claims `/name ` and waits for follow-up args.
- **Pre-step catalog row** — an advisory `agent/pre-step` listener appends ONE unified `mstar-engine` catalog message carrying ONE delta line plus payload-only rollups (see § Engine-status catalog).
- **Sidebar panel** — a thin iframe shell mounting `mstar view serve --embed=sidebar` (see § Web client plugin).

### Enforcement semantics

Warn-only by default: gate violations log and emit advisory events (`mstar/status-gate`, `mstar/dispatch-gate`, `mstar/skill-lint`, seam advisories) and the action proceeds. `Enforcement: hard` — from the iteration compass frontmatter, the Assignment header, the repo `.mstarc` `[config] enforcement`, or the plugin Config (`enforcement: hard`) — escalates violations to a real veto/deny through the cordis refusal channels. Authority refusals (`store.direct-write-refused`, `write.symlink-resolution-refused`, `write.tamper-lock`, `write.tamper-lock.manifest-invalid`, `write.verification-state-protected`) refuse in both enforcement modes.

## Gates

### Status / authority gate

`fs/write-intent` + `fs/edit-intent` listeners (registered `prepend` so they run before dsh-fs-policy) call `evaluateHostWriteGate` over the resolved harness root. A blocked decision returns a `StatusVetoError` (thrown as a typed veto) carrying the refusal code and violations; non-authority content violations under hard enforcement surface as `mstar/status-gate` advisories with `hard: true, repair: true` when the on-disk document is already invalid (the repair escape: the content-blind intent seam cannot judge the incoming bytes). Unexpected internal errors degrade to allow with `degraded: true`.

### Dispatch gate

`tools/pre-execute` listener on the delegation tool(s): parses the payload's Assignment text and runs the engine's single dispatch-gate composition (`composeDispatchGate` — shape guard, `validateAssignmentFields`, `antiRecursionPrecheck`, default-branch gate, header-region enforcement) over the header region, plus the dsh-side worktree L1/L2 checks and the lease gate. The refusal channel is `PreToolDecision { kind: 'deny', reason }` returned without calling `next()`; warn mode logs, emits `mstar/dispatch-gate`, and delegates. Every delegation carrier is gated: the configured `dispatchTools` (`subagent` / `subagent_fork` by default) and the Agent Teams carriers (`team_task_create`, `team_task_update`, `send_message`).

### Lease gate

Writable Assignment dispatch with a resolved plan id compares the Assignment's worktree path and working branch to recorded row metadata; sdd dispatches missing from the run refuse `lease.dispatch.plan-not-found`, missing or unreadable authority surfaces `lease.dispatch.unverifiable` (advisory in warn, deny under hard), and mismatches refuse `lease.dispatch.worktree-mismatch` / `lease.dispatch.branch-mismatch`. Non-sdd dispatches skip rows whose status is not `InProgress`; read-only dispatches are skipped.

### Skill lint gate

`fs/write-intent` listener scoped to `SKILL.md` files under the configured skill roots runs `lintFrontmatter` + `lintFiveQuestion` on the pre-write on-disk document; violations are advisory in warn mode and repair-escape advisories in hard mode.

### Workflow / ralph gate

A `tools/pre-execute` branch gates `workflow` and `ralph` tool calls: `workflowGate` (`off` | `warn` | `ask` | `hard`) checks recorded writable scope (P-b), a `workflowNames` allowlist (P-a), and first-seen approval (P-c). Verdict rows (`ok` / `advisory` / `denied` / `ask`) are recorded in the file-native agent-flow ledger; malformed args pass through with one warn in every mode.

## LLM fallbacks integration

The optional `dsh-llm-fallbacks` plugin powers role-based subagent configuration (role seeds and the adoption advisory); role identity delivery itself rides the native subagent preset channel. The mstar plugin carries zero runtime or type references to the fallbacks package; the consumed service surface is mirrored by local structural types in `src/gates/fallbacks-structural.ts`.

- **Capability probe** — `fallbacksService(ctx)` reads the named service; `fallbacksMounted(ctx)` is the service-first loader-entries view. States: mounted, unmounted, disabled, HMR window.
- **Role identity delivery** — the plugin intercepts the `ctx.subagents` service read through the cordis `internal/get` waterfall and merges `spec.request.agentPreset` from `rolePresets` before the child is composed. An explicit role declaration in the Assignment header is normalized into the canonical `execute_as: <role>` front matter field before the merge (`roleGate`).
- **Role seeds + adoption advisory** — when fallbacks is mounted, the plugin declares the `mode: subagent` mstar role seeds (persona from the `harness-agents/` mirror description plus the mandatory-load guide line) and runs a warn-only advisory pass for missing roles, persona overrides, empty personas, legacy keys, and declare skips.

## Service, Host adapter, and Skills mount

`apply` constructs `ctx.dshMstar` (the composition/test façade) and `ctx.dshHostAdapter` (`host: 'dsh'`). The adapter routes through the same validation cores as the in-plugin gates: `beforeStatusWrite(path, doc)`, `beforeDispatch(assignment)`, and `beforeMerge(lease)`.

The mstar skills mount through the dsh skill-filesystem provider as a single canonical mount (`providerName: 'mstar'`, `includeDefaultRoots: false`). `bundledSkillDir` defaults to the package's own `harness-skills/` mirror — the complete repo-root `skills/` tree, with no `harness-skills-full/` split; all bundled skills are exposed by default (`full` tier), and the explicit `core` tier is opt-in. There is no `--level` filtering of the dsh mount: `init --target dsh --level core` records the selection in an `init` note only.

## Commands

The plugin registers the bundled mstar commands on `ctx.commands` from the packaged `harness-commands/` mirror (full set: [`docs/commands.md`](../../docs/commands.md)). Each registration reads the command's `name`/`description`/`input` frontmatter; a declared `input` hint is advertised as `input.hint`, so the menu pick inserts `/name ` into the composer and waits for follow-up args.

## Workflow scripts

The three read-only fan-out scripts the model hands to the dsh `workflow` tool live in `workflows/` as plain, package-relative JavaScript — not TypeScript and with no `export const meta` statement. `scripts/dsh-workflow-files-contract.test.ts` checks the delivery surface: every shipped body parses, `package.json` ships the `workflows` directory, and [`workflows/README.md`](workflows/README.md)'s `meta` identities and `**File**` anchors name exactly the files on disk.

| File | Purpose | Required `args` |
| --- | --- | --- |
| `workflows/mstar-audit-fanout.js` | Codebase audit: one read-only seat per category, batched to the 8-seat subagent pool | `repo`, `auditRef`, `recon` (+ optional `categories`, default all nine) |
| `workflows/mstar-pr-seats.js` | PR review seats: 2-3 domain seats plus an optional cross-domain security seat, findings only | `worktree`, `target`, `diffBase`, `auditRef`, `budgetLine`, `domains` (2–3 labels) (+ `security`, `diffFile`) |
| `workflows/mstar-review-single.js` | One fresh-context SDD task reviewer; reviewers take no seat of their own | `planId`, `taskId`, `reviewCwd`, `branch`, `briefPath`, `implementerReport`, `diffFile`, `diffBase`, `diffHead`, `globalConstraints` |

## Shared MCP connection (declared control root)

When opted in, one profile-layer `mstar-mcp` row is the whole MCP channel for the host (the shipped bundle patch carries none): the plugin registers no MCP client of its own, and a subagent shares the one connection its parent already has.

**Tool profile: default `runtime` vs `--profile full`.** The opt-in `mstar-mcp` row launches `mcp` with `--trust-caller-session-id` and without `--profile`, so it serves the `runtime` profile: six family tools (`mcp__mstar__mstar_status`, `mcp__mstar__mstar_run`, `mcp__mstar__mstar_planboard`, `mcp__mstar__mstar_verify`, `mcp__mstar__mstar_view`, `mcp__mstar__mstar_schema`). Maintenance and non-runtime families (`issue`, `issue-sync`, `milestone`, `review`, `audit`, `artifact`, `pr`, `worktree`, `roles`, `host`, `harness`, `design-md`, plus `lint` and `doctor`) are full-profile only; add `--profile full` to the row's `config.args` to publish them.

**The control root is declared, never inferred.** It resolves from the call's declared `harness` field; a null root applies only to root-free commands (`schema`, `harness.paths`, `host.*`, `doctor`, read-only validators); otherwise the call refuses `mcp.control-root-unresolved` with the recovery to pass the control harness dir. The root selector a command declares is required on every tool whose root is not otherwise fixed.

**Connection identity.** The shared connection carries none; the per-call `sessionId` selector is published only on a connection launched with `mstar mcp --trust-caller-session-id`. A connection without it refuses a supplied id with `mcp.caller-identity-unavailable`.

**Leaf seat guard.** `packages/commands/src/coordinator-seat.ts` is the single seat rule mirrored by this host's `tools/pre-execute` guard. `SEAT_ACTIONS` declares `verify.resolve-memo`, `verify.unlock-tests`, `run.archive`, and `view.decide` (with an empty `SEAT_FAMILIES`), so a leaf seat is denied for those actions across the CLI (`verify.leaf-seat-forbidden`, `run.leaf-seat-forbidden`, `view.leaf-seat-forbidden`), the MCP `--seat leaf` guard (`<command>.leaf-seat`), and this host's guard (`leaf-seat.coordinator-action`); any future coordinator-only command declared there is refused automatically.

## Engine seam mapping

| Engine module | dsh seam | Status |
|---|---|---|
| core (applyEnforcement, GateResult/Severity) | cross-cutting veto/reject | delivered |
| path (resolveHarnessDir) | harness-dir probing + runtime-database / retired-document target matching | delivered |
| status (validateStatusWriteDoc, evaluateHostWriteGate) | `fs/write-intent` + `fs/edit-intent` on retired coordination documents, tamper-locked paths, authority databases, and protected verification state | delivered |
| dispatch (composeDispatchGate, parseAssignmentFields) | `tools/pre-execute` on the delegation tools; lease and worktree L1/L2 checks | delivered |
| host (resolveSkillRoot, HostAdapter) | engine host detection row + plugin adapter (`host: 'dsh'`) | delivered |
| skill-authoring (lintFrontmatter, lintFiveQuestion) | skill-filesystem roots + `fs/write-intent` on SKILL.md | delivered |
| run/verify | file-native run ledgers under `{RUNS_DIR}` and verification evidence under `{HARNESS_DIR}/evidence/` | delivered |
| design-md / audit / knowledge / roles | `fs/write-intent` seams | delivered |

## Engine-status catalog

An advisory `agent/pre-step` waterfall listener appends ONE `mstar-engine` catalog MessageSource when the row is emitted — the producer-owned kind, exactly `{ kind: 'mstar-engine', form: 'catalog' }`: the model-visible `<mstar_engine_status>` block is a projection of the payload and renders one delta line carrying the selected lifecycle facts, with rollups (open items, branch policy, plan row scopes, knowledge digest, compass direction, agent-flow ledger) kept payload-only. Emission is change-driven per session+workspace: first emission, then only when the rendered row or panel-relevant payload changes. A workspace with no resolved `{HARNESS_DIR}` emits no row.

## Agent-flow ledger

Host state is file-native: session bindings and status emissions live in `{HARNESS_DIR}/evidence/dsh-state.json`; agent-flow events, accepted source identities, scan bounds and workflow rows live per run under `{RUNS_DIR}/<run-id>/agent-flow.jsonl` and `{RUNS_DIR}/<run-id>/dsh-scan-bounds.json`. Writes are atomic tmp+rename with a lock file; reads are fail-soft so a damaged file degrades instead of breaking a gate. Dispatch and settle evidence is advisory and try/catch-contained: an unavailable ledger never blocks a dispatch or settle.

- **Recording point** — `DshHostAdapter.dispatchGate` records every Assignment-shaped dispatch that reaches the gate (`ok` / `advisory` / `denied`); non-Assignment text stays silent.
- **Record identity** — verified native workflow events retain `{sessionId, streamId, seq}` and `wfe1:<kind>:<sessionId>:<streamId>:<seq>`; live tool-call rows may carry `wfc1:<sessionId>:<callId>:<kind>`.
- **Dispatch / settle** — one row per Assignment-shaped dispatch; settle pairs a foreground call in `tools/post-execute` or a background `jobId` through the jobs registry; a `subagent-link` row records observed child session identity without fabricating completion.
- **Workflow rows** — `workflow-run`, `workflow-agent`, `workflow-run-end` and `workflow-verdict` rows come from verified `tool-workflow/*` events and the workflow gate; panel windows are bounded read projections.

## Web client plugin (workflow panel)

The package ships a browser client half for the dsh **web** profile, discovered automatically on the `mstar` bundle row (`package.json` `dsh.client` + `exports["./client"]` → `dist/client.js`). The client registers a right-Sidebar page tab type (`ctx.sidebarRightTabs.register`) whose body is a thin iframe shell around `mstar view serve --embed=sidebar`: the shell asks the host `/api` gateway for the mount URL through `mstar/viewMount` (`{ sessionId, cwd, origin, theme, lang }`), the host `MstarViewMountGateway` resolves the session workspace server-side, validates `cwd` and `origin`, and starts or reuses a loopback `startView` listener. The ready state renders `<iframe data-ms-embed="sidebar">` with host theme and lang query parameters plus a one-click full-page link (`?full=1`); a refusal renders an explicit recovery card with the manual `mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang>` hint. The client bundle carries no graph library and no `import.meta`.

## Development

From `packages/dsh`:

```sh
bun test --coverage
bunx tsc --noEmit
bun run build
```

The build bundles `src/` into `dist/` (engine inlined; `@deepseek-ai/*` runtime seams external), builds `dist/client.js` through `packages/dsh/scripts/build-client-bundle.ts`, and emits declarations. `harness-skills/` and `harness-commands/` are synced by `bundle-assets` at build time (gitignored).

## Known Limitations and Deferred Work

- **Dev-time seams resolve from the npm registry** — the `@deepseek-ai/dsh-*` seams are optional peers; runtime seam imports are externalized at build time.
- **Anti-recursion binding is a root-session identity** — `dispatchBinding` declares the dispatching root session's role; an unauthorized `pm` → `mgr` dispatch refuses `dispatch.target.mgr-unauthorized`.
- **Lease gate diverges from opencode by design** — the dsh lease gate is additive (`lease.dispatch.*` codes) and fires for writable dispatches with a resolved plan id (sdd or `InProgress` rows).
- **Engine single-version pin** — `@mstar-harness/engine` is an exact devDependency bundled into `dist/`; `readHarnessVersion()` reads the dsh package manifest next to the bundle.
- **Status gate is content-blind by seam design** — the `fs/write-intent`/`fs/edit-intent` waterfall carries only `(target, actor)`, so the write that first corrupts a valid guarded document passes in both modes; hard mode allows an already-invalid document as a repair escape (`hard: true, repair: true`). Authority database writes, tamper-locked paths (including the manifest's self-protection and an invalid manifest), and protected verification state (default harness-root `runs/<id>/ledger.json`, evidence manifests, and `steering/*.md`; a custom `runs_dir` outside the harness root is not covered) are vetoed unconditionally through the shared `evaluateHostWriteGate`; recover a tamper-lock with `mstar verify unlock-tests --paths <path> --reason "<why>"`.
- **Gate matching follows `displayPath`** — a backend reporting workspace-relative paths or remote/URI targets never matches and the gate is inert for them.
- **design-md seam scope is global basename matching** — any `DESIGN.md` / `DESIGN.dark.md` write logs an advisory outside the harness; the write is never blocked.
- **audit seam scope needs a resolved `{HARNESS_DIR}` to stay tight** — with no resolvable harness dir it falls back to matching a `reviews` path segment.
- **Content-blind skill-lint blind spots** — first-create incoming content is not linted and valid→invalid overwrites are not detected on the listener path.
- **Bundled mirror is a build-time sync** — a checkout where `bundle-assets` has not run mounts no bundled skills and registers no commands.

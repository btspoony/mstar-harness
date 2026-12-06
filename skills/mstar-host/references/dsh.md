# dsh host reference

Load when **`mstar-host`** detection resolves **dsh** (DeepSeek Harness — session
has the **`subagent`** model-facing delegation tool, the `@deepseek-ai/dsh`
cordis plugin stack; `@mstar-harness/dsh` mounted via the `web` profile bundle
or a custom profile).

## dsh-only context

- Plugin markers: **`@mstar-harness/dsh`** (cordis function plugin) + the
  **profile bundle** (`dsh.bundle.patch` manifest) installed into the `web`
  profile via `dsh plugin --profile web add <spec>`. The composed app rows:
  `@deepseek-ai/dsh-skill` (skill registry), `@deepseek-ai/dsh-tools` (tool
  registry), `@deepseek-ai/dsh-commands` (command registry), then the `mstar`
  row.
- Runtime skills: the plugin mounts the packaged **`harness-skills/`** mirror
  (repo `skills/`, synced by `bundle-assets`) through the dsh skill-local
  provider as a **single canonical mount** (`providerName: mstar`). Skills are
  loadable by **name** via `ctx.skills`; the canonical skill-root form is
  `$DSH_BUNDLED_SKILL_DIR/<name>[/<rel>]`.
- Plugin commands: the plugin registers the bundled **`harness-commands/`** commands on `ctx.commands` — every shipped mstar slash command (full set: `docs/commands.md`), each steering its command body into the receiving agent as a USER-source message (the mstar workflow prompt — the model executes it as a task, not injected context) and returning a success result. The plugin registers **no duplicated** mstar command tools: the writable mstar command surface on this host is the **MCP** route (the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Native command surface), and the only native tools are the three the MCP route cannot replace.
- **No `sessionStart.skill`** — enter manually via a skill name through the
  mstar provider: `pm` (lead) or `drt` (a direct entry); the direct commands
  are `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`,
  `/amazing-e2e-check`, `/codebase-comment-cleanup`,
  `/codebase-arch-governance` and `/codebase-skills-improve`.
- Model-facing tools: the plugin registers exactly **three** tools on
  `ctx.tools` — **`mstar_plan_bind`** (the durable-slot producer),
  **`mstar_audit_validate`** (no MCP twin) and **`mstar_execution_clear`** (no
  shared command); the membership rule and each tool's unique contribution are
  in the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Native command surface. Every other RUNTIME
  capability is an MCP tool of the one shared connection — store-level commands
  (`store.*`: init, upgrade, migrate, backup, activate, retire, execution
  restore/export) are CLI-only and are not published there, because their
  payload is the whole store; discovery marks those family members
  `transport: "cli"` — published one tool per command family
  (`mcp__mstar__mstar_plan`, `mstar_workflow`, `mstar_issue`, `mstar_sdd`,
  `mstar_iteration`, `mstar_design_md`, `mstar_audit`, `mstar_compound`,
  `mstar_roles`, …) with an `action` argument selecting the member command.
- Web client plugin (workflow panel) → the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Web client plugin (workflow panel).

## Entry resolution

Either entry form — skill-form (`pm` → lead, `drt` → a direct entry) or
command-form (`harness-commands/`: `/iteration-*` lead, `/amazing-*` and
`/codebase-*` direct) — follows the Boot chain in
`mstar-harness-core/references/entry-contract.md`. A direct entry is not
promoted to PM orchestration.

## Runtime and upgrade

- **Runtime**: Bun-hosted host — the plugin, its gates and its in-process engine all run under dsh's Bun, which is **not version-gated**: the store's Node floor applies to Node entrypoints only, and `engines.bun` declares the development toolchain. Release-surface `enforcement` / `.mstarc` settings (see § Configuration) are gates, not a runtime floor: a runtime without the native `node:sqlite` capability refuses actionably instead of degrading to a transport or JSON.
- **Upgrade / reload**: `dsh plugin --profile web add <spec>` against the published version, or re-run `npx @mstar-harness/cli init --target dsh`; then reload the profile so the composed rows pick up the new build. The bundled `harness-skills/` mirror is a build-time sync — a checkout that has not run `bundle-assets` mounts no skills.
- **Readiness, not an action** → `_shared/host-runtime-contract.md` § Readiness, not an action: the flip's prerequisites, the "editing source performs none of it" boundary and the manual-restart fallback are stated once there.

## MCP delivery

- **Native install and loading**: install `@mstar-harness/dsh` in the `web` profile (`dsh plugin --profile web add @mstar-harness/dsh`; `dsh-llm-fallbacks` remains a separate optional plugin). DSH config is a Cordis YAML row, not `mcp.json`: the shipped bundle patch (`packages/dsh/bundle/cordis.patch.yml`) inserts an `mstar-mcp` row that launches `npx @mstar-harness/cli mcp` over stdio through Cordis's `@deepseek-ai/dsh-mcp-client` bridge (`serverName: mstar`). The row loads only when the bridge plugin is in the profile's dependencies (`dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`); app-boot tolerates the row failing without it — no mstar MCP tools appear until it is installed. The CLI process requires **Node >=24.18.0**; the dsh plugin itself remains Bun-hosted.
- **Context boundary**: optional `host` is validated context selection, not a role or authority grant. `sessionId` is the main conversation session. MCP does not require or perform per-call child-agent attribution; shared handler workflow ownership, path, state-transition and CAS checks remain authoritative.
- **One shared connection, declared control root**: that `mstar-mcp` row is the WHOLE MCP channel — the plugin registers no MCP client of its own and no per-agent mount exists, so a subagent shares the parent's connection. The MCP server is one shared service and carries no root: the admitted call's `harness` field is the only route, and it must name the fixed `<main worktree>/.mstar`; `harness_dir`, `MSTAR_HARNESS_DIR` and `mstar mcp --harness` are retired; a command whose contract reads no root (`schema`, `path.resolve`, `host.*`, `doctor`, the read-only validators) and `harness.scaffold` run with a null root, and any other call that declares no root is refused with `[mcp.control-root-unresolved]` plus its recovery — the per-call `harness` selector, or `mstar path resolve`'s `controlHarnessDir`. The launch cwd is the HOST's directory and is never a root candidate, and a root-free command may not take its answer from it either: with no declared workspace its cwd-derived inputs are REQUIRED as absolute paths (`harness.scaffold`'s `path`, `roles.validate`'s `rolesDir`, `path.resolve`'s `path`, `plugin.validate`'s `root`, `audit.secret-scan`/`supply-chain`'s `path`, `pr-review.seat-prompt`'s `worktree`/`skillRoot`, and `doctor`'s project scope), while `pr-review.size`/`post` (whose subject IS the checkout) refuse outright, each naming the cause and the `mstar path resolve` recovery; a declared `--workspace` lifts the cwd-derived input requirement; a relative path argument of a root-free validator resolves against the DECLARED workspace (so `--workspace /caller` reads `/caller`'s files, and an unnamed workspace refuses a relative one), and the root SELECTOR a command declares is published as REQUIRED on every tool whose root is not otherwise fixed (`harness`, or `controlRoot` for `sdd.workspace`). The connection carries **no identity of its own**; the shipped row passes `--trust-caller-session-id`, so the per-call `sessionId` selector **is published** there, and a connection launched without the flag refuses a supplied one with `mcp.caller-identity-unavailable`. On an opted-in connection the value is a **bearer identity**: it selects the caller's own coordinator binding, so knowing a live session id is enough to act as that session, while authorization stays that binding row plus the optional `--expect` CAS token. A **host-attested** route for a session-identity operation is a native tool, where identity is `exec.agent.id`; the native surface covers only what this MCP surface cannot do — plugin-local state it cannot write, or a capability it does not publish (plan bind, audit report validation, execution clear). plan prepare/progress/complete and every other identity-consuming action run on **this** MCP connection by passing `sessionId`, because the shipped row opts in; the CLI from the session's shell is the fallback for a connection launched without the flag.
- **Doctor and evidence**: `mstar-harness doctor --target dsh` parses the profile's Cordis sources (`cordis.yml` plus the installed bundle patch) structurally and reports the `mstar-mcp` row as `aligned` only when the `@deepseek-ai/dsh-mcp-client` bridge package is installed in the profile; a configured row without the bridge is a `mismatch`, no composed sources or no row is `unavailable`. It does not open `store.db`. An aligned config does not establish installed-host behavior; live verification is separately authorized.
- **Linear MCP row (host-owned Linear mirror)**: the shipped bundle also carries a `linear-mcp` row (streamable HTTP to `https://mcp.linear.app/mcp`, `expandTemplates: true`, header template `Bearer ${credential:MSTAR_LINEAR_TOKEN}`), `disabled: true` by default — the token is the operator's, and the row is NOT part of the mstar channel (it carries the provider's tools, never mstar's). Enabling: store `MSTAR_LINEAR_TOKEN` (a Linear MCP/API key) in the DSH credentials document `~/.dsh/.credentials.yaml` — the supported store; a credentials-record update reconnects the row by itself — or fall back to the launch env / `.env` layers (a change there needs a host restart; there is no settings page for this row in dsh 0.2.2-rc.3), then override the row with `disabled: false`. Tools appear as `mcp__linear__<tool>`. Mirror workflow → `mstar-issue-mirror`.

## Skill loading

Invoke the entry — **`pm`** (lead) or **`drt`** (a direct entry) by skill name via the mstar provider, or a `harness-commands/` slash command — then follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. Skill **names** only; never app-cwd `skills/<name>/…`.

## Pick the delegation channel before you delegate

Read the live toolset, never the profile name. A teammate IS a continuable subagent child, so the channels differ by the BOARD, not by the tool name:

| `team_task_*` available (Team mode on) | Use |
|---|---|
| yes | Agent Teams (§ Delegation channels): one board task per Assignment, one durable teammate per track, each created with `subagent` / `subagent_fork` |
| no | the direct channel — one `subagent` / `subagent_fork` call per Assignment, a one-off seat the board does not track; with neither surface, read-only work may fan out through `workflow` and anything else uses the recovery below |

**When neither surface is mounted**, `workflow` carries READ-ONLY fan-out only —
writable work must not route there (§ Read-only fan-out via the `workflow` tool).
Read-only work fans out through it when mounted; writable work runs inline in the
coordinator. When a task genuinely requires a delegation surface, recover through
the host profile instead of reporting a bare refusal. Enumerate first:
`dsh --profile <name> --dump-config` prints the composed loader tree (disabled
rows included), naming the missing row. Then recover through the host
composition: the Team rows ship in `@deepseek-ai/dsh-base` and Team mode is a
per-Session selection that is OFF by default, so turn it on for the Session
(**Enable agent teamwork** in the root conversation's model & reasoning menu) or
start new roots with `agent-team.config.defaultEnabled: true`; members are then
created with `subagent` / `subagent_fork`; when a row exists but is disabled,
`dsh --patch <file.yml>`
adds a patch-list overlay (upstream
`apps/cli/config/examples/team-mode.yml`); either way this takes effect at the
NEXT boot — the composition is re-read at launch, not in a running session — so
the current session keeps its toolset: keep executing inline, or report `Blocked`
naming the missing tool and that recovery only after it fails.

**Coexistence is the trap.** A teammate is a continuable subagent child, so one
`subagent` call creates either a Team member or a one-off direct child. What
differs is board participation: `list_agents` / `send_message` / `wait_agent`
address continuable children, while a one-off, non-continuable child takes no board
participation: it is never listed, and a board `reassign` to it refuses with
`TEAM_MEMBER_NOT_FOUND` (`agent "<name>" is not a continuable descendant of this
task board's root`) — do not retry it, do not rename it, and do not spawn a second
child for the same work. `interrupt_agent` is OFF in the
factory profiles (`tool-subagent-control.interrupt: false`) unless a patch
enables it.

**Activation is not failure.** `started subagent <name>` proves the child started;
absence from `list_agents` proves nothing. Wait for the settlement notice, and
never replace a running child with a second spawn because you could not see it.

## Tools map

| dsh tool | Harness use |
|----------|-------------|
| **`subagent`** / **`subagent_fork`** | Direct-delegation channel — one Assignment per invoke, returned at activation start (default `toolName`; a renamed instance must be declared via Config `dispatchTools`). The default channel on a profile WITHOUT the Team layer; also a one-off seat the board does not track. `subagent_fork` is the variant that seeds the child with the completed conversation (§ Delegation channels) |
| **`team_task_create`** / `team_task_list` / `team_task_get` / `team_task_update` / **`wait_agent`** / **`send_message`** / `list_agents` / `interrupt_agent` (+ `subagent` / `subagent_fork`, which CREATE the teammate) | Agent Teams — the DEFAULT dispatch channel whenever the `team_task_*` tools are available (Team mode on for the root session): one board task per Assignment, one teammate per track. `interrupt_agent` ships OFF in the factory profiles since dsh 0.2.2-rc.3 (enable `tool-subagent-control.interrupt` in a profile patch). Protocol → `references/dsh-agent-teams.md` |
| **`workflow`** | Read-only fan-out — one run, one conversation `workflow-run` node. N≥3 is its design width; a one-seat read-only run is supported when no direct delegation can carry it (§ Read-only fan-out via the `workflow` tool; script files under `workflows/`, call contract → `references/dsh-workflow-scripts.md`) |
| **`mcp__mstar__mstar_<family>`** | The writable mstar command surface — one MCP tool per command family with an `action` argument (`mstar_plan` → `bind`/`prepare`/`progress`/`complete`, `mstar_workflow` → `register`, `mstar_issue` → `add`/`close`, `mstar_sdd` → `workspace`/`task-brief`, `mstar_iteration` → `gate`, `mstar_design_md` / `mstar_compound` / `mstar_roles` → `validate`, `mstar_audit` → `scaffold`/`secret-scan`/`supply-chain`). The one shared connection carries no identity of its own; the shipped row passes `--trust-caller-session-id`, so the per-call `sessionId` selector is published there (a connection launched without the flag publishes none and refuses a supplied one). A call may name the control root through `harness` when the connection is unpinned. An operation needing a session identity passes `sessionId` on an opted-in connection, or uses the native tool where one exists (plan bind, audit validate, execution clear), or the CLI (the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Native command surface) |
| **`mstar_plan_bind`** | Native bind — the only producer of the dsh-local durable record: it binds the engine coordinator row AND writes the session's `executionBinding` slot plus the adoption receipt that ledger attribution reads (the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Native command surface). A coordinating session that wants dsh-local ledger attribution uses this tool, not the MCP action |
| **`mstar_audit_validate`** | Native report validator — the review-report credential scan (`mstar-audit` Hard Rule 4); the `mstar_audit` family publishes no report validator, so this capability has no MCP action |
| **`mstar_execution_clear`** | Clear the calling session's own durable execution binding — no shared `execution.clear` command exists. No parameters, identity from `exec.agent.id`, leaf seats refused fail-closed |
| **bash / read / write / edit / grep / glob / web_search** | Standard agent tools — evidence per `mstar-coding-behavior` |

### `subagent` dispatch shape

The dsh `subagent` tool is the DIRECT delegation channel (schema rendered by `@deepseek-ai/dsh-tool-subagent`; `provider`-bound, default toolName `subagent`) — the one that carries an Assignment when the Team layer is not mounted, and the shape below is what its callers emit. On a Team-mode profile the same Assignment text goes out through a board task + a teammate created with `subagent` / `subagent_fork` (§ Delegation channels).

Either way the dispatch gate validates the **Assignment front matter**: `execute_as` / `delegation` / `task_category`, plus exactly one branch form (`working_branch` or `branch_policy`) — required on a WRITABLE dispatch, optional for a read-only `scout` / `explore` orientation, and refused when both appear on either. Condition and its control-domain variant → **`mstar-branch-worktree`** § Assignment 要求（PM）; engine `parseAssignmentFields` + `composeDispatchGate`, same violation codes as opencode/omp/CLI. Front matter is the only field contract: it opens the document, a body `**Label**:` line declares nothing (`dispatch.assignment.legacy-format`), and the full key set lives in `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical).

## Delegation channels

dsh exposes three delegation surfaces. **The live toolset decides which channel
you start from, not which work is allowed** (§ Pick the delegation channel
before you delegate). When the layer is mounted and Team mode is on, the board
is the default — a multi-task plan belongs on it — and a bare `subagent` call is
the direct channel when Team mode is off. `workflow` rides alongside both as the
read-only fan-out surface.

| Channel | Surface | Use when | Not for |
|---|---|---|---|
| **Agent Teams** — the four `team_task_*` tools + a durable teammate created with `subagent` / `subagent_fork` + `wait_agent` + `send_message` (+ `list_agents`, `interrupt_agent`) | durable named teammates plus a shared task board; a teammate IS a continuable subagent child carrying the ordinary agent toolset (it can enter an assigned checkout through its own tools), and any root session is the implicit Lead | **the default whenever the `team_task_*` tools are available (Team mode on for the root)** — list the plan's tasks on the board first (one task per Assignment), then create one teammate per track: multi-task plans, parallel writable tracks, and any seat that must stay addressable across rounds or be steered by name | read-only fan-out while `workflow` is mounted |
| **`subagent`** / **`subagent_fork`** | one model-facing call per Assignment; `{ kind: 'activation', name }` at start, settlement notice at finish; continuable on the providers this deployment configures | the documented fallback when Team mode is off or the layer is not mounted; on a Team-mode root the SAME call creates a track's teammate (that is why a teammate is a subagent child); also single one-off lookups that need no durable seat | work that must stay addressable across turns, or read-only fan-out while `workflow` is mounted |
| **`workflow`** | one model-written JS script over `agent()` / `parallel()` / `pipeline()`; its children are fresh one-shot subagents, never Team members | read-only fan-out of N≥3 seats (plan QC tri, audit categories, PR-review seats), chunked to the activation-pool width; a single read-only seat routes here when no direct delegation can carry it (a task review must stay off the durable teammate budget) | writable fan-out — it has no per-child pre-start veto seam |

**Parallel writable tracks are a Team workload, not a Team exclusion.** The
channel does not create checkouts for you — that stays the repository's worktree
procedure (one writable seat per worktree, L2 isolation) — but a teammate runs a
full agent toolset and enters its assigned checkout itself. A track whose
checkout is inside the workspace records its prefixes on its board task
(`write_scopes` is advisory and never a lock); a sibling checkout entirely
outside the workspace omits the field, its prompt being the whole address
(`references/dsh-agent-teams.md` § Worktree hand-off and write isolation).
Keep disjoint seats in disjoint directories, and leave integration to the Lead.

**Every Assignment has EXACTLY one gated carrier.** The creation call's `prompt`
(`subagent` / `subagent_fork`), `team_task_create.description`,
`team_task_update.description` and `send_message.message` are all dispatch
carriers. Two carriers for one piece of
work leave a permanently unresolved duplicate in the ledger; **zero carriers
leave the work ungated** — a teammate reused on a track is steered by
`send_message`, so a header-free steer means the field, lease and worktree checks
never run for that task. The board `description` is therefore always coordination
text, and each task's Assignment rides its own carrier: the track's first task in
that creation call's `prompt`, every later task on that track in the
`send_message` that starts it (§ `references/dsh-agent-teams.md` § Exactly one
gated carrier per Assignment).

**Seats are budgeted per track, not per task.** A child's name is not recycled while
its creator's catalog records it, so one durable teammate per writable track
(reused via `send_message`) is the plan shape; task reviewers are fresh-context
`workflow` children that take no durable seat. Budget, member migration between
tracks (a wave moves a member, it adds no seat), and the pool-bound recovery →
`references/dsh-agent-teams.md` § Capacity.

**The live toolset decides the starting channel, never the profile name.** The
shipped `dsh-web-app` surface disables the host-plane `subagent` /
`subagent_fork` rows, but its agent presets mount the delegation tools per
Session again (`cordis`, `ptc` and `standard` all do), so one profile can expose
BOTH surfaces. When the `team_task_*` tools are available (Team mode on for the
root), Agent Teams is the starting channel and a `subagent` child is a one-off
seat the board does not track — see § Pick the delegation channel before you
delegate for the coexistence limits. When they are absent Team mode is off or the
layer is not mounted — use `subagent` and never attempt the Team protocol.
`workflow` rides alongside both.

Team protocol — member naming, plan-row ⇄ team-task mirroring, wake
discipline, capacity, and worktree hand-off — → **`references/dsh-agent-teams.md`**.

## Gates and enforcement

Gate wiring, enforcement semantics and the execution read route → the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Gates; the native command surface → the same file § Native command surface. What a refusal means here:

- A store-authority refusal on a coordination write is repaired with a store
  command (`mstar store init|upgrade|migrate`), never by rewriting the document.
- `execution.direct-write-refused` is unconditional — a retired coordination
  document is refused on its canonical path and its symlink alias alike.
- `workflow.selection.unbound-multi-active` is scoped to the one operation that
  could not name a lifecycle: it is not a session pause, and naming the plan on
  a later call resolves it.
- A coordinating session that wants dsh-local ledger attribution binds through
  the native `mstar_plan_bind`, not the MCP `bind` action.

## Agent-flow ledger

Ledger rows, record identity, settle pairing, the child-identity join and its bounds → the dsh package README — `@mstar-harness/dsh/README.md` in an installed host, `packages/dsh/README.md` in this repo's checkout — § Agent-flow ledger.

The orchestration-level fact: attribution resolves through the native `mstar_plan_bind` adoption receipt — a session that bound through the MCP `bind` action has no dsh-local attribution, and the clear finds no binding of its own to remove. The ledger is advisory evidence: a failing write never blocks a dispatch or a settle.

## PM dispatch

Harness **dispatch** on dsh carries the full Assignment text as the delegation prompt (role binding in the prompt — the Assignment front matter `execute_as` / `Act as` + skill load; there is no separate `agent` field, the Assignment document IS the prompt). **Which tool carries it is the mounted channel's decision** (§ Delegation channels): with Agent Teams (Team mode on), one board task plus one teammate per assignee, created with `subagent` / `subagent_fork`; with Team mode off, one bare `subagent` call per Assignment. **N assignees = N independent delegations** on either channel (dispatch-gate 口径: one assistant message carries all N invokes — the gate counts each dispatched Assignment, board task or `subagent` call alike). Paste-only Assignment without an invoke is **not** dispatch.

**Role-binding field:** none — binding is **prompt-only** on dsh (the tool has no role field; the Assignment front matter is what the gate and the role-preset channel read, so `execute_as` / `Act as` + skill load must be in the prompt). A dispatch that drops those lines has no field to fall back on — it is a bare delegation.

**Role gate (`roleGate`, default `hard`):** the plugin reads the prompt's front matter at the subagent start seam before the preset merge — a canonical `execute_as: <role-id>` key passes; one unambiguous declaration (a `role` / `act_as` key, or a `Role:` / `Act as:` / `Execute as:` field line inside the declaration scope) is repaired into front matter `execute_as` and then proved through the binding seam's own reader; free prose is never mined, so write the key explicitly. A body mention is not a declaration, and a declaration that exists only inside a fenced code block supplies no candidate. A document carrying its fields as retired `**Execute as**:` body labels is refused terminally with `dispatch.assignment.legacy-format` — no `roleGate` mode or exemption softens it. A harness-project start with NO reliable declaration is refused under `hard` with a message naming the exact fix (`execute_as: <role-id>` in the prompt's front matter) and the `roleGate: warn|off` escape hatch; a start naming two or more distinct roles is refused with the ids and the "exactly one declaration" rule instead, and a role field that IS present but unusable (empty, or not a lowercase role id) gets its own message naming the raw value and the accepted shape. The non-harness exemption is judged at the child's EFFECTIVE start directory (an absolute `cwd` as-is, a relative one resolved against the parent's CURRENT directory, an omitted one inherited from it — the working-directory projection the runtime itself resolves against), so the default `subagent` / `subagent_fork` starts — which omit `cwd` — are gated by the directory the parent is in NOW rather than exempted. A request already carrying `agentPreset` and an unknown provider are exempt too. `off` skips only the refusal; a single explicit declaration is still normalized. `roleGate` and `dispatchBinding` are the plugin's live-editable settings fields — a dsh plugin-configuration save applies on the next start (next dispatch for the binding) without a reload.

**Execution: same-message invokes start concurrently.** The installed `subagent`
tool declares **`isConcurrencySafe: () => true`**, so a batch of invokes emitted
in ONE assistant message is admitted concurrently instead of serialized. Each
call is a **one-shot activation**, not a synchronous run: it returns
`{ kind: 'activation', name }` (rendered `started subagent <name>`) as soon as
the runtime accepts the child, and the parent receives a **settlement
notice** when that child finishes — the call itself waits for nothing. The
tool's input schema is `cwd` / `description` / `prompt` plus the optional
preset and child-route fields: it has **no background-mode parameter** and **no
structured-output schema parameter**, so a child's structured result arrives
through its settlement notice and follow-up turns travel through
`send_message` (continuable providers), never through a tool argument.

Dispatch consequences:

- **N assignees = N invokes in one message.** Admission is concurrent, so an
  N-seat batch costs roughly one seat of wall time; nothing needs to be
  "backgrounded" to overlap.
- **Capacity is bounded.** The activation pool defaults to **8 concurrent
  children** (`maxActiveSubagents`, a deployment setting); an invoke beyond the
  free pool is rejected with `subagent limit reached (active child limit: 8)`,
  which means that seat never started. Keep one message at or below the free
  pool width, or dispatch the remaining seats after earlier children settle.
- **A missing or rejected invoke is dispatch-incomplete for its seat** — record
  it plainly and recover as the owning skill allows. It is never a reason to
  declare the whole batch `Blocked`: there is no background mode to switch to.
- **Activation is not completion.** A returned `name` proves only that the child
  started; completion evidence is the settlement notice (and, where
  the role hands back a report, the child's closing message).

**Leaf completion discipline — closing message, not the report tool (PM
2026-08-12).** Leaf subagents hand back their Completion Report in the
**final (closing) message** — do NOT call the `report` tool to deliver it.
The dsh tool-subagent-report default `reportDelivery: quiet` routes a report
through `parent.inject` into the parent's **next-step queue**; when the
parent's turn has ended (no step boundary follows), the report strands in
the "queued messages" dock instead of reaching the parent (observed on dsh).
The closing message is the guaranteed delivery channel; reserve `report` for
MID-turn findings that change what the parent should do next.

### Progress discipline — native workflow, never `/goal`

dsh progress is driven by the **native workflow**: the workflow snapshot phases
+ the dispatch gates + **subagent settle notifications**. mstar **stops arming**
a goal on dsh — the surviving bridge is advisory-only (no `create` / `edit` /
`complete` / `pause` / `resume`, no goal read) — so no goal round loop drives
mstar work here. Never drive a dsh session with a `/goal` objective or a goal
round loop: `goal-round-driver` opens a round whenever the goal is active +
armed and the agent is idle, and it knows nothing about running subagents, so
an operator who arms `/goal` manually can still get rounds firing while a
dispatched child owns the critical path.

**Phase 2 continuous execution is a PM-local loop**, not a one-wave-at-a-time
queue: each child's settle notification is a **`result-settled`
`Rescheduling checkpoint`** — run that checkpoint and dispatch what is already
ready and authorized (independent plans and plan-local tasks, each in its own
isolated track) before waiting, and wait only when it finds none. Waiting stays
the correct action for work a running child already owns — never open another
unit of work **against the same worktree**. Procedure (and its frozen reason
vocabulary) → `mstar-iteration/references/phase-2-worktree-lease.md` §2.4.

No-argument iteration-drive resumes the primary coordinator's workflow; nonempty arguments refuse. It still never arms a goal here. The coordinator advances rows directly through ordinary prepare/progress/complete, with native leaf scheduling and real serial delivery merges.

### QC default

- **`execution_mode: sdd`**: **N=3** seats — one per QC seat (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`), each body **Act as** the respective QC role + QC skill load. Channel follows the **`qc_report_path`** front matter key: a plan-backed QC seat must itself write its report file, so it routes through a **writable** channel (an Agent Teams teammate; `subagent` when the Team layer is not mounted) — `workflow` children are read-only and only carry the plan-QC tri when the Assignment explicitly declares conversation-only review (`qc_report_path: N/A`), in which case the caller persists `{SDD_DIR}/review/qcN.md` from the returned envelopes (`mstar-qc-tri` script — § Read-only fan-out via the `workflow` tool): one run, three concurrent children, one conversation `workflow-run` node. When the tool is not mounted (the `ptc` preset hides it), fall back to the `subagent` path below. **The `subagent` path emits all three invokes in ONE message**: the host admits every dispatch before any settlement, so all N are admitted before the first seat settles and the seats run CONCURRENTLY (wall ≈ single seat). There is no serialization promise either way — a PM that waits for each settlement before emitting the next invoke is what spaces the batch out and costs the wall time. The call return (`started subagent <name>`) is an activation, never a completion. A seat that cannot be started at all → **`Blocked`**.
- **`inline`**: **N=1**.

### SDD implement

- **`execution_mode: sdd`**: one implementer delegation per ready task id, on the mounted channel: with Agent Teams, one board task per task id and one teammate per track (a `subagent` / `subagent_fork` call), each handed its own worktree; with Team mode off, one bare `subagent` call per task id. Independent tracks are started together so their activations overlap, then the PM waits for settlement, per **`mstar-sdd`** § Ready-task scheduling. The task reviewer is a fresh separate seat on either channel. Sticky resume is a durable teammate resumed by name on the Team channel, and a recorded continuable-subagent id on the direct one.

## PR-review posting

- **Route:** the main agent (the command's orchestrator) posts at Stage 3 through
  MCP **`mstar_pr_review`** (`mcp__mstar__mstar_pr_review`) with
  `action: "post"`, `pr: "<n>"` and `bodyFile: "<absolute-body-path>"`, or
  CLI `mstar pr-review post --pr <n> --body-file <path>`; optional inline
  findings use `findings: "<file.json>"` / `--findings <file.json>`.
  MCP workspace/control-root requirements remain those in § MCP delivery.
  Read-only seats never post.
- **Body and event:** follow **mstar-audit** →
  [§ Report template](../../mstar-audit/references/pr-review.md#report-template-github-review-body)
  and publish with event **`COMMENT`**, per
  [§ Comment posting](../../mstar-audit/references/pr-review.md#comment-posting).
- **Save before cleanup:** the main agent must save the local report whether
  posting succeeds, fails, or is `n/a-no-pr`; dsh seat completion or POST failure
  never waives that obligation. Archive details belong to **mstar-audit** →
  [§ Local report archive](../../mstar-audit/references/pr-review.md#local-report-archive).

## Read-only fan-out via the `workflow` tool

dsh also exposes the upstream **`workflow`** tool
(`@deepseek-ai/dsh-tool-workflow`, mounted by the shipped agent presets; the
`ptc` preset disables it in favour of its own orchestration surface). It runs a
model-written plain-JavaScript script that fans children out inside ONE run; the
run is recorded as durable `tool-workflow/*` session events and the stock dsh UI
(`dsh-client-ui-workflow-run`) folds them into one conversation **`workflow-run`**
node the operator expands by phase and member. Use it for **read-only fan-out of
N ≥ 3 seats** — plan QC tri, large-repo audit categories, `/amazing-pr-review
deep` seats — with the shipped file's body as `script`, passed verbatim
(package root `workflows/<name>.js`; checkout `packages/dsh/workflows/<name>.js`),
and `meta` + `args` from the call contract in
`references/dsh-workflow-scripts.md`. For **1–2** seats **`subagent`** is the
carrier; on a Team-mode root that call creates the durable teammate, so a 1–2
seat round takes a seat unless it routes through `workflow`. Following the tool's
own guidance, while `subagent` is available the two-seat default tier of
`/amazing-pr-review` shows two subagent cards and no `workflow-run` node.

**Pick the script by the WORK, not by the seat count.** `mstar-review-single` (§ 4)
is an SDD **task**-review script and only that: its guard requires `planId`,
`taskId`, `reviewCwd`, `branch`, `briefPath` and `implementerReport`, so a PR or
audit review cannot feed it — placeholder inputs force its task-review mode and
return task reports instead of findings. A 2-seat PR review runs § 3 `mstar-pr-seats`
with the two domain lenses the tier selected (its guard accepts 2–3 labels,
`args.domains must hold 2-3 domain labels`), and a 2-category codebase audit runs
§ 2 `mstar-audit-fanout` with `categories: [<c1>, <c2>]` — an audit reviews a REPO,
not a diff, and § 3 is not an audit carrier: it requires `target` and `diffBase`.

A § 3 run at two-domain width is a **domain-seat run at the default tier's width**,
not a "2-seat fan-out" and not one node per seat: the operator sees the one
`workflow-run` node that run produces. A § 2 run is the same shape at category
width — one `workflow-run` node, one child per named category.

**One read-only seat is supported when nothing else can carry it.** A task review
needs a fresh context without taking a durable teammate seat — so a **one-seat
`workflow` run** is the supported route, with the shipped
`workflows/mstar-review-single.js` passed as `script` and its call contract in
`references/dsh-workflow-scripts.md` § 4. It costs one `workflow-run` node instead
of a subagent card; that is the price of keeping the reviewer off the durable
budget, not an unsupported workaround.

**Read-only only.** A workflow child is a delegated child (the shipped `spawn`
provider pins `approval: never` for the whole delegation), and the run has **no
per-child pre-start veto seam** — so a script is never the channel for writable
work; writable fan-out goes through the mounted delegation channel
(`subagent` / `subagent_fork`) behind the dispatch
and lease gates.
Seats return findings in their result payload and must never depend on writing
files — the caller persists the seat reports.

**Every `agent()` prompt starts with the Assignment front matter** — `execute_as` / `delegation` / `task_category` plus the review-seat keys:

```markdown
---
execute_as: qc-specialist
delegation: forbidden
task_category: audit
budget: /1 round — one full pass over the review range
return_shape: the verdict envelope (seat, verdict, summary, findings); stop when the range and its directly affected interfaces are covered
---
```

Role binding on dsh is prompt-only (there is no `agent` field), and the same engine grammar is what the role-preset channel parses (`packages/dsh/src/gates/role-persona.ts` reads the front matter block) — so `execute_as: qc-specialist` selects the agent preset the deployment declared for that role (dsh 0.2.1 delivers a child's identity through preset selection; a role with no configured preset leaves the child on the delegating agent's composition). Never pass the deferred `agentType` option: the engine rejects it loudly.

| Operator types | N | Tool | `meta.name` | Operator sees |
|---|---|---|---|---|
| `/amazing-audit` (large repo) | ≥3 | native `workflow` | `mstar-audit-fanout` | conversation `workflow-run` node |
| `/amazing-pr-review deep` | ≥3 | native `workflow` | `mstar-pr-seats` | same |
| `/amazing-pr-review` default tier | 2 | `subagent`; when the seats must stay off the durable teammate budget, § 3 `mstar-pr-seats` with the tier's two domain lenses | `mstar-pr-seats` | two subagent cards, else that one § 3 run node |
| Plan QC tri (PM already in session, no extra slash) | 3 | native `workflow` | `mstar-qc-tri` | conversation `workflow-run` node |
| Any 1–2 read-only delegation | 1–2 | `subagent`; or, to keep the seats off the durable teammate budget, the script that matches the work — SDD task review → § 4 `mstar-review-single`, PR review → § 3 `mstar-pr-seats` with the two lenses, codebase audit → § 2 `mstar-audit-fanout` with two `categories` | per the script | subagent cards; otherwise the one `workflow-run` node of that run |

`meta.name` is the gate identity — keep it kebab-case and on the recommended
list. With the default Config (`workflowNames` unset) every name is *unknown*,
which under the default `workflowGate: warn` is one `workflow.name.unknown`
**advisory that the run survives** — acceptable on a first run, not a failure. A
production overlay may set `workflowNames: ['mstar-qc-tri', 'mstar-audit-fanout',
'mstar-pr-seats']` (and, separately, `workflowGate: hard`); both are operator
choices, never mstar defaults. The same run also reaches the panel's 事件记录 tab
through the agent-flow ledger (§ Agent-flow ledger).

## Commands and skills paths

| Surface | Path / invocation |
|---------|-------------------|
| Plugin skills | Skill **name** via the mstar skill-local provider (`ctx.skills`); canonical `$DSH_BUNDLED_SKILL_DIR/<name>` |
| Plugin commands | The eleven bundled `harness-commands/` commands — lead `/iteration-start`, `/iteration-drive`, `/iteration-loop`; direct `/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-skills-improve` |
| Session entry | `pm` skill (lead) or `drt` skill (direct entry) → Boot chain in `mstar-harness-core/references/entry-contract.md` |

## Command delivery (dsh host, updated 2026-08-11)

The dsh web client resolves slash commands against a client-side lexicon driven by the registry's `input.hint`. Every mstar command declares a frontmatter `input` hint (see `commands/*.md`), so the client **claims** it on menu pick: `/name ` is inserted into the composer with the command highlight and the hint as ghost text (e.g. `/iteration-start [direction] [pause]`), the user types follow-up args (or just presses Enter for arg-less commands), and the line submits only on Enter. The handler steers the command body into the receiving agent as a USER-source message, appending the typed args as a `## User input` section when present.

**Degradation fallback:** when a command is NOT claimed client-side (lexicon fetch timing, args parsing, manual typing), the model receives the **bare text** (`/iteration-loop <方向> …`) with NO command body — unlike opencode/cursor/omp where the body always arrives.

**Rule:** when a user message begins with a registered mstar command name (full set: `docs/commands.md`) but carries no command body, treat it as that command invoked with the user text as its argument — execute the command's OWN semantics from the repo `commands/<name>.md` (or the mirrored `harness-commands/`), then follow its skill/reference pointer (fallback: read the command's exact named file under `$DSH_BUNDLED_SKILL_DIR/<owner>/`, normally `references/command-entries/<command>.md` or `SKILL.md`, from the packaged `harness-skills/` mirror): in particular **`/iteration-loop` = autonomous (code-first direction lock, NO grill-me questions)**, `/iteration-drive` = execute with layer delivery alongside → close → close-delta layer if nonempty, then whole-chain proof on the active iteration, `/iteration-start` = interactive (grill-me). Do not silently substitute the interactive start flow for `/iteration-loop`. Also do not re-ask what the command already specifies (e.g. scale auto → M default, branch policy continuity).

## Harness dir and environment

- `{HARNESS_DIR}` resolves via the engine `resolveHarnessDir` (`.mstarc` `[config] harness_dir` is parsed and ignored and the legacy `.agents/` / `.plans/` / `plans/` candidates are never probed; the root is the fixed `<main worktree>/.mstar`), with the plugin Config `harnessDir` allowed only as a matching assertion — a different root is refused. The session workspace bounds the **local** probe (the session cwd — **never the dsh launch/process cwd**) and never walks above it; the process root it reports is still the Git main worktree's `.mstar`. Repos whose only harness is a legacy directory resolve no root (no error); `mstar harness scaffold` followed by `mstar store init` is the path to creating one — a legacy tree whose execution-era inputs would block the init retires them with `store init --discard-legacy` — and `store upgrade` is the collaboration lane's schema ladder, never an execution one.
- The dispatch gate needs the dispatching agent's own role for the
  anti-recursion precheck: Config **`dispatchBinding`** declares it (dsh
  exposes no per-agent role on the tool-execution context) and is
  live-editable in the dsh plugin settings form. The value is a **ROOT-session
  identity**, never inherited: it is read ONLY when the calling session is the
  ROOT session (`session.header.parentSession` absent, the coordinating agent
  in this harness), where an explicit binding wins verbatim, an explicitly
  blank one fails closed (under hard enforcement the plugin logs it AND every
  Assignment-shaped dispatch fails until a role is configured), and an unset
  one reads as `project-manager` — an identity read, never fabricated. A CHILD
  session stays EMPTY whatever the field says and fails closed
  (`dispatch.anti-recursion.empty-binding` → every Assignment-shaped dispatch
  denied under hard), because a leaf must not dispatch and no configuration may
  lift that. A session the gate cannot read (the exec-less host
  `beforeDispatch` hook) falls back to EMPTY too — a path reachable ONLY from a
  host hook that supplies no calling session (in-repo, only tests drive that
  hook), while every production dispatch carries its calling agent through the
  `tools/pre-execute` listener, so the refusal never fires on a production
  dispatch path. An embedder that wires such an exec-less hook must resolve a
  session before dispatching — this field is not its recovery. The root read
  trusts `session.header.parentSession`: a host provider that does not stamp a
  child's parent would be read as root and receive the coordinator identity.
  **A coordinator that is not the root session cannot be served by this
  field.**
- **Caller-scoped engine enforcement (the dsh-only half of issue #156).** That binding is what makes the precheck real here: with a declared dispatcher identity the engine compares the **dispatching seat's own role** against the Assignment front matter `execute_as` and hard-enforces it (`callerRequired` — an unset binding fails closed, never skipped). Hosts whose reference declares **no** dispatcher binding expose only the **spawn target** in their role-binding field — and target == `execute_as` is the compliant C5 pattern — so there the leg is skipped and the red line stays **prompt-level** (`mstar-dispatch-gates` § 承接方反递归红线).

## Files, shell, and approvals

- Prefer host search/edit tools over shell find/sed when available.
- Respect dsh approval prompts for destructive operations.
- Do not edit `$DSH_HOME` credentials or user secrets without explicit consent.

## Git and final evidence

- Git work follows `mstar-branch-worktree` and the Assignment front matter `working_branch` / `branch_policy`; the worktree L1/L2 gates run in-process.
- Completion reports cite concrete commands, artifacts, and commit lines when required.

## Gotchas

- Do not confuse dsh **`subagent`** with opencode **`task_subagent`** or Cursor
  **`subagent_type`** — the detect rows differ by tool shape.
- A renamed `subagent` tool (Config `toolName`) silently disables the dispatch
  gate AND host detection unless `dispatchTools` declares the new name (the
  plugin warns under hard enforcement).
- A renamed Agent Teams tool (`send_message` / `team_task_create` /
  `team_task_update`) is out of reach until its
  fixed name is added to the plugin's `TEAM_DISPATCH_TOOLS` map; team names have
  no Config key, so the map is source-only — the same caveat as renamed
  `subagent` instances, one level stricter.
- Role binding is prompt-only on dsh: always include the front matter **`execute_as`** + **`Act as`** + skill load in the Assignment — there is no separate `agent` field.
- Session plan UI / todos are not durable SSOT unless mirrored to
  `{HARNESS_DIR}`.
- The plugin's bundled skills/commands mirror is synced by `bundle-assets`
  (gitignored, package-local) — an explicit `bundledSkillDir` /
  `skillRoots` Config override wins when a deployment wants a different
  mirror.

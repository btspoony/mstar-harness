---
name: mstar-host
description: "Host capability and entry adapter for supported hosts. Use for host detection, entry, live dispatch/clarify/hook/plan-mode capabilities, quirks or skill-root resolution."
---

# Morning Star Host Adapter

Host-specific **capabilities, detection, and entry behavior** for Morning Star. Process gates, state authority, and role selection stay in `mstar-harness-core` and topic `mstar-*` skills.

## Load Order

**First action:** read **`mstar-harness-core`** before this skill (even when the host injects project `AGENTS.md` or `CLAUDE.md`). The global Boot chain for every skill-form or command-form entry is owned by `mstar-harness-core/references/entry-contract.md`; this skill adapts host detection, live capabilities, plan-mode UX, and host quirks only.

**Command text fallback:** when a host delivers a command without its body (or omits command discovery), load the named owning skill and follow its pointer; if skill loading is unavailable, read `skills/<owner>/references/command-entries/<command>.md` (or `skills/<owner>/SKILL.md`) under the resolved skill root. If neither is readable, stop and name the missing procedure rather than inferring it from the command title.

## Detect active host

Detect from **explicit session host identity, live tool schemas, and available commands** — not from `*-plugin/plugin.json` markers on disk, which coexist across this repo and multi-host installs.

| Signal | Host | Quirks section |
|---|---|---|
| Explicit StepCode identity (`stepcode`), or StepCode-only `cron_create` / `create_goal` tools | `stepcode` | `references/host-quirks.md` § stepcode |
| Explicit Qoder session identity (`qoder`) | `qoder` | `references/host-quirks.md` § qoder |
| `run_subagent`, `read_subagent`, `message_user`, or `devin_*` | `devin` | `references/host-quirks.md` § devin |
| `invoke_subagent`, `define_subagent`, `manage_subagents`, `ask_question`, or `update_steps` | `agy` | `references/host-quirks.md` § agy |
| `subagent_type` param on `Task` (`CreatePlan` / `SwitchMode` in Plan mode) | `cursor` | `references/host-quirks.md` § cursor |
| `question`, or `task` tool with singular `subagent` (no `tasks[]` batch; V2 uses `subagent` tool) | `opencode` | `references/host-quirks.md` § opencode |
| `task` tool with `agent` / `tasks[]` batch, `ask`, or `hub` | `omp` | `references/host-quirks.md` § omp |
| `subagent` + `goal` without `team_task_create` | ambiguous | Resolve from live schemas; never guess between StepCode and dsh |
| `subagent` delegation tool, or `team_task_create` Agent Teams board tool | `dsh` | `references/host-quirks.md` § dsh |
| Explicit Claude Code identity (`claude`), or Claude Code plugin surface with `Agent` / `AskUserQuestion` / `EnterPlanMode` and no zcode/Kimi signal | `claude` | `references/host-quirks.md` § claude |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` + `AgentSwarm` (Kimi-only) | `kimi` | `references/host-quirks.md` § kimi |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` / `TodoWrite`, no `AgentSwarm`, no explicit Claude Code identity | `zcode` | `references/host-quirks.md` § zcode |
| `/plan`, `/goal`, Goal tools, `functions.*` / `codex_app.*`, or `tool_search` | `codex` | `references/host-quirks.md` § codex |
| Still ambiguous | — | Match live tools against `references/host-quirks.md` sections; `mstar-harness-core` wins on conflict |

Order matters (`stepcode` → `qoder` → `devin` → `agy` → `cursor` → `opencode` → `omp` → `subagent` + `goal` collision → `dsh` → explicit `claude` identity → `kimi` → `zcode` → `codex`) because explicit host identity and the Devin/Antigravity signals precede generic namespaces, the `subagent` + `goal` collision must stay ambiguous unless `team_task_create` proves dsh, and Task-shaped tokens otherwise split cleanly (`subagent_type` vs `task_subagent` vs `agent`/`tasks[]` vs `subagent`).

> **Engine check:** run `mstar host detect --signals <comma-list>` (engine `detectHost`) to resolve the detection table above from session tool shapes (prints the host id, or `ambiguous` to fall back on the table + judgment). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Runtime Capability Protocol

Inspect live session tools and schemas rather than relying on static tool lists:

1. **Delegation & Role Binding:** Treat the live invoke schema as SSOT and build every call **envelope-first**. Set the tool's role-bearing field (`TypeName`, `subagent_type`, `subagent`, `agent`, `agent_type`) to Assignment `execute_as` whenever that role id is listed; when only built-ins exist or no role field exists, select the built-in (`coder` / `explore` / `plan` / `self` / `general-purpose`) plus **C5b prompt binding** (YAML front matter `execute_as: <role-id>` and the one-line `Use the drt skill and act as <role-id>.`; the prompt also names the materialized absolute Assignment file, because inline-only Assignment text is not a selector input; host capability and permission rules still apply). Enforce `1 Assignment ⇒ 1 invoke` (paste-only `## Assignment` starts nothing). For `N >= 2` independent seats, complete prerequisite reads first, then emit all `N` invocations in one message (or all ready starts before waiting on async-only hosts). A call omitting its role field (including sequential `N=1` Review-&-Edit turns) is incomplete dispatch. Without a callable invoke tool when dispatch is required, return `Blocked` unless the user explicitly overrides for this turn. Caller-scoped anti-recursion runs in-engine only where the host declares caller identity (`dsh`, `opencode-v2`), else prompt-level (→ `mstar-dispatch-gates`). Run-origin/elapsed/remaining capability and resume/unsupported disclosure per host → **`references/host-quirks.md`** § `Run origin, elapsed and resume (disclosure)`.
2. **Clarify:** Use the exposed structured multi-choice tool (`ask_question`, `question`, `ask`, `AskUserQuestion`, `message_user`) when available; otherwise ask concise Markdown questions after codebase exploration cannot resolve the ambiguity. Plan approval uses the native plan exit/resolve control (`ExitPlanMode`, `SwitchMode`, `/plan` resolve), never a casual clarify prompt.
3. **Plan & `/goal` Projections (No Host Todo Tools):** Do **not** invoke host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer todos); track progress in Morning Star's own `{HARNESS_DIR}/store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md`. Host session plans and `/goal` directives are UX projections only, so `store.db` and `{PLAN_DIR}` remain SSOT and host approval is not harness `Done`. Whenever `/goal` exists (except `dsh` — see `references/host-quirks.md` § dsh), bind its objective to the full lifecycle (`pm-iteration → close` or full `per-plan → delivery`), never a sub-stage, and sync changes to the SSOT plan in the same round. When Plan mode is active, load `references/plan-mode-bridge.md`.
4. **Host Hooks (Anchor Contract):** Shared lifecycle skills declare four frozen host-agnostic anchors (`direction-lock`, `phase-1-lock`, `phase-2-entry`, `rescheduling-trigger`) via `<!-- host-hook: <anchor> -->` markers inside `skills/mstar-iteration/`. **Capability-is-detection:** when the active session exposes an anchor tool, call it per `references/host-quirks.md` and the live schema; otherwise treat the anchor as a no-op without inventing calls or borrowing another host's hook. **Shared-text boundary:** files outside `mstar-host` and canonical commands use capability wording rather than host names, tool names, field names, or extension filenames (except authorized optional-capability references).
5. **Skill Root, Runtime & Install:** Resolve skill assets by skill name first (`<skill> → references/...`), or via `mstar host skill-root --host <id> --skill <name>` (`resolveSkillRoot`), rather than reading `skills/<name>/...` from a consumer app cwd. Store-backed Node entrypoints require the `engines.node` floor with native `node:sqlite`; MCP launches via `npx @mstar-harness/cli mcp`; install, upgrade, and health belong to `mstar-harness doctor --target <host>`, `INSTALL.md`, and package `README.md`. Where no host-native execution seat exists, coordinated writes use the shared CLI or MCP under an independently acquired execution identity (→ `mstar-use-cli/references/plan-and-workflow.md`).

## Decision Rules

- Conflict precedence → **`mstar-harness-core` § 信息源优先级** (Information priority); `mstar-host` keeps no local ladder.
- Leave host configs, plugin manifests, lockfiles, and user credentials untouched unless the user grants explicit consent.
- Process, dispatch, SDD, QC, and isolation rules remain owned by `mstar-harness-core`, `mstar-dispatch-gates`, `mstar-sdd`, `mstar-review-qc`, and `mstar-branch-worktree`.

## Workflow

Read `mstar-harness-core` first → detect active host from live tool shapes (`mstar host detect --signals <comma-list>`) → follow `mstar-harness-core/references/entry-contract.md` Boot chain → apply the 5 Runtime Capability Protocol slots against live session tools → load `references/plan-mode-bridge.md` when Plan mode is active and `references/host-quirks.md` § `<host>` for runtime exceptions → close with verified evidence.

## Evidence

Correct output shows `mstar host detect --signals <comma-list>` printing `host: <id>` (or `ambiguous` resolved via table + live schemas), `references/host-quirks.md` (plus `references/plan-mode-bridge.md` in Plan mode) aligned with the active session, `mstar host skill-root --host <id> --skill <name>` used for asset lookup when needed, and every delegated seat backed by a real invoke matching `execute_as`.

## References

| When | Open |
|---|---|
| Checking per-host entry spellings, invoke payload traps, hook parameters, runtime exceptions, or the headless surface and its assertion commands | `references/host-quirks.md` |
| Distinguishing local hook enforcement from cloud/hook-less CI, `CODEOWNERS`, and branch-protection backstops | `references/host-quirks.md` § `Local vs Cloud / Hook-Less Enforcement Matrix` |
| Operating in any host Plan mode (`EnterPlanMode`, `CreatePlan`, `/plan`, `--mode plan`, `SwitchMode`), including `mstar-iteration` Phase 1 | `references/plan-mode-bridge.md` |

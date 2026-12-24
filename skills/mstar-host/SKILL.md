---
name: mstar-host
description: "Host capability and entry adapter for supported hosts. Use for host detection, entry, live dispatch/clarify/hook/plan-mode capabilities, quirks or skill-root resolution."
---

# Morning Star Host Adapter

Host-specific **capabilities, detection, and entry behavior**. Process gates, state authority, and role selection stay in `mstar-harness-core` and topic `mstar-*` skills.

## Load Order

Read **`mstar-harness-core`** first (Boot chain → `mstar-harness-core/references/entry-contract.md`). Bare command text fallback → `references/capability-protocol.md`.

## Detect active host

Detect from explicit session identity, live tool schemas, and commands — never on-disk `*-plugin/plugin.json` markers. Order matters (first match wins; rationale → `references/capability-protocol.md`):

| Signal | Host | Reference |
|---|---|---|
| `stepcode` identity, or `cron_create` / `create_goal` | `stepcode` | `references/hosts/stepcode.md` |
| `qoder` identity | `qoder` | `references/hosts/qoder.md` |
| `run_subagent`, `read_subagent`, `message_user`, or `devin_*` | `devin` | `references/hosts/devin.md` |
| `invoke_subagent`, `define_subagent`, `manage_subagents`, `ask_question`, or `update_steps` | `agy` | `references/hosts/agy.md` |
| `subagent_type` on `Task` (`CreatePlan` / `SwitchMode`) | `cursor` | `references/hosts/cursor.md` |
| `question`, or `task` with singular `subagent` (V2: `subagent`) | `opencode` | `references/hosts/opencode.md` |
| `task` with `agent` / `tasks[]` (signal `task_agent_batch`), `ask`, or `hub` | `omp` | `references/hosts/omp.md` |
| `subagent` + `goal` without `team_task_create` | ambiguous | Resolve from live schemas; never guess |
| `subagent` tool, or `team_task_create` | `dsh` | `references/hosts/dsh.md` |
| `claude` identity, or `Agent` / `AskUserQuestion` / `EnterPlanMode` without zcode/Kimi signal | `claude` | `references/hosts/claude.md` |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` + `AgentSwarm` | `kimi` | `references/hosts/kimi.md` |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` / `TodoWrite` (no `AgentSwarm`, no `claude`) | `zcode` | `references/hosts/zcode.md` |
| `/plan`, `/goal`, Goal tools, `functions.*` / `codex_app.*`, or `tool_search` | `codex` | `references/hosts/codex.md` |

> **Engine check:** run `mstar host detect --signals <comma-list>` (engine `detectHost`) to resolve the detection table above from session tool shapes (prints the host id, or `ambiguous` to fall back on the table + judgment). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Runtime Capability Protocol

Inspect live schemas before acting; full rules → **`references/capability-protocol.md`**:

1. **Delegation & Role Binding:** Envelope-first invokes (`execute_as` role field or built-in + C5b prompt binding with materialized Assignment file); `1 Assignment ⇒ 1 invoke`; batch `N >= 2` ready seats; prefer live native invoke tool, else external carrier, else `Blocked` (unless explicitly overridden this turn); in-engine anti-recursion only on `dsh`/`opencode-v2`. Disclosure → `references/run-origin-disclosure.md`.
2. **Clarify:** Use structured multi-choice tool when exposed, else concise Markdown; plan approval uses native exit/resolve control.
3. **Plan & `/goal` Projections:** Never invoke host Todo tools; track in `{HARNESS_DIR}/store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md`. Bind `/goal` (except `dsh`) to full lifecycle. Plan mode → `references/plan-mode-bridge.md`.
4. **Host Hooks:** Four frozen anchors (`direction-lock`, `phase-1-lock`, `phase-2-entry`, `rescheduling-trigger`); call only when exposed, else no-op. Keep capability wording outside `mstar-host`.
5. **Skill Root, Runtime & Install:** Resolve via skill name or `mstar host skill-root --host <id> --skill <name>` (`resolveSkillRoot`); Node entrypoints require `engines.node` + `node:sqlite`; MCP via `npx @mstar-harness/cli mcp`; health via `mstar-harness doctor --target <host>`.

## Decision Rules

Conflict precedence → `mstar-harness-core` § 信息源优先级. Never edit host configs, plugin manifests, lockfiles, or user credentials without consent. Process/dispatch/SDD/QC/isolation rules stay in their owning skills.

## Workflow

Read `mstar-harness-core` → detect host (`mstar host detect`) → follow `mstar-harness-core/references/entry-contract.md` Boot → apply the 5 protocol slots (`references/capability-protocol.md`) → open active `references/hosts/<host>.md` (and `references/plan-mode-bridge.md` in Plan mode) → close with verified evidence.

## Evidence

`mstar host detect --signals <comma-list>` prints `host: <id>`, active host reference matches live tools, skill lookups use `mstar host skill-root` when needed, and every delegated seat has a real invoke matching `execute_as`.

## References

| When | Open |
|---|---|
| Per-host entry, invoke traps, hooks, runtime exceptions, headless checks | Active `references/hosts/<host>.md` |
| Local hook enforcement vs cloud/hook-less CI backstops | `references/enforcement-matrix.md` |
| Per-host run-origin, elapsed, remaining capacity, and resume support | `references/run-origin-disclosure.md` |
| Operating in any host Plan mode (`EnterPlanMode`, `CreatePlan`, `/plan`, `--mode plan`, `SwitchMode`), including `mstar-iteration` Phase 1 | `references/plan-mode-bridge.md` |

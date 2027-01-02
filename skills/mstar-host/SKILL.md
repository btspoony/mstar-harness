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
| `claude` identity | `claude` | `references/hosts/claude.md` |
| `run_subagent`, `read_subagent`, `message_user`, or `devin_*` | `devin` | `references/hosts/devin.md` |
| `invoke_subagent`, `define_subagent`, `manage_subagents`, `ask_question`, `update_steps`, `swarm`, `post_message`, `read_board`, `swarm_wait`, or `run_workflow` | `agy` | `references/hosts/agy.md` |
| `subagent_type` on `Task` (`CreatePlan` / `SwitchMode`) | `cursor` | `references/hosts/cursor.md` |
| `question`, or `task` with singular `subagent` (V2: `subagent`) | `opencode` | `references/hosts/opencode.md` |
| `task` with `agent` / `tasks[]` (signal `task_agent_batch`), `ask`, or `hub` | `omp` | `references/hosts/omp.md` |
| `subagent` + `goal` without `team_task_create` | ambiguous | Resolve from live schemas; never guess |
| `subagent` tool, or `team_task_create` | `dsh` | `references/hosts/dsh.md` |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` + `AgentSwarm` | `kimi` | `references/hosts/kimi.md` |
| `Agent` / `AskUserQuestion` / `EnterPlanMode` / `TodoWrite` (no `AgentSwarm`, no `claude`) | `zcode` | `references/hosts/zcode.md` |
| `/plan`, `/goal`, Goal tools, `functions.*` / `codex_app.*`, or `tool_search` | `codex` | `references/hosts/codex.md` |

> **Engine check:** run `mstar host detect --signals <comma-list>` (engine `detectHost`) to resolve the detection table above from session tool shapes (prints the host id, or `ambiguous` to fall back on the table + judgment). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Runtime Capability Protocol

Inspect live schemas before acting; full rules → **`references/capability-protocol.md`**:

1. **Delegation & Role Binding:** Envelope-first invokes (`execute_as` role field or built-in + C5b prompt binding with materialized Assignment file); `1 Assignment ⇒ 1 invoke`; batch `N >= 2` ready seats; prefer live native invoke tool, else external carrier, else `Blocked` (unless overridden this turn); in-engine anti-recursion on `dsh`/`opencode-v2`/`omp`. Disclosure → `references/run-origin-disclosure.md`.
2. **Clarify:** Use structured multi-choice tool when exposed, else concise Markdown; plan approval uses native exit/resolve control.
3. **Plan & `/goal` Projections:** Never invoke host Todo tools. Execution state is `{RUNS_DIR}/<run-id>/ledger.json` via `mstar run`; short-term pointers use `mstar planboard`; authored plans live in `{PLAN_DIR}`. Bind `/goal` (except `dsh`) to full lifecycle. Plan mode → `references/plan-mode-bridge.md`.
4. **Host Hooks:** Four frozen anchors (`direction-lock`, `phase-1-lock`, `phase-2-entry`, `rescheduling-trigger`); call only when exposed, else no-op. Keep capability wording outside `mstar-host`.
5. **Skill Root, Runtime & Install:** Resolve via skill name or `mstar host skill-root --host <id> --skill <name>`; Node entrypoints require `engines.node` + `node:sqlite`; 0-MCP default, MCP opt-in `--with-mcp [--mcp-profile runtime|full]` (`npx @mstar-harness/cli mcp`); health via `mstar-harness doctor --target <host>`.
6. **Native Team / Swarm Coordination:** Govern in-session boards via `activation` (explicit opt-in; no silent auto-start of quota-heavy swarms), `visibility` (keep sensitive metadata and blind `verifier` off public boards), `recursion_control` (leaf seats keep zero delegation per `mstar-dispatch-gates`; scoped read-only helpers only for authorized non-leaf/`mgr` read-only swarm workers, never writable leaves), and `workspace_ownership` (primary checkout as sole control-root SSOT across host-managed worktrees).

## Decision Rules

Conflict precedence → `mstar-harness-core` § 信息源优先级. Never edit host configs, manifests or credentials without consent. Process/dispatch/SDD/isolation stay in their owning skills.

## Workflow

Read `mstar-harness-core` → detect host (`mstar host detect`) → follow `mstar-harness-core/references/entry-contract.md` Boot → apply `references/capability-protocol.md` → open active `references/hosts/<host>.md` (plus `references/plan-mode-bridge.md` in Plan mode) → close with verified evidence.

## Evidence

`mstar host detect --signals <comma-list>` prints `host: <id>`, the active reference matches live tools, skill lookups use `mstar host skill-root` when needed, and every delegated seat has a real invoke matching `execute_as`.

## References

| When | Open |
|---|---|
| Per-host entry, invoke traps, hooks, runtime exceptions, headless checks | Active `references/hosts/<host>.md` |
| Local hook enforcement vs cloud/hook-less CI backstops | `references/enforcement-matrix.md` |
| Per-host run-origin, elapsed, remaining capacity, and resume support | `references/run-origin-disclosure.md` |
| Host Plan mode (`EnterPlanMode`, `CreatePlan`, `/plan`, `--mode plan`, `SwitchMode`), including `mstar-iteration` Phase 1 | `references/plan-mode-bridge.md` |

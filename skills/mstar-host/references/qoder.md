# Qoder host reference

Load when the session explicitly identifies its host as Qoder. Qoder shares `Agent`, `subagent_type`, `AskUserQuestion`, and plan tools with other hosts; the plugin manifest on disk alone is not host evidence.

## Entry and loading

Select `/morning-star-harness:pm` for lead work or `/morning-star-harness:drt` for one bounded direct task. Plugin skills and commands use `morning-star-harness:<name>`; follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. Use the plugin-qualified name when invoking a Skill, and resolve reference files relative to the loaded plugin skill root, not the consumer workspace.

The plugin discovers `skills/`, `commands/`, and `agents/`. Qoder ignores the shared role shells' host-specific `permission` maps, so read-only role instructions do not enforce tool permissions; use the session's actual permission controls. Its manifest selects Qoder-specific hooks and the existing CLI MCP launch. The CLI and hooks need Node >=24.18.0 on PATH; install the CLI matching the plugin version for coordinated workflows. The release ZIP's MCP launch pins the same CLI version. Installation and reload: the Qoder plugin README or `INSTALL.md` § Qoder. Plugin discovery is not proof that a session loaded or executed a component.

## Dispatch

Use `Agent` with `subagent_type: "morning-star-harness:<role-id>"` when the qualified role appears in the current session's available agents. Each Assignment includes `execute_as`, `delegation`, applicable branch and plan fields, an explicit `Act as <role-id>`, and the `mstar-roles` reference and topic skill load list. If the role is not exposed, use `general-purpose` with the same role binding and skill load; if no callable agent is available, report the missing capability and stop rather than treating an Assignment as dispatch.

For N >= 2 independent seats, issue N `Agent` calls in one message when supported, with one role-bound Assignment per call; see `parallel-dispatch.md`. Qoder background agents return a completion notification; do not wait before issuing the other ready calls. Inspect the actual result and worktree before reporting delegated changes.

## Plan mode and session state

When `EnterPlanMode` / `ExitPlanMode` is active, read `_shared/plan-mode-bridge-core.md`. Use `ExitPlanMode` for plan approval, not `AskUserQuestion`; follow the actual host permission boundary. `TaskCreate`, `TaskUpdate`, and `TaskList` are session progress, not harness execution authority.

## Hooks and limits

Qoder's plugin hook configuration invokes the shared session-context, Git guard, and coordination-write bundles through the plugin root. `MSTAR_BRANCH_GUARD=off` and `MSTAR_WRITE_GATE=off` are the documented session opt-outs. These hooks are backstops, not a substitute for the skill contracts; verify their execution in the target Qoder environment before relying on them. Coordination writes use the shared CLI execution identity; see `_shared/host-runtime-contract.md` § Coordination transport.

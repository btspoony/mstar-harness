# Host Quirks: zcode

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Subagents (`subagent_type`):** `agents/*.md` register bare (`fullstack-dev`) or qualified (`morning-star-harness:fullstack-dev`) — **prefer the bare role id** (qualified forms fall back to default prompt; `general-purpose` / `Explore`); keep C5b prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) per invoke because role shells are thin and ZCode's flat parser drops block scalars and nested permission maps.
- **Hooks & entry:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash / Write|Edit; opt-outs `MSTAR_BRANCH_GUARD=off` / `MSTAR_WRITE_GATE=off`) runs in **CLI sessions only** (not desktop). No `sessionStart.skill`; enter via `/morning-star-harness:orche`, `/morning-star-harness:pm`, `/morning-star-harness:mgr`, or `/skill:drt`.

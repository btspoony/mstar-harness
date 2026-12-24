# Host Quirks: zcode

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Role subagents (`subagent_type`):** `agents/*.md` register in bare (`fullstack-dev`) and qualified (`morning-star-harness:fullstack-dev`) forms — **prefer the bare role id** (qualified forms can fall back to the default prompt; fallback `general-purpose`/`Explore`) and keep C5b prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) on every invoke since shells are thin and ZCode's flat parser drops block scalars and nested permission maps.
- **Hooks & entry:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash/Write|Edit; opt-outs `MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off`) runs in **CLI sessions only** (not desktop). No `sessionStart.skill`; enter via `/morning-star-harness:{orche,pm,pm-iteration,mgr}` or `/skill:drt`.

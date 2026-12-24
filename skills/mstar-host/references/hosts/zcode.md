# Host Quirks: zcode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Role subagents (`subagent_type`):** `agents/*.md` register bare (`fullstack-dev`) and qualified (`morning-star-harness:fullstack-dev`) — **prefer bare role id** (qualified may hit default prompt; fallback `general-purpose`/`Explore`); keep C5b (`execute_as` + `Use the drt skill and act as <role-id>.`), since shells are thin & flat parser drops block scalars/nested permissions.
- **Hooks & entry:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash/Write|Edit; `MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off`) runs **CLI only** (not desktop). Default: none (no `sessionStart.skill`); `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`); enter `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}` (`/skill:drt` bare skill load).

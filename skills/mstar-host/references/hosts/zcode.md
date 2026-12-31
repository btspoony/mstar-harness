# Host Quirks: zcode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Role subagents (`subagent_type`):** `agents/*.md` register bare (`fullstack-dev`) and qualified (`morning-star-harness:fullstack-dev`) — **prefer bare role id** (fallback `general-purpose`/`Explore`); keep C5b (`execute_as` + `Use the drt skill and act as <role-id>.`), because thin shells drop block scalars/nested permissions.
- **Hooks & entry:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash/Write|Edit; `MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off`) runs **CLI only**; `PreToolUse` write/edit via `evaluateHostWriteGate` (tamper-lock, `write.verification-state-protected`); leaves `MSTAR_LEAF_SEAT=1` (CLI `*.leaf-seat-forbidden`). Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche`; enter `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}` (`/skill:drt` bare).

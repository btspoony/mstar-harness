# Host Quirks: zcode

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Subagents:** `agents/*.md` register bare/qualified (`fullstack-dev`/`morning-star-harness:fullstack-dev`) — **prefer bare** (fallback `general-purpose`/`Explore`); keep C5b (`execute_as` + `Use the drt skill and act as <role-id>.`); thin shells drop block scalars/nested permissions.
- **Hooks:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash/Write|Edit; `MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off`) runs **CLI only**; write/edit via `evaluateHostWriteGate` (tamper-lock, `write.verification-state-protected`); no leaf markers (CLI `*.leaf-seat-forbidden` needs `MSTAR_LEAF_SEAT=1`/`DSH_MSTAR_LEAF_SEAT=1` or `leafSeat: true`). Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche`; enter `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}` (`/skill:drt` bare).

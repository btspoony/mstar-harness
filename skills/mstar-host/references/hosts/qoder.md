# Host Quirks: qoder

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry:** `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`; skills `morning-star-harness:<name>`; default none; `MSTAR_SESSION_IDENTITY`/`pm+orche`.
- **Permissions & dispatch:** ignores `agents/*.md` `permission` maps; `Agent` with `subagent_type: "morning-star-harness:<role-id>"`, else `general-purpose` + C5b. Write/edit via `evaluateHostWriteGate` (tamper-lock, `write.verification-state-protected`); `MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off` disable hooks; leaves `MSTAR_LEAF_SEAT=1` → CLI `*.leaf-seat-forbidden`.

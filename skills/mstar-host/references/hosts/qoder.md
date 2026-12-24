# Host Quirks: qoder

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Entry & skills:** `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}`; plugin skills use `morning-star-harness:<name>`. Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).
- **Permissions & dispatch:** Qoder ignores `agents/*.md` `permission` maps (rely on session permissions, not read-only shells). Call `Agent` with `subagent_type: "morning-star-harness:<role-id>"` when exposed, else `general-purpose` + C5b prompt binding.
- **Hook opt-outs:** `MSTAR_BRANCH_GUARD=off` and `MSTAR_WRITE_GATE=off` disable the plugin Git and coordination-write hooks per session.

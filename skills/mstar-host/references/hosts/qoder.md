# Host Quirks: qoder

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Entry & skills:** enter via `/morning-star-harness:{orche,pm,pm-iteration,mgr,drt}` (orche/lead/mgr/direct); plugin skills use the `morning-star-harness:<name>` prefix.
- **Permissions & dispatch:** Qoder ignores `agents/*.md` `permission` maps (rely on session permissions, not read-only shells). Call `Agent` with `subagent_type: "morning-star-harness:<role-id>"` when exposed, else `general-purpose` + C5b prompt binding.
- **Hook opt-outs:** `MSTAR_BRANCH_GUARD=off` and `MSTAR_WRITE_GATE=off` disable the plugin Git and coordination-write hooks per session.

# Host Quirks: qoder

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Entry & skills:** enter via `/morning-star-harness:orche` (orchestrator), `/morning-star-harness:pm` (lead), `/morning-star-harness:mgr`, or `/morning-star-harness:drt`; skills use `morning-star-harness:<name>`.
- **Permissions & dispatch:** Qoder ignores `agents/*.md` `permission` maps (use session permissions). Call `Agent` with `subagent_type: "morning-star-harness:<role-id>"` when exposed, else `general-purpose` + C5b prompt binding.
- **Hook opt-outs:** `MSTAR_BRANCH_GUARD=off` and `MSTAR_WRITE_GATE=off` disable Git and coordination-write hooks per session.

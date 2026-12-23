# Host Quirks: kimi

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Built-in `subagent_type` only:** `Agent` accepts `explore`, `plan`, `coder` only (Morning Star role ids are invalid), so **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) is mandatory on every invoke.
- **`AgentSwarm` & startup:** reserve `AgentSwarm` for homogeneous same-role slices; mixed-role waves (e.g. QC dual-review) use `N` `Agent` calls. `sessionStart.skill: orche` auto-loads `orche`; others use `/skill:orche`, `/skill:pm`, `/skill:pm-iteration`, `/skill:mgr`, `/skill:drt`; commands are `/morning-star-harness:<name>`.

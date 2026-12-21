# Host Quirks: kimi

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Built-in `subagent_type` only:** `Agent` accepts `explore`, `plan`, and `coder` only (Morning Star role ids are invalid `subagent_type` values), so **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) is mandatory on every invoke.
- **`AgentSwarm` & startup:** reserve `AgentSwarm` for homogeneous same-role slices only; issue `N` `Agent` calls for mixed-role waves such as QC dual-review. `sessionStart.skill: pm` auto-loads PM on new sessions (without promoting `drt`); commands invoke as `/morning-star-harness:<name>`.

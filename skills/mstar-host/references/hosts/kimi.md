# Host Quirks: kimi

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Built-in `subagent_type` only:** `Agent` accepts `explore`, `plan`, `coder` (role ids invalid), so **C5b** binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) is mandatory per invoke.
- **`AgentSwarm` & startup:** `AgentSwarm` for homogeneous same-role slices only; mixed-role waves (e.g. QC dual-review) use `N` `Agent` calls. Default: `orche` (`sessionStart.skill: orche`); `pm`/`pm-iteration`/`mgr`/`drt` via `/skill:<name>`, commands `/morning-star-harness:<name>`; id `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).

# Host Quirks: kimi

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Built-in `subagent_type` only:** `Agent` accepts `explore`, `plan`, `coder` (role ids invalid), so **C5b** binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) is mandatory per invoke.
- **Native Team / Swarm (slot 6):** `activation` uses `AgentSwarm` for homogeneous same-role slices only (mixed-role waves such as dual review use `N` `Agent` calls); `visibility` routes blind `verifier` through an isolated `Agent` call; `recursion_control` is prompt-enforced (`mstar-dispatch-gates`); `workspace_ownership` follows `mstar-branch-worktree`.
- **Startup & identity:** Default: `orche` (`sessionStart.skill: orche`); `pm`/`pm-iteration`/`mgr`/`drt` via `/skill:<name>`, commands `/morning-star-harness:<name>`; id `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).

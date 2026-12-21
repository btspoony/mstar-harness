# Host Quirks: cursor

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Task payload shape:** `Task` requires **flat top-level** sibling JSON fields (`prompt`, `subagent_type`, `description`, optional `model`, `run_in_background`, `resume`) — never nested `arguments`, stringified JSON in `prompt`, or OpenCode's `subagent` parameter.
- **SDD sticky & Plan mode:** sticky implementers pass `resume: <host_agent_id>` (`mstar-sdd/references/sticky-implementer-session.md`); task reviewers use a fresh `Task` (`subagent_type: "code-reviewer"`, no `resume`). Plan mode enforces one `CreatePlan` URI per Phase 1 session and loads `rules/mstar-cursor-plan-mode.mdc`.

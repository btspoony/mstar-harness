# Host Quirks: cursor

Per-host quirks not inferable from live tool schemas; inspect live tools via `mstar-host`.

- **Task payload shape:** `Task` requires **flat top-level** sibling JSON fields (`prompt`, `subagent_type`, `description`, optional `model`, `run_in_background`, `resume`) — no nested `arguments`, stringified `prompt` JSON, or `subagent` key.
- **SDD sticky & Plan mode:** sticky implementers pass `resume: <host_agent_id>` (`mstar-sdd/references/sticky-implementer-session.md`); task reviewers use a fresh `Task` (`subagent_type: "code-reviewer"`, no `resume`). Plan mode enforces one `CreatePlan` URI per Phase 1 session and loads `rules/mstar-cursor-plan-mode.mdc`.
- **Default & identity:** Default: none; `MSTAR_SESSION_IDENTITY`/`pm+orche` (`mstar-dispatch-gates`).

# Host Quirks & Runtime Exceptions

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

## stepcode

- **Entry & resources:** the declarative plugin mounts `skills/` and `commands/`; enter with `/skill:mstar-harness-core`, then `/skill:pm` or `/skill:drt`. Plugin commands are discovered from `commands/`; verify the loaded list after installation rather than inferring it from the manifest.
- **Dispatch:** inspect the live `subagent` schema. A declared `agents/` path does not prove role-profile discovery; when a Morning Star role is exposed, bind it through the live role field, otherwise use the host's generic subagent plus **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`). Detect with explicit `stepcode` identity or the StepCode-only `cron_create` / `create_goal` tools; a shape-only `subagent` + `goal` pair is ambiguous with dsh and must not be guessed.
- **Runtime boundary:** StepCode plugin `entry` is record-only and the host has no file-style hooks. The manifest installs skills, commands, and MCP; it does **not** provide a runtime refusal channel. Keep engine enforcement advisory unless a separately installed StepCode extension supplies a verified gate, and never claim hard blocking from this manifest.
- **MCP & plans:** restart after installing or removing the plugin, then check `/mcp`. Follow the shared Plan-mode bridge for `/plan`; host plan and `/goal` state remain UX projections, not Morning Star authority.

## qoder

- **Entry & skills:** enter via `/morning-star-harness:pm` (lead) or `/morning-star-harness:drt` (direct); plugin skills use the `morning-star-harness:<name>` prefix.
- **Permissions & dispatch:** Qoder ignores `agents/*.md` `permission` maps (rely on session permissions, not read-only shells). Call `Agent` with `subagent_type: "morning-star-harness:<role-id>"` when exposed, else `general-purpose` + C5b prompt binding.
- **Hook opt-outs:** `MSTAR_BRANCH_GUARD=off` and `MSTAR_WRITE_GATE=off` disable the plugin Git and coordination-write hooks per session.

## devin

- **Entry & clarify:** `commands/` is not loaded on Devin; invoke `/morning-star-harness:pm` or `/morning-star-harness:drt` and execute command docs delivered as request text. Use `message_user` for clarification and Bot Inbox owner approvals. All four shared host-hook anchors are no-op.
- **CLI / Desktop dispatch:** call `run_subagent` (collect with `read_subagent`) using `morning-star-harness:<role-id>` profiles from `agents/*.md`.
- **Cloud dispatch & VM isolation:** plugin subagents do not load in Cloud; PM dispatches child VMs via `devin_ticket_manage` / `devin_session_create`. Because `{HARNESS_DIR}` (`.mstar/`, `store.db`) is VM-local and never shared, only PM writes store/workflow state; children write named outputs locally, copy them unchanged to a tracked transport path, commit to a fresh `mstar-handoff/<plan-id>/<seat>/<dispatch-uuid>` ref (never reused or force-pushed), and push.
- **Cloud handoff import:** PM fetches the ref, pins `refs/mstar-handoff/<dispatch-uuid>`, extracts each file with `git show <sha>:<transport-path>` into a temp file, verifies byte equality via `cmp` with `set -o pipefail`, atomically renames into the PM destination, re-verifies with `cmp`, and only then deletes the remote ref (`git push origin --delete <handoff-ref>`) while retaining the local ref until terminal cleanup.

## agy

- **Entry & custom agents:** native plugins load `skills/` and `agents/` (which omit `tools:`, so bare `agy plugin install` mounts roles read-only); `mstar-harness init --target agy` installs `agy/agents/*.md` with explicit `tools:` into `~/.gemini/config/agents/` (global) or `.agents/agents/` (project, also symlinking `/iteration-*`, `/amazing-*`, and `/codebase-*` into `.agents/skills/`).
- **Dispatch (`invoke_subagent`):** set `TypeName` to `<role-id>` when listed and equipped, else fall back to `TypeName: "self"` + C5b prompt binding when a role subagent lacks write/shell tools (keep `research` read-only); use `Model: "inherit"`, `Workspace: "inherit"` for pre-created worktree paths (`branch`/`share` only when isolating concurrent writers without one), `send_message` by `conversationId`, and `swarm` only for `/swarm`. Host hooks are no-op.

## cursor

- **Task payload shape:** `Task` requires **flat top-level** sibling JSON fields (`prompt`, `subagent_type`, `description`, optional `model`, `run_in_background`, `resume`) — never nested `arguments`, stringified JSON in `prompt`, or OpenCode's `subagent` parameter.
- **SDD sticky & Plan mode:** sticky implementers pass `resume: <host_agent_id>` (`mstar-sdd/references/sticky-implementer-session.md`); task reviewers use a fresh `Task` (`subagent_type: "code-reviewer"`, no `resume`). Plan mode enforces one `CreatePlan` URI per Phase 1 session and loads `rules/mstar-cursor-plan-mode.mdc`.

## opencode

- **Generation split (V1 vs V2):** **V1** (`@mstar-harness/opencode`, `@opencode-ai/plugin` 1.19.6) uses `task` with singular `subagent`; its `tool.execute.before` returns `Promise<void>` (**warn-only** — logs `hardBlocked: true` on authority writes without aborting execution, decision-only association). **V2** (`@mstar-harness/opencode-v2`, `@opencode/plugin` 2.4.2) renames the dispatch tool to `subagent` with `{agent, description, prompt}`, enforces real `Tool.Error` refusals on `write` / `edit` / `subagent` (excluding `patch`, `shell`, and Code Mode), activates caller-scoped anti-recursion via readonly `event.agent`, and uses plural config keys (`plugins`, `agents.<role>.model`, `mcp.servers`).
- **Role-mention hygiene:** write plain role ids (`product-manager`) in prose without stacking prefix mentions so OpenCode does not auto-append `task` / `subagent` boilerplate lines.

## omp

- **Internal URLs & runtime:** prefer native URLs (`skill://<name>`, `skill://<name>/<rel>`, `local://<name>.md`, `artifact://<id>`, `agent://<id>`, `history://<id>`) for portable references. Extensions run on Bun (Node entrypoints keep `>=24.18.0`); `/reload-plugins` refreshes skills/commands, while updated extensions need a new host process.
- **`task` shape & role drop trap:** `task` uses `{context, tasks:[{name, agent, task}]}` — emit `agent` + `name` **envelope-first** so sequential `N=1` Review-&-Edit turns do not silently drop `agent` to generic `task`.
- **Native coordinator & host-hook tools (`@mstar-harness/omp`):** use `mstar_coordinator` (`bind`, `show-recovery`, `recover` — running `workflow resume` without `--resume-ref` in bash refuses). Call `mstar_model_handoff` at `direction-lock` (`{operation:"start", workflowId}`) and `phase-1-lock` (`{operation:"phase1-complete", workflowId, mainWorktreeBranch, reviews[], plans[]}` — native `/settings` `modelHandoff` is checked by the call, and `preference-off` is a valid no-op), and call `mstar_phase2` at `phase-2-entry` (`{operation:"bind", workflowId}`) and `rescheduling-checkpoint` (`{operation:"checkpoint", reason, decision, note}` with the five frozen reasons `before-wait`, `result-settled`, `dependency-changed`, `ownership-changed`, `capacity-changed`). Notices render under `mstar:notice` / `mstar:advisory`. Each call returns one bounded receipt or observation; a refusal carries its stable code in `details` and changes nothing, the retrieval handles are `mstar plan status --workflow <id> --plan <plan-id>` for plan rows and `mstar status validate` for ACTIVE lifecycles, and readiness diagnostics stay complete in `details.mstarModelHandoff.diagnostics` while the text names the withheld count. The selection evidence fixture `packages/omp/test/tool-selection.test.ts` pins each declared routing intent to exactly one admitted record and makes no model-efficacy claim.

## dsh

- **Channels (`team_task_create`, `team_task_update`, `send_message`, `subagent`, `workflow`):** inspect live tools rather than profile names. When `team_task_*` tools exist (Team mode on), **Agent Teams** is the default for multi-task and writable tracks: create one board task per Assignment and one durable teammate per track via `subagent` / `subagent_fork`, then steer via `send_message`. `team_task_create`, `team_task_update`, and `send_message` are gated carriers: use `team_task_create.description`, `team_task_update.description`, and `send_message.message` with **exactly one gated carrier per Assignment** (the track's first task rides the creation `prompt`, later tasks on that track ride `send_message.message`, and board `description` stays non-Assignment coordination summary so `team_task_create.description` / `team_task_update.description` never duplicates the Assignment). When Team mode is off, `subagent` / `subagent_fork` is the direct fallback (`maxActiveSubagents` pool 8, concurrent same-message activation `started subagent <name>` ≠ completion, settlement arrives via `result-settled` checkpoint). `workflow` is **read-only fan-out only** (`N >= 3`, or a 1-seat task review off the durable teammate budget; scripts in `@mstar-harness/dsh/workflows/README.md`: `mstar-qc-tri`, `mstar-audit-fanout`, `mstar-pr-seats`, `mstar-review-single` — pick by work type, never writable; Assignment template → `mstar-roles/references/project-manager/dispatch-and-assignment.md`, config/gates → `packages/dsh/README.md`).
- **Role & delivery:** binding is prompt-only (`roleGate` reads YAML front matter `execute_as` — never legacy `**Execute as**:` body labels); `dispatchBinding` provides caller-scoped anti-recursion on the root session. Leaf subagents deliver Completion Reports in their **final closing message**, never via the `report` tool (`reportDelivery: quiet` strands reports in the next-step queue).
- **Workflow, bind & commands:** never drive progression with `/goal` or `goal-round-driver` (use native workflow snapshots, dispatch gates, and settle notices). Bind coordinator ledger attribution via native `mstar_plan_bind` (not MCP `bind`), validate review reports via `mstar_audit_validate`, and clear slots via `mstar_execution_clear`. Shared `mstar-mcp` passes `--trust-caller-session-id` (supply `harness` + `sessionId` per call); PR review posts via `mstar_pr_review` (`action: "post"`, `COMMENT`) and archives locally (`mstar-audit/references/pr-review.md`). When a slash command arrives as bare text without body, read `commands/<name>.md` (or `$DSH_BUNDLED_SKILL_DIR/<owner>/references/command-entries/<command>.md` / `SKILL.md`), preserving `/iteration-loop` autonomous behavior.

## kimi

- **Built-in `subagent_type` only:** `Agent` accepts `explore`, `plan`, and `coder` only (Morning Star role ids are invalid `subagent_type` values), so **C5b** prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) is mandatory on every invoke.
- **`AgentSwarm` & startup:** reserve `AgentSwarm` for homogeneous same-role slices only; issue `N` `Agent` calls for mixed-role waves such as QC tri-review. `sessionStart.skill: pm` auto-loads PM on new sessions (without promoting `drt`); commands invoke as `/morning-star-harness:<name>`.

## zcode

- **Role subagents (`subagent_type`):** `agents/*.md` register in bare (`fullstack-dev`) and qualified (`morning-star-harness:fullstack-dev`) forms — **prefer the bare role id** (qualified forms can fall back to the default prompt, with `general-purpose` / `Explore` as fallback) and keep C5b prompt binding (`execute_as` front matter + `Use the drt skill and act as <role-id>.`) on every invoke because role shells are thin and ZCode's flat parser drops block scalars and nested permission maps.
- **Hooks & entry:** `hooks/hooks.json` (`SessionStart`, `PreToolUse` Bash / Write|Edit; opt-outs `MSTAR_BRANCH_GUARD=off` / `MSTAR_WRITE_GATE=off`) runs in **CLI sessions only** (not desktop). No `sessionStart.skill`; enter via `/morning-star-harness:pm` or `/skill:drt`.

## codex

- **Agents & invoke:** skills mount from `skills/`, while role subagents require regular TOML files installed into `~/.codex/agents/` or `.codex/agents/` from `codex/agents/*.toml` (`mstar-harness init --target codex`). Bind roles via the live invoke schema (such as `agent_type` on `collaboration.spawn_agent`); discovery does not prove agent load, and missing invoke tools stay `Blocked`.
- **Directives & discovery:** Codex app git directives are audit annotations emitted only after real git actions succeed; `tool_search` availability does not override Assignment `delegation`.

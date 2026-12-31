---
module: packages/dsh
date: 2026-10-19
last_updated: 2026-12-31
severity: medium
track: knowledge
problem_type: architecture_pattern
category: architecture-patterns
tags:
  - dsh
  - delegation
  - agent-teams
  - subagent
  - channel-contract
related_components:
  - skills/mstar-host/references/hosts/dsh.md
  - packages/dsh/src/gates/dispatch.ts
  - packages/dsh/src/gates/agent-flow.ts
  - packages/dsh/src/gates/system-prompt.ts
  - "@deepseek-ai/dsh-agent-team"
  - "@deepseek-ai/dsh-tool-agent-team"
  - "@deepseek-ai/dsh-tool-subagent-control"
  - "@deepseek-ai/dsh-tool-subagent"
applies_when:
  - routing MStar delegation on a dsh session
  - designing a gate, ledger, or panel surface that must cover every delegation channel
  - reviewing a profile composition that mounts the Agent Teams bundle
plan_id: "<plan-id>, <plan-id>, <plan-id>"
---

# dsh delegation channels: one contract across subagent and Agent Teams carriers

## Context

dsh ships two model-facing delegation surfaces, and a profile can expose several at once:
`subagent`/`subagent_fork` (activation + the child's settlement notice; the same call is
also how a durable teammate is created), and the Agent Teams layer (the `team_task_*` board,
`send_message`, `wait_agent`; a teammate IS a continuable subagent child). DSH removed the
`workflow` and `ralph` tools in 0.3.0-rc.3; the plugin's workflow gate, scripts and prompt guidance
were retired in the 0.4.1 corridor alignment. MStar originally keyed host detection, the Assignment
dispatch gate, and the agent-flow ledger on the `subagent` tool alone — so a team-only profile was
invisible, ungated, and unrecorded. The contract that holds:

- **Selection is by work shape, not by tool preference.** One self-contained Assignment →
  `subagent`. Multi-seat / role-persistent / multi-round → Agent Teams. Read-only N≥3 fan-out →
  multiple `subagent` calls (in Agent Mode, call `tools.subagent` from one `run_code` program and
  collect with `wait_agent` or the completion notices). Skills must capability-detect and never
  assume a tool exists.
- **One gate stack covers every carrier.** `DEFAULT_DISPATCH_TOOLS` stays
  `['subagent','subagent_fork']`; the three team carriers
  (team_task_create/update.description, send_message.message) route through the same core via a
  separate non-terminal branch. The gate fires only on Assignment-shaped text.
- **The ledger never settles at tool return.** `subagent` / `subagent_fork` return
  `{ kind:'activation', name }` — "started". Only the child's own completion (the verified
  subagent/end settlement) records the outcome; the three team carriers are non-terminal for the
  ledger and record an explicit continuation/unresolved row instead of a fabricated `ok`.
- **Member identity comes from the subagent catalog, not a roster.** rc.3 has no member/roster read:
  ctx.agentTeams exposes `isEnabled`, `setEnabled`, `createTask`, `getTask`, `listTasks` and
  `updateTask` only, and the pre-rc.3 member settlement shape (a creation call returning a member
  record) is gone with it. A member's name is its slash path from the root (reviewer/checker;
  1–32 lower-case letters, digits and hyphens starting with a letter, `lead` reserved, unique among
  one creator's children), resolved through `ctx.get('subagents')` (`namesOf` / `resolveName` /
  `listDescendants`). Refusals are `INVALID_AGENT_NAME` / `DUPLICATE_AGENT_NAME`.
- **The Agent Teams contract is injected only while Team mode is on.** The `agentTeams` service is
  mounted by `dsh-base` even when Team mode is off, so presence alone is not the signal: the
  system-prompt provider checks `agentTeams.isEnabled(agent)` for the carrying session, matching
  the host's per-root tool visibility.

## Guidance

- Carrier fields differ per tool: resolve the Assignment text per carrier (`prompt` /
  `description` / `message`); a missing or non-string carrier means no gate decision, never a
  throw.
- Team semantics that surprise: `inactive` ≠ done; task **readiness never starts the owner** (the
  Lead must `send_message`/`reassign`); a teammate is an ordinary subagent child, so `list_agents`
  reports `running` / `inactive` / `corrupt` / `unsupported` / `unavailable` and no live
  `provisioning` / `failed` member phase; the board's `writeScopes` is advisory — isolation comes
  from worktrees.
- Capacity: width comes from the subagent activation pool (`maxActiveSubagents` 8 with hard reject —
  no queue) and `maxDepth` 1, plus the board's `maxTasks` 256. Fan-out programs must keep the
  number of in-flight child activations within the pool width.
- Panel honesty: project the durable `continuation` row and derive a distinct non-running entity
  state; deriving `running` from "dispatch without a paired settle" turns protocol-standard task
  writes into phantom work.

## Why This Matters

Every surface that keys on a single tool name silently stops working the day a profile mounts the
official team bundle — detection, gates, and observability all at once, with no error. The
capability-based contract keeps the safety stack load-bearing on every composition.

## When to Apply

Any dsh-side detection, gating, ledger, projection, or skill text that names a delegation tool; any
profile composition review that adds or removes a delegation bundle.

## Durable per-session metadata seams

Two supported host seams exist; they own different data, and picking the wrong one is a design
error rather than a style choice.

- **@deepseek-ai/dsh-storage-domain — host-side sidecar metadata (use this for a pointer).**
  `ctx.storageDomain.open(spec)` over a `defineDomain({ name, version, tables: { t: domainTable(schema) } })`
  spec gives schema-validated, durable KV records: reads are synchronous from validated in-memory
  state, every write resolves only after the backend acknowledges durability, and the handle is
  closed by its owner's disposer. `dsh-base` mounts the stack by default (`storage` +
  `storage-json` rooted at `dshHomePath('storages')` + `storage-domain` with `backend: json`), so a
  plugin can depend on it; the session projection cache already persists through it. This is the
  right seam for a small mutable sidecar such as the control root a native bind adopted into.
- **@deepseek-ai/dsh-session plugin records — data that belongs in the session log.**
  `appendPluginRecord(session, type, data)` commits an ignorable event (type grammar:
  `plugin:` followed by lowercase slash-separated segments) that persists and is restored with the
  log; `pluginRecordOf(event)` reads it back from a live or restored event. It needs a real
  `Session` instance (the append path is a private-field method) and the record type must be
  declared by module augmentation of `PluginRecordMap`. Append-only, session-scoped: suited to
  history, not to a single current value.

An in-process `Map` receipt cannot survive a restart; whichever seam is chosen, the design is
"write the fact durably at the moment it becomes true, and re-read it where the fact is consumed".

For the cross-harness binding-root pointer the record key is the carrying session id AND its workspace — the same
pair the durable binding slot is keyed by — with session id, workspace and root in the value. A workspace-only key
is the tempting simplification and is wrong: two sessions in one workspace can hold different selected roots
(one picked an explicit per-call harness), so the unbound session would inherit the other's root and mis-attribute
or mis-clear. The consumer never lacks the session id — the ledger row and the native clear both carry it — so the
pair is exactly as discoverable as the slot it points at.

## Prompt-carried delegation contract and its recorded cost

`mstar:harness-rules` (`packages/dsh/src/gates/system-prompt.ts`) appends the delegation contract only while `agentTeams.isEnabled(agent)` is true for the carrying session. `dsh-base` mounts the `agentTeams` service even when Team mode is off, and `tool-agent-team` hides `team_task_*` per root until the mode is enabled — so service presence alone would name a board the session cannot write to. The check is read per assembly with the assembly's `agent`; the service may land after this plugin's apply on some compositions. The contract carries the facts otherwise reachable only through `mstar-host` → `skills/mstar-host/SKILL.md` (§ `dsh`), which a coordinator that is mid-task on something else does not open. Header-less prompts are still corrected by the hard dispatch/role gates via `execute_as`.

Recorded cost of that gate: on a NON-Team composition, where `subagent` is the delegation channel, the contract's dispatch-header rule is withheld. Under `hard` enforcement the dispatch/role gates still deny a header-less `subagent` prompt (`DEFAULT_DISPATCH_TOOLS`, declared in the dispatch.ts carrier leaf), but the default deployment is soft/warn-only, so there the rule is simply uncovered. Shipping the header rule unconditionally would close it; that is a separate behaviour change.

## Examples

- `packages/dsh/src/gates/dispatch.ts` — `TEAM_DISPATCH_TOOLS` carrier map + the non-terminal team
  branch before the `dispatchTools` match.
- `packages/dsh/src/gates/agent-flow.ts` — team post-execute branch (no settle at return), the
  subagent/end pairing, the activation normalization (started-not-settled), and the projected
  continuation row.
- `skills/mstar-iteration/SKILL.md` §2.6 — the wake-discipline hard rule.

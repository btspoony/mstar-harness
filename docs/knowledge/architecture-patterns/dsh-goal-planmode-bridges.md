---
module: packages/dsh
date: 2026-08-16
last_updated: 2026-12-17
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
tags:
  - dsh-goals
  - plan-mode
  - goal-lifecycle
  - advisory-only
  - root-agent
  - steering-helpers
related_components:
  - packages/dsh/src/gates/goal-bridge.ts
  - packages/dsh/src/gates/plan-mode-bridge.ts
  - packages/dsh/src/gates/steering.ts
  - packages/dsh/src/gates/workflow-selection.ts
applies_when:
  - registering a ctx.goals or ctx.planMode consumer in a dsh plugin
  - deciding whether a plugin may write host goal state
  - walking agent lineage to find root-like agents
plan_id: "<plan-id>, <plan-id>"
---

# dsh planMode mirror + advisory-only goal bridge

## Context

Two dsh integrations have different write postures:

- **planMode bridge** (`gates/plan-mode-bridge.ts`) is a one-way mirror of the harness Prepare window
  into host session state. It reads the selected ACTIVE execution workflow through
  `readExecutionWorkflowSource`, then mirrors a boolean through the structural `planMode` service.
- **goal bridge** (`gates/goal-bridge.ts`) is advisory-only. It observes durable `goal/change`
  envelopes and logs blocked-goal warnings; it never reads or writes goal state.

Upstream goal semantics make an automatic writer unsafe: `create`/`resume` arm a goal, `edit`
preserves activation and round/phase state, `pause`/`complete`/`block` disarm it, and the round
driver reacts to `active + armed + idle` without knowing whether a dispatched child owns the critical
path. A second scheduler can defeat a human pause or revive completed work.

## Guidance

- **Never write dsh goal state.** No `create`, `edit`, `complete`, `pause` or `resume`, no goals-service
  lookup, no round cap, and no switch that re-enables the removed mirror. A human pause is never
  overridden by mstar.
- **Warn once per qualifying goal-change envelope.** Require wire version 1 and a blocked operation or
  phase with a non-empty code, message and objective. Strip control characters and cap message,
  objective and code at 512, 512 and 128 characters. The warning points operators to
  `{HARNESS_DIR}/store.db` and `mstar issue list`; the retired project-register pointer is gone.
- **Plan mode reads only the selected lifecycle.** Selection comes from lease, control-worktree cwd,
  explicit pick, then a unique active workflow. An unbound multi-active session returns `undefined`
  and leaves plan mode alone; an unreadable or absent selection returns `false`. Never enumerate a
  directory and pick the first workflow.
- **The Prepare predicate has two guards.** The selected workflow's `compass_ref` must name its own
  `delivery-compass.md`, with matching `iteration_id` and `active|locked` status, and the selected
  execution snapshot must contain at least one `Todo` plan row.
- **Mirror only root-like agents.** `agent/created` and `subagent/start` re-evaluate the delegating
  root through `isRootLikeAgent` / `rootAgentOf`. The service's `set` is idempotent, so unchanged
  state is a `noop`; an absent service logs once and leaves the bridge inert.
- **Bound every lineage walk with a seen-set.** Abandon on any revisited session id, non-string
  parent, missing header or registry gap. A self-only cycle guard is insufficient.
- **Do not drive delivery with a goal round loop.** Use execution workflow state, dispatch gates and
  subagent settle notifications. A dispatched child owning the critical path means wait, not duplicate
  work against the same worktree.

## Why This Matters

Host session state outlives one mstar decision. An automatic goal writer can silently defeat an
explicit human pause and rerun scheduled work. The plan-mode mirror is safe only because its target
is a pure predicate over one selected execution lifecycle and its write is idempotent.

## When to Apply

Any future `ctx.goals` / `ctx.planMode` consumer, lineage walk, Prepare-window predicate, or proposal
to mirror or arm a goal from a plugin.

## Examples

- Source of record: `packages/dsh/src/gates/goal-bridge.ts`,
  `packages/dsh/src/gates/plan-mode-bridge.ts`, `packages/dsh/src/gates/workflow-selection.ts`, and
  shared helpers in `packages/dsh/src/gates/steering.ts`.

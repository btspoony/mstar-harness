# ADR: Delegate by context boundary, not by standing role

Status: proposed — context-partitioned delegation is the selected direction, but coordinator execution and protected dispatch authority need host-specific policy and evaluation.
Date: 2026-12-10
Scope: lead/coordinator execution, sub-agent selection, specialist roles, handoffs, and delegation mandates.

## Problem

Morning Star makes delegation a structural requirement. `skills/mstar-roles/references/project-manager.md:66` says the Lead never implements; `skills/mstar-dispatch-gates/SKILL.md:127` requires a full batch of role invokes before execution continues; `skills/mstar-dispatch-gates/SKILL.md:103` requires a writing specialist after selected Phase 1 roles. `skills/mstar-audit/references/pr-review.md:11` splits collection into domain seats before domain review. These rules make role boundaries a proxy for context boundaries.

A specialist starts with a fresh context and must read the assignment, relevant files and evidence again. If the lead could have completed a bounded unit in its existing context, delegation adds startup, a lossy summary and a second loop without adding information. If two specialists need the same repository facts, both may repeat the same reads. If the roles mirror an organization chart rather than the work's contexts, the routing decision is fixed before the task reveals its shape.

Mandatory delegation also conflicts with direct execution. A coordinator that is capable of a small fix but forbidden to write must create an Assignment and wait for another agent. That can be correct when isolation or independent review is required; it is not inherently better engineering.

There are real reasons to keep delegation. A fresh context can discard irrelevant history, parallel work can reduce wall-clock time, an independent reviewer can catch a blind spot, and a restricted child can have fewer permissions than its lead. The decision must preserve those properties without requiring a specialist for every unit of work.

The proposed direct-role capability-pack ADR (`docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md`) changes what a bound role loads. This record changes when work leaves the current context. Neither replaces the other.

## Proposal

Choose the execution shape from the context each part of the work needs. Standing roles describe capabilities and permissions; they are not mandatory stages.

- The active agent performs a bounded unit directly when the needed facts are already in its context, the work does not require isolation, and no independent control must review it.
- Delegate when a part needs a genuinely separate context, can proceed in parallel, benefits from fresh inspection, or must run with narrower permissions.
- Partition work by information boundary: owned files and interfaces, independent research question, protected control, or a result another agent can consume without replaying the whole conversation.
- Give a child the smallest complete handoff: objective, owned scope, relevant facts, constraints, completion criteria and the expected result. Do not require it to rediscover facts the lead already has.
- Prefer one agent with task-selected skills when splitting would only move the same context between specialists. Skill loading supplies a method without creating a new conversation.
- Keep independent review when the project's declared policy requires it or when the risk criteria select it. A reviewer is a separate control, not an honorary specialist stage.
- Preserve PM-only dispatch, anti-recursion, worktree isolation, ownership and acceptance authority. These are governance and write-safety boundaries, not claims that the coordinator is less capable.
- A lead may perform routine reversible coordination and implementation work only where its role policy and permissions allow it. Destructive, privileged, publishing and merging actions retain their existing authorization boundaries.

The default changes from "always fan out" to "fan out when the context or control boundary earns it." It does not ban delegation and does not let a child self-dispatch.

A retained specialist must name the capability or permission it contributes. A role that exists only to receive work the lead could do, with the same tools and context, is a candidate for conversion into a skill or an optional reviewer.

## Alternatives considered

- **Keep mandatory fan-out and the Lead-never-implements rule.** Preserves predictable routing and a strong coordination boundary, but makes every task pay for delegation and encodes role shape before task shape is known. Rejected as the universal default.
- **Let every agent implement and delegate freely.** Removes startup cost but loses dispatch ownership, anti-recursion, isolation and a clear acceptance owner. Rejected.
- **Replace all specialists with skills in one agent.** Works when one context can hold the methods, but removes fresh-context parallelism, independent review and permission narrowing. Rejected as a universal model.
- **Keep roles but make every invocation optional.** Reduces ceremony while preserving capability declarations; however, optional invocation alone does not explain which context boundary justifies a child. Rejected as incomplete.
- **Context-partitioned delegation (this proposal).** Preserves useful separation and removes mandatory handoffs. Chosen because context and control, not org shape, predict whether delegation adds value.

## Acceptance criteria

- Representative direct, parallel, review and protected-risk tasks show why execution stayed in the lead or moved to a child.
- A single-context bounded task can complete without an implementation Assignment when the active role's policy and permissions allow direct work.
- Parallel tasks have distinct contexts or write scopes, and a child's result is sufficient for the lead without rereading the full repository.
- Specialist procedures needed by a single agent are available through skills without creating a mandatory specialist conversation.
- PM-only dispatch, anti-recursion, worktree isolation, independent security controls and PM Acceptance remain enforced.
- Evaluation reports sub-agent count, repeated reads, handoff omissions, protected-risk failures, total usage and latency against the mandatory-delegation baseline.
- Any role removed as a mandatory stage has its unique permission or control mapped to a surviving owner.

## Risks

- **A capable lead may overreach.** Keep explicit permission and destructive-action boundaries in code where possible; direct execution is not authorization expansion.
- **A handoff may omit a decisive fact.** Require a compact contract with the facts the child cannot derive cheaply, and evaluate handoff completeness as well as final output.
- **Parallel work may duplicate reads.** Partition by owned information and record shared findings once; measure repeated reads rather than assuming delegation saves tokens.
- **Fresh-context review may disappear.** Retain independent review through explicit policy or risk selection; do not let a general preference for direct work waive it.
- **Hosts may not support a role's direct permissions.** The capability declaration and host policy decide what can run directly; an unsupported route delegates or stops rather than inventing authority.
- **Role migration can break existing workflows.** Keep public role identities stable during cutover and change routing semantics deliberately, with host regressions for every supported channel.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — mis-calibrated sub-agents and mandatory delegation.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — context-sized sub-agents, permission boundaries and specialist folds.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — redundant specialists and standing delegation mandates.

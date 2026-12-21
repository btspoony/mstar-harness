# ADR: Admit orche to repository-scoped collaboration writes

Status: implemented — orche owns top-level cross-session collaboration triage and escalation, so repository-scoped issue and milestone writes need the same lead seat already granted to `pm` and `mgr`.
Date: 2026-12-22

## Problem

`orche` patrols cross-session work, receives confirmed steering, and triages portfolio-level findings, but the collaboration store refused its issue and milestone writes (`project-manager` and `mgr` only). Operators had to relay confirmed repository-scoped findings through a separate lead seat, adding latency and losing the originating orchestration context. At the same time, plan-scoped issue writes, execution rows, branches, Done, and merge execution must remain PM-only because those boundaries carry delivery authority that `orche` never holds.

## Decision

Repository-scoped issue and milestone writes accept `orche` as an additional authorized lead seat alongside `project-manager` and `mgr`:

- `ISSUE_WRITE_SEATS` and `ISSUE_WRITE_SEAT_LIST` include `orche`, and `assertIssueWriteSeat` admits it with the actor recorded as `orche`.
- `orche` uses issue and milestone writes only for owner instruction, confirmed steering, or portfolio triage; read-only `wish` never auto-writes.
- `issueWriteSeat` remains unchanged and PM-only (`coordinator -> project-manager`); Layer 2 plan-scoped issue writes, execution-store writers, branch authority, Done, and merge execution remain PM-only.
- Command help, constraints, descriptions, and recovery strings name `project-manager`, `mgr`, and `orche` together; leaf and `drt` refusals remain.

## Alternatives considered

- **Keep issue and milestone writes restricted to `project-manager` and `mgr`.** Rejected because it forces `orche` to relay already-authorized repository-scoped triage through another seat, while the write itself carries no delivery, execution-store, branch, or merge authority.
- **Widen all issue writes, including Layer 2 plan-scoped and execution-store writes, to `orche`.** Rejected because Layer 2 plan sessions and execution rows encode delivery ownership; widening them would let cross-session orchestration bypass PM plans and store lifecycle authority.
- **Add a compatibility alias or separate orchestration-specific store path.** Rejected because the collaboration lane is already repository-scoped and actor-recorded; a second path or alias would split audit history and drift from the seat rule.

## Consequences

- Confirmed repository-scoped findings can be captured, triaged, linked, closed, or batched directly by `orche` with auditable `actor: "orche"` transitions, and milestones can be assigned with `--actor orche`.
- Layer 2 and delivery authority stay PM-only: `issueWriteSeat` still maps only `coordinator` to `project-manager`, and plan-scoped/execution-store/branch/Done/merge paths are unchanged.
- Skill contracts (`orche`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-audit`) state the widened repository-scoped actor set and its permission boundary consistently.
- **Reconsider if** `orche` repository-scoped writes bypass confirmed-outcome ownership or if boundary enforcement for Layer 2 and execution rows weakens.

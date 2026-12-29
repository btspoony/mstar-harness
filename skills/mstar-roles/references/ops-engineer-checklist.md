# High-Risk Operations Checklist

Role-owned checklist for `ops-engineer` § High-Risk Gate. It is a safety checklist, not a review seat or merge gate. Confirm each applicable item with concrete evidence before a high-risk operation; return `Blocked` on a missing control rather than treating informal chat as evidence.

## Authorization and blast radius

- Named owner authorized the exact operation, target environment, and time window.
- Target account, project, service, region, and resources are identified; no inferred production target.
- Blast radius, dependent systems, affected users, and rollback boundary are written down.
- Destructive or irreversible steps are isolated and explicitly confirmed at the point of risk.

## Preconditions and evidence

- Current state is captured from the authoritative source, with a timestamp and readable reference.
- Health, capacity, dependency, migration, and configuration preconditions are checked by supported commands.
- Inputs and artifacts have known provenance; no credentials or secret values appear in logs or reports.
- Pre-change checks distinguish pre-existing failure from change-induced failure.
- A same-scope verification command has an expected observable outcome before execution.

## Rollback and recovery

- Rollback target is concrete, available, and compatible with the current state.
- Rollback steps preserve required data and identify irreversible data changes separately.
- Recovery owner, stop condition, and escalation route are named.
- Verification after rollback is defined; success is not claimed from command completion alone.

## Execution and observation

- Execute one authorized step at a time; stop on an unexpected state.
- Record exact command, scope, exit status, and relevant output without secrets.
- Observe the expected external state change, not only process success.
- Monitor the agreed signals for the agreed window and disclose any gap.
- Leave the final state, evidence, and residual risk in the operations report.

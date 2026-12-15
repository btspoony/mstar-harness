# `codebase-arch-governance` direct card

## Entry

- Mode: `direct · writable`; View: `fullstack-dev`; one seat, no second seat.
- Authority: one closed batch per round inside the requested `path|subsystem`; no merge, destructive migration, plan file or workflow row.
- Dry-run: `dry-run` performs recon and returns the six inventories with the ranked candidates, writes nothing and claims no net-complexity figure.
- Gate: publish the batch AC before the first edit — every live caller accounted for, replaced path absent, behaviour baseline observed, settled rule constrained or authorized residual recorded.
- Escalation: a product or architecture decision, a destructive migration, or multi-plan work stops the round and hands off to the `pm` skill or the `pm-iteration` skill.
- Exit: `AC | Evidence | Result` table with each batch's move, removed path, caller churn, baseline, constraint and stop condition.
- Constraints: no batch without a completed recon; a caller the batch cannot migrate rejects the move; never leave the old and new path both live; never widen one batch into a rewrite; a candidate without a behaviour baseline is skipped with its missing evidence named.

## Inputs and triggers

- Input `[path|subsystem] [dry-run] [rounds N]`: a scope token narrows the round; `rounds N` is a positive integer, one batch by default, and a non-positive or non-integer value is refused — omit `rounds` or pass a positive integer.
- Invoking the command opts into the batches its budget allows without confirmation between them; it never authorizes merge, a destructive migration or a product/architecture decision.
- Open `batch` (`references/direct/architecture-governance.md`) before selecting the batch, for the six recon inventories, the seven properties, the rejection list and the closed-batch conditions.

## Workflow

1. Build the six-inventory recon with `file:line` evidence over the scope; an incomplete recon ends the round with the missing read named.
2. Rank candidate moves by total complexity — post-move code, caller churn, remaining prose — and take the cheapest.
3. Migrate every caller, delete the replaced path, prove the behaviour baseline, and land the settled rule on the strongest carrier or record the residual.
4. Report the batch and stop; an empty round reports recon and selects no batch.

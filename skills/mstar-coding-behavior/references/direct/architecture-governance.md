# Direct architecture batch selection

Detail for the `/codebase-arch-governance` writable pack. A batch is a change like any other: "the architecture needs it" never licenses widening one batch into a rewrite.

## Target state

Assume the product launched today with today's real requirements. Describe the codebase that state would have produced, then converge on it in safe, verifiable batches. That description is a direction, not a licence: a batch that cannot preserve shipped behaviour is a migration project needing its own plan and authority.

## Recon

No batch is selected before this recon exists. An incomplete recon blocks selection and names the missing evidence and the read that would close it. Six inventories, one row each, with `file:line` — or `spec:line ↔ code:line` for a deviation:

| Inventory | Question |
|---|---|
| Architecture map | Which modules exist, how do they run, on what stack? |
| Dependency graph | Which way do dependencies point, where are the cycles and shared mutable state? |
| State-ownership map | Who owns each mutable state, how long does it live, who reads and writes it? |
| Duplicate implementations | Which semantic has more than one implementation? |
| Technology options | Which responsibility is served by more than one stack or library? |
| Spec deviations | Where does the code depart from a recorded spec, ADR or contract? |

The recon is not a repository-wide test run.

## The seven properties

Single source of truth (one authority, or every caller restates it?); canonical implementation (one implementation, or a legacy path and its replacement both live?); deep modules (hide complexity behind a small interface, or forward calls?); cohesion and coupling (one responsibility, dependencies one way?); locality of change (one concept in one place?); deletion over accumulation (can the batch delete the replaced path?); enforceable architecture (is the settled rule machine-visible?).

## A batch is closed only when

- A behaviour baseline exists before the move.
- Every old implementation is migrated and deleted in the same batch. A live caller the batch cannot migrate rejects the move; leave the old path as the only path until a batch carries it.
- The batch reports its own complexity, not its line count: what the move removed (call sites, parallel paths, layers) and added (interface surface, indirection). A net deletion with a wider interface is usually a regression.
- The settled rule lands on the strongest available constraint or is recorded as a residual.

## Choosing the batch

Every candidate comes from the recon, not from memory of the last round. Take the lowest total complexity: post-move code, caller churn, and prose that must remain to cover what no constraint can see. A move that simplifies one module while scattering work across twelve callers is the cheapest local diff, not the cheapest move.

## Not a finding

Reject a candidate whose only justification is: a speculative seam; a file move with no ownership or dependency-direction change; merging concepts that merely look alike; condensed code trading readability for line count; a compatibility shim or dual-path period as the safe option; or a full suite rerun as evidence for a local move.

## Stop conditions

The round ends when the recon cannot be completed; no candidate survives the rejection list with an evidence-backed net reduction; the `rounds` budget is spent; or the next move needs a product decision, architecture decision or destructive migration — captured, then handed off. A candidate without a behaviour baseline is skipped, kept in the pool.

A direct round records this in a caller-scoped report: batch list, per-batch evidence, accepted structural decisions, residuals and the optimisation pool. No plan row, workflow row or issue store is written.

**Direct stop path:** when a migration or decision needs issue capture, keep the candidate and its evidence, stop that item, and return a capture handoff — batch, caller/path, reason, proposed issue text — to the caller.

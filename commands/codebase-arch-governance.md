---
name: codebase-arch-governance
description: "Converge a codebase toward the shape its current requirements would have produced, in closed batches: audit, take the lowest-total-complexity move, migrate every caller, delete the replaced path, lock the rule. Never half-migrates."
agent: drt
input: "[path|subsystem] [dry-run] [rounds N]"
---

# Architecture Governance

## Entry

- Work mode: `direct · writable`
- View: `fullstack-dev`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/fullstack-dev-shared.md` → `mstar-coding-behavior` → `references/architecture-governance.md` · `mstar-conventions` (path symbols) · `mstar-audit` → `references/codebase-audit.md` § scope variants (`simplify`) as the ranking rubric · `mstar-doc-corpus` → `references/adr.md` when a structural decision is promoted
- Exit: AC evidence report

Governance, not a rewrite: the codebase is converged batch by batch, and every batch leaves the product working with one path per semantic. A batch that adds an abstraction, directory or interface without migrating its callers, or that leaves the replaced implementation alive beside the new one, is not progress and is rejected.

**Procedure SSOT** → `mstar-coding-behavior` → `references/architecture-governance.md` (target state, the seven properties and their owners, closed-batch conditions, batch selection by total complexity, rejected moves, stop conditions).

## Execute

1. **Discover.** Resolve the round's budget once before any batch: `rounds N` (a positive integer) when the invocation states it, one batch when it does not; a value that is not a positive integer is refused with the offending value and both retries (omit the token, or pass a positive integer such as `rounds 1`). Then perform the recon of `mstar-coding-behavior` → `references/architecture-governance.md` § Recon in this session, over the whole codebase or over the `path|subsystem` scope when that token is given; a recon that cannot be completed stops here, names the missing evidence and the read that would close it, and selects no batch — reported in the response with nothing written when `dry-run` was given. Then rank candidate moves from that recon by the `simplify` rubric (`mstar-audit` → `references/codebase-audit.md`), keeping only evidence the reads produced and only candidates inside the `path|subsystem` scope when that token is given. `dry-run` returns the six inventories with the ranked candidates and the already-observed baseline in the response, then exits, writing nothing — no audit run directory, report or evidence file, scout dispatch, issue capture, ADR write, edit, or claimed net-complexity figure. Otherwise run the same pass as a read-only audit, keep its evidence, and record the six inventories in the response or a reused audit report.
2. **Select one batch.** Take the candidate with the lowest total complexity per `mstar-coding-behavior` → `references/architecture-governance.md` § Choosing the batch, and drop every candidate its § Not a finding list rejects. One batch per round.
3. **Publish the AC list.** Before the first edit, publish the batch's AC from the closed-batch conditions — every live caller accounted for, the replaced path absent, the behaviour baseline observed, the rule landed on a constraint or recorded as an authorized residual — plus the behaviour-preservation gates of `mstar-audit/references/codebase-audit.md` § Write the report. A caller the batch cannot migrate rejects the whole move; the old path is never kept alive beside the new one.
4. **Execute and lock.** Land the settled rule on the strongest available constraint (`constraint-ladder.md`) or record an authorized residual. A batch that is not a complete move is not progress and is not reported as one.
5. **Next batch.** Record the batch's net complexity, then check the round's budget — the only stop that needs no fresh candidate list; spent, the round ends. If it remains, re-run discovery over the current tree and only then apply the candidate stops (no eligible move, or the next move needs a decision), so an accepted batch can make a move eligible that the previous ranking could not see. Invoking this command opts into the batches its budget allows without a confirmation prompt between them; it is never approval for a merge (that authorization belongs to the delivery path), a destructive migration, or a product or architecture decision. A destructive migration or a required product or architecture decision captures an issue and ends the round per that reference's § Stop conditions.

No plan file, workflow row or Done is written by this entry: the round's carrier is this session's response, plus a reused audit report when one exists.

## Close-out

For a round that did not exit at `dry-run`, report each batch as: the move; the parallel path, scatter or layer it removed; the caller churn; the behaviour baseline that proved preservation; the constraint now holding the rule or the residual it left; and the stop condition that ended the round — then the `AC | Evidence | Result` table for the batch's AC list. When the round selects no batch, the response carries the recon and that outcome; no plan is created for an empty round. When the round ends on its budget or a needed decision, the previous ranking is stale: capture as issues only leftovers whose evidence still applies to the final tree — an earlier read the last batch did not invalidate, or a confirmation made after it (`mstar-project-governance` § Issue capture) — and list the rest as leads that need a fresh ranking in the next run; never rescan solely to close the round. Accepted structural decisions live in `{ADR_DIR}`.

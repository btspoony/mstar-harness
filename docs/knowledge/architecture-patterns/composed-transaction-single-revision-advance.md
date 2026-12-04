---
module: engine transaction boundary (issue capture/link/close composed with execution coordination)
date: 2026-09-21
last_updated: 2026-12-04
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "composing two domains' writes into one transaction on the DB authority"
  - "a helper that used to own its own transaction is called from inside a larger one"
  - "a spec says a multi-domain transaction advances a shared revision once"
tags:
  - transactions
  - revision-arithmetic
  - composed-writes
  - authority
---

# One accepted transaction advances the shared revision once — make composed helpers participate, never bump

## Context

Execution and collaboration writes compose into single SQLite transactions: a residual operation captures issue rows, occurrence links and plan links from inside the execution transaction that owns the operation. Each authority already had its own revision counter, and the helpers that mutate it were written when each owned its own transaction. Under composition the naive call graph advances the shared counter **once per helper call**, while the contract is **one** advance per accepted multi-domain transaction.

## Guidance

- **Name the owner of the advance.** The enclosing transaction owns it; composed bodies participate. The shape is an explicit caller-owned handle — `ComposedTransactionRevision { entryStoreRevision, committedStoreRevision }` — threaded as an optional parameter into `captureIssueOn`, `linkIssueOn` and `closeIssueOn`, never a module-level flag, an "already bumped" boolean, or a second counter.
- **Keep the public verb unchanged.** A public one-transaction helper called directly still bumps the counter itself. The optional handle is the *only* difference between the two callers — no behaviour change, no signature change for existing callers.
- **Prefer an optional parameter over a field on the authorization struct.** Putting the handle on the object that public calls also construct would let a crafted public call suppress its own advance at runtime. A parameter cannot be reached that way.
- **Read back the revision the transaction actually produced** when the caller needs it for a receipt or a token — do not re-derive it from a pre-transaction snapshot. A receipt that reports a pre-advance revision is not a witness of the committed change: the accepted transaction's own writes may have advanced the counter after the snapshot taken at `BEGIN`. `readExecutionStateGraph` therefore re-reads `execution_meta` inside the caller's transaction (a terminal close advances the root revision through `recordRootMembershipLoss` after that snapshot), and a composed issue body is handed the revision the frame committed at, which it reports rather than bumping again.
- **Check the arithmetic on the no-op and replay branches too.** A retry with a fresh operation id that returns the unchanged row still consumed revisions elsewhere; a first accepted no-op that returns the pre-advance token violates the same rule as an over-bumping helper. Decide explicitly whether a no-op is "an accepted operation" (advance once, witness it) or "exact replay" (advance none, record nothing) — and assert the choice.
- **Assert deltas, not values.** The regression that catches this class is `revision_after − revision_before === 1` for one accepted multi-domain transaction, `=== 0` for an exact replay, and a token-difference assertion (`returned.token !== pre_token`) plus a rejection of the pre-token afterwards. Value assertions are what let the defect ship: they pin whatever the implementation happened to produce.

## Why This Matters

The revision counter *is* the CAS token basis. Over-bumping is not merely wasteful: it invalidates tokens a caller legitimately holds, so a correct caller's next operation fails while the operation that over-bumped appears to succeed. Under-bumping is worse — it lets a caller submit a second mutation with a token that should have been consumed. Both directions were found by review, not by tests, because the tests asserted values rather than deltas.

## When to Apply

Any composed write across the execution and collaboration authorities; any helper whose callers change from "owns a transaction" to "called inside a larger transaction"; any receipt or token that is supposed to witness a revision advance.

## Examples

- **Residual composition.** The `residual-add` operation in execution coordination computes `entryStoreRevisionOf(handle.db)` and a single `advanceCollaborationRevision(handle)` before its loop, builds one `ComposedTransactionRevision` from those two values, and passes that same handle into `captureIssueOn` for every residual entry, joining the caller's advance instead of advancing per entry. Public issue verbs keep their own single bump.
- **Terminal close-out receipt.** `readExecutionStateGraph` reads `execution_meta` from the transaction that performed the transition rather than reusing the snapshot read at `BEGIN`, so the receipt carries the committed root revision and its timestamp — the token the caller stores back as CAS.

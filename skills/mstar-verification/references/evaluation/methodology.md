# Evaluation methodology

## Establish the promise

For advisory work, reconstruct the actor, starting condition, intended change, exclusions and success signal from the original request and confirmed corrections. For blind review, use the confirmed Goal Contract in the packet. State the observation that would falsify each claim before reading the proposed solution or any other judgment.

Compare the reconstructed promise with the Goal Contract and revision when present. Flag omissions, invented goals and means mistaken for outcomes; do not silently substitute one text for another.

## Judge the evidence

For each locked criterion, identify its declared expectation and evidence type. Inspect the supplied inputs, oracle, assertions, coverage and provenance. Ask whether a plausible wrong implementation — constant success, wrong recipient, partial write, stale screen — would pass. Treat truncation, skipped cases and missing provenance as uncovered claims.

For deterministic behavior, express precondition, operation, observable postcondition and forbidden side effects. Partition valid, boundary and invalid inputs. For stateful behavior, list reachable states and transitions, an invariant and any progress obligation with its assumptions. Try the shortest breaking sequence, including retry, cancellation or reordering where relevant. For a transformation, use an independent example or invariant relation; never derive the oracle from the implementation under judgment.

One trace illustrates a case. A bounded state exploration covers only its declared states, schedules and depth. Claim a proof only for a supplied specification, assumptions and checked proof that entail the goal; name any gap to the running product.

## Keep comparisons independent

Judge goal fit separately from prototype fidelity. A faithful rendering of a bad idea can fail the goal; a better outcome can still violate a confirmed interaction. Missing, stale or incomparable evidence proves neither side. Route a conflict to PM for a product decision rather than averaging it away.

## Return

Freeze one row per goal/criterion before seeing other conclusions:

| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |
|---|---|---|---|---|---|

Use `match`, `mismatch` or `missing` independently for each comparison; `N/A` only where no prototype applies. Account for goals without criteria. Separate a witnessed failure from a hypothetical counterexample. State checkpoint, evidence scope, revisions, limitations and independence issues. End with the most consequential unanswered question, or why the evidence discriminates and no more checking is needed.

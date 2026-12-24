# Evaluation methodology

## Establish the promise

For advisory work, reconstruct actor, start, intended change, exclusions and success signal from the original request and confirmed corrections. For blind review, use the packet's confirmed Goal Contract. State each claim's falsifying observation before reading the proposed solution or other judgment.

Compare the promise with the Goal Contract/revision when present. Flag omissions, invented goals and means mistaken for outcomes; never silently substitute texts.

## Judge the evidence

Per locked criterion, identify declared expectation and evidence type. Inspect supplied inputs, oracle, assertions, coverage and provenance. Ask if a plausible wrong implementation — constant success, wrong recipient, partial write, stale screen — would pass. Truncation, skipped cases and missing provenance are uncovered claims.

For deterministic behavior, express precondition, operation, observable postcondition and forbidden side effects; partition valid/boundary/invalid inputs. For stateful behavior, list reachable states/transitions, an invariant and any progress obligation with assumptions. Try the shortest breaking sequence, including relevant retry, cancellation or reordering. For a transformation, use an independent example or invariant relation; never derive the oracle from the implementation under judgment.

One trace illustrates a case; bounded state exploration covers only declared states, schedules and depth. Claim proof only for a supplied specification, assumptions and checked proof entailing the goal; name gaps to the running product. Use layered reading for large/media evidence (`execution/methodology.md` § Read in layers) and per-cell pointers (`shared/evidence-contract.md` § Cell-level citations); unpointed cells are uncovered.

## Keep comparisons independent

Judge goal fit and prototype fidelity separately. A faithful rendering of a bad idea can fail the goal; a better outcome can violate a confirmed interaction. Missing, stale or incomparable evidence proves neither side. Route conflicts to PM for a product decision, not averaging.

## Return

Freeze one row per goal/criterion before other conclusions:

| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |
|---|---|---|---|---|---|

Use `match`/`mismatch`/`missing` independently per comparison; `N/A` only without a prototype. Cover goals without criteria. Separate witnessed failure from hypothetical counterexample. State checkpoint, evidence scope, revisions, limitations and independence issues. End with the most consequential unanswered question, or why evidence discriminates and needs no more checking.

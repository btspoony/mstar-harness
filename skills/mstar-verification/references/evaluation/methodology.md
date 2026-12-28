# Evaluation methodology

## Establish the promise

For advisory work reconstruct actor, start, intended change, exclusions and success signal from the request and confirmed corrections; for blind review use the packet's confirmed Goal Contract. State each claim's falsifying observation before reading the solution or other judgment.

Compare promise with Goal Contract/revision when present; flag omissions, invented goals and means-for-outcomes; never silently substitute texts.

## Judge the evidence

Per locked criterion, identify declared expectation/evidence type; inspect inputs, oracle, assertions, coverage, provenance; ask if a plausible wrong implementation (constant success, wrong recipient, partial write, stale screen) passes. Truncation, skipped cases and missing provenance are uncovered.

For deterministic behavior, state precondition, operation, observable postcondition and forbidden side effects; partition valid/boundary/invalid inputs. For stateful behavior, list reachable states/transitions, invariant and progress obligation with assumptions; try the shortest breaking sequence including retry/cancellation/reordering. For transformations, use an independent example/invariant relation, never an oracle from the implementation under judgment.

One trace illustrates a case; bounded exploration covers only declared states/schedules/depth. Claim proof only for the supplied spec, assumptions and checked proof entailing the goal; name gaps. For large/media evidence use layered reading (`execution/methodology.md` § Read in layers) and per-cell pointers (`shared/evidence-contract.md` § Cell-level citations); unpointed cells: uncovered.

## Keep comparisons independent

Judge goal fit/prototype fidelity separately; a faithful rendering of a bad idea can fail the goal, a better outcome can violate a confirmed interaction. Missing, stale or incomparable evidence proves neither side. Route conflicts to PM for a decision, not averaging.

## Return

Freeze one row per goal/criterion before other conclusions:

| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |
|---|---|---|---|---|---|

Use `match`/`mismatch`/`missing` per comparison; `N/A` only without a prototype. Cover goals without criteria; separate witnessed failure from hypothetical counterexample. State checkpoint, scope, revisions, limitations, independence. End with the most consequential unanswered question, or why evidence discriminates and needs no more checking. Single bounded round: stop at declared budget or complete scope; record uncovered claims as `missing`, never re-open; inherit host default model, no default cross-family switch.

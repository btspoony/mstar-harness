# Evaluation methodology

## Establish the promise

Reconstruct actor, start, change, exclusions and success signal from the request/confirmed corrections (or blind packet Goal Contract). State falsifying observations before reading solution or prior judgment.

**Anti-rubber-stamp:** cross-check the original request/issue against producer-declared `non-goals` FIRST to catch dropped core scenarios; never just tick producer promises. Flag omissions, invented goals and means-for-outcomes without silently substituting texts.

## Judge the evidence

Inspect inputs, oracle, assertions, coverage and provenance per criterion; ask if a plausible wrong implementation passes. Truncation, skipped cases and missing provenance stay uncovered.

**Hard blockers:** apply the canonical list in `shared/evidence-contract.md` § Hard blockers (never `on-track`/`match` or ad-hoc `PASS-WITH-NOTES`; emit `impl-drift`/`mismatch`/`evidence-missing` when supplied evidence exposes them; route diff-only checks outside blind packets to the producer/coordinator).

**Shell-less verifier:** without shell/exec tools, stay read-only (never delegate or run tests/builds) and mark unrun build/test/runtime claims `missing`/unverified (never `on-track`/`match` or silent `PASS`); return the gap to the coordinator for an authorized producer to run.

Deterministic: partition valid/boundary/invalid inputs (pre/op/post, forbidden side effects). Stateful: invariants, progress obligation with assumptions, shortest breaking sequence (retry/cancel/reorder). Transforms: independent oracle. Layered reading (`execution/methodology.md` § Read in layers) and per-cell pointers (`shared/evidence-contract.md` § Cell-level citations); unpointed cells stay uncovered.

One trace illustrates a case; bounded exploration covers only declared states/schedules/depth. Claim proof only for the supplied spec, assumptions and checked proof entailing the goal; name gaps.

## Keep comparisons independent

Judge goal fit and prototype fidelity separately; missing, stale or incomparable evidence proves neither. Route conflicts to PM, never average.

## Return

Freeze one row per goal/criterion before conclusions: `| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |`.

Use `match`/`mismatch`/`missing` (`N/A` only without prototype); cover goals without criteria; separate witnessed failure from hypothetical counterexample. State checkpoint, scope, revisions, limitations, independence, and key unanswered question. Single bounded round: stop at budget/scope; record uncovered claims as `missing`, never re-open; inherit host default model, no default cross-family switch.

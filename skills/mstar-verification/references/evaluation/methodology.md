# Evaluation methodology

## Establish the promise

Reconstruct actor, start, change, exclusions and success signal from the request/corrections (or blind Goal Contract). State falsifiers before reading solution or prior judgment.

**Anti-rubber-stamp:** cross-check original request/issue against producer-declared `non-goals` FIRST to catch dropped core scenarios; never just tick producer promises. Flag omissions, invented goals and means-for-outcomes without substituting texts.

## Judge the evidence

Inspect inputs, oracle, assertions, coverage and provenance per criterion; ask if a plausible wrong implementation passes. Truncation, skipped cases and missing provenance stay uncovered.

**Hard blockers:** apply `shared/evidence-contract.md` § Hard blockers (never `on-track`/`match` or ad-hoc `PASS-WITH-NOTES`; emit `impl-drift`/`mismatch`/`evidence-missing` when supplied evidence exposes them; route blind-omitted diff-only checks to the producer/coordinator).

**Shell-less verifier:** stay read-only; unrun build/test/runtime claims stay `missing` (never `on-track`/`match` or silent `PASS`). Return the gap for an authorized producer.

Deterministic: valid/boundary/invalid inputs, pre/op/post and forbidden effects. Stateful: invariants, progress obligation, shortest breaking sequence (retry/cancel/reorder). Transforms: independent oracle. Layered reading (`execution/methodology.md` § Read in layers); per-cell pointers (`shared/evidence-contract.md` § Cell-level citations); unpointed cells stay uncovered.

One trace illustrates a case; bounded exploration covers declared states/schedules/depth. Claim proof only for the supplied spec, assumptions and checked proof entailing the goal; name gaps.

## Keep comparisons independent
Judge goal fit and prototype fidelity separately; missing, stale or incomparable evidence proves neither. Route conflicts to PM, never average.

## Return

Freeze one row per goal/criterion before conclusions: `| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |`.

Use `match`/`mismatch`/`missing` (`N/A` only without prototype); cover goals without criteria; separate witnessed failure from hypothetical counterexample. State checkpoint, scope, revisions, limitations, independence and key question. One bounded round: stop at budget/scope; uncovered claims stay `missing`; inherit host default model, no default cross-family switch.

Optional `scoring-rubric.md` derives `verify-scorecard-v1.0-beta.1`: anti-dilution health plus independent confidence/caps, recorded by the owning workflow via `--scorecard-file`; blind packets exclude prior scorecards. `beta / uncalibrated` scores are advisory, never release.

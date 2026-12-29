# Evaluation methodology

## Establish the promise

Reconstruct actor, start, change, exclusions and success signal from the request/confirmed corrections (or blind packet Goal Contract). State falsifying observations before reading solution or prior judgment.

**Anti-rubber-stamp:** cross-check the original request/issue against producer-declared `non-goals` FIRST to catch dropped core scenarios; never just tick producer promises. Flag omissions, invented goals and means-for-outcomes without silently substituting texts.

## Judge the evidence

Inspect inputs, oracle, assertions, coverage and provenance per criterion; ask if a plausible wrong implementation passes. Truncation, skipped cases and missing provenance stay uncovered.

**Hard blockers** (emit `impl-drift`/`mismatch`/`evidence-missing`, NEVER `PASS-WITH-NOTES`):
- Undeclared runtime deps, `peerDependencies` or lockfile violations (even if workspace builds transitively).
- Untested core entry wiring (`apply()`/mount/CLI dispatch) where removing it leaves new tests green.
- Single-event happy-path tests missing multi-event sequences and negative no-op controls for stateful/repeated/conditional flows.
- Speculative wrapper modules, dead fields, or test-only production overrides/toggles without a current requirement.

**Shell-less verifier:** without shell/exec tools, mark unrun build/test/runtime claims `missing`/unverified (never silent `PASS`) unless routed via shell-capable RO execution (`mstar-host/references/hosts/agy.md` `TypeName: "self"` + RO discipline).

Deterministic: partition valid/boundary/invalid inputs (pre/op/post, forbidden side effects). Stateful: check invariants and shortest breaking sequence (retry/cancel/reorder). Transforms: use an independent oracle. Apply layered reading (`execution/methodology.md` § Read in layers) and per-cell pointers (`shared/evidence-contract.md` § Cell-level citations); unpointed cells stay uncovered.

## Keep comparisons independent

Judge goal fit and prototype fidelity separately; missing, stale or incomparable evidence proves neither. Route conflicts to PM, never average.

## Return

Freeze one row per goal/criterion before conclusions: `| Goal / criterion | Scenario and observable expectation | Evidence pointer and observation | Goal result | Prototype result | Counterexample or gap → smallest next check and owner |`. Use `match`/`mismatch`/`missing` (`N/A` only without prototype); separate witnessed failure from hypothetical counterexample. State checkpoint, scope, revisions, limitations, independence, and the key unanswered question. Single bounded round: stop at budget/scope; never re-open; inherit host default model.

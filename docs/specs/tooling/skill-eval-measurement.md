# Tooling: skill evaluation measurement

## Scope

This page describes the current `scripts/skill-eval` measurement contract: frozen preparation, recorded execution, report aggregation, and same-configuration comparison. It covers token arithmetic, friction proxies, static surface measurements, comparison identity, and model-identity limits. It does not define an evaluation cohort, select a model, or establish a token-reduction result.

## Current state

The harness has four programmatic stages and no CLI:

| Stage | Owner | Result |
| --- | --- | --- |
| Prepare | `prepareManifest` | A frozen case set, fixtures, and manifest after all validation succeeds. |
| Run | `executeManifest` | Recorded subprocess evidence and resumable per-unit state. |
| Report | `report.ts` exports | JSON and Markdown aggregation over recorded evidence, without model calls. |
| Compare | `compareRunDirectories` | A read-only comparison of two run-directory reports. |

Run-side writes must resolve strictly inside `<repoRoot>/.tmp/skill-eval/`. Invalid input exits `2` with zero spawns; prepare completes validation before creating its disposable root. Run and report refuse a manifest outside that containment boundary.

### Usage and token arithmetic

`usageBasis` is required at prepare time and has no inferred default:

- `per_turn` enables totals only when every usage event has finite `input_tokens`, `cached_input_tokens`, `output_tokens`, and `reasoning_output_tokens`.
- `cumulative` and `unknown` keep totals `null`; raw usage events remain preserved.
- `totalTokens = inputTokens + outputTokens`.
- `cachedInputTokens` is a subset of input and `reasoningOutputTokens` is a subset of output. Neither subset is added a second time.
- A missing counter, missing expected turn, or pending unit keeps the affected total `null` with coverage counts and a reason. A report total requires complete attributable usage for every requested unit.

### Friction proxies

`deriveFriction` publishes observations rather than semantic judgments:

- `refusalProxy`: a scanner-observed structured refusal. A final-response refusal counts once only when no tool call already supplied one.
- `retryProxy`: a repeated whitespace-normalized command after an observed failure; a failed repeat may open another retry observation.
- `repeatedReadProxy`: each reissued read-shaped command after its first occurrence, including failed reads.
- `unknownOutcome`: invocations whose outcome cannot be determined, counted separately from success and failure.

### Static surface measurements

`closureBytes` sums the UTF-8 lengths of a variant's pinned closure entries under `skills/`, the repository-root `AGENTS.md`, and `commands/`. The ambient-only `minimal` variant has an empty closure.

`toolSchemaBytes` uses the `mcp-folded-family-tools` basis: each published folded family tool is serialized as `{toolName, description, descriptorView}` under the default stdio connection. It measures the same publication projection used by registration, not raw descriptor inputs. CLI-only commands and family internals are excluded.

Both values are static model-facing surface indicators. Neither proves how many bytes or tokens a model loaded. Prepare records the measurement source commit and dirty state and refuses an unestablished or dirty measured tree; authored-corpus validation is the explicit exception because it does not prepare a run.

### Comparison identity

`compareRunDirectories` reads only each run's `report.json`, performs no writes and no model calls, and requires equality of:

- report schema and CLI path, version, and help identity;
- requested and observed model;
- ambient measurement, timeout, interleave seed, cases identity, and heldout identity;
- sandbox, usage basis, manifest and request repeats;
- requested split, variant set, and unit set.

Variant order and unit-row order do not matter. `plan`, `sourceRefs`, `configHash`, `manifestHash`, `generatedAt`, and model-reason text are excluded because labels and source references are expected to differ between baseline and candidate.

A matching pair returns grade counts and candidate-minus-baseline deltas or ratios for token totals, success, the three friction proxies, closure bytes, folded tool-schema bytes, and successful-unit latency p75. Ratios are `null` when either side is missing or the baseline is zero, with the reason recorded. Closure deltas include only requested variants; a requested variant without a measurement keeps its value and delta `null`.

### Model identity

`requestedModel` is an operator declaration. `observedModel` is populated only when the event stream exposes model identity; recorded Codex streams without that field keep it `null` with a reason. Comparison checks equality of both fields, but two `null` values do not prove that the same model ran. A fixed-model efficacy claim requires observed identity, and a token delta requires a defensible `usageBasis`.

## Invariants

- Raw usage evidence is preserved; aggregation never fabricates missing counters as zero.
- Numeric totals require complete per-turn attribution.
- Cached and reasoning subsets are reported, never double-counted.
- Friction proxies remain distinguishable from semantic outcome judgments.
- Static closure and schema bytes are never presented as model-token proof.
- Comparison is read-only and refuses mismatched execution identity rather than normalizing it away.
- Unknown observed model identity remains an explicit limitation, not an inferred match.

## Where it lives

| Concern | Location |
| --- | --- |
| Stage and operator contract | `scripts/skill-eval/README.md` |
| Frozen manifest and fixtures | `scripts/skill-eval/manifest.ts`, `scripts/skill-eval/cases.json` |
| Execution and raw evidence | `scripts/skill-eval/runner.ts` |
| Token arithmetic and friction proxies | `scripts/skill-eval/metrics.ts` |
| Report aggregation | `scripts/skill-eval/report.ts` |
| Same-configuration comparison | `scripts/skill-eval/compare.ts` |
| Scoped behavior suites | `scripts/skill-eval/*.test.ts` |

## Change obligations

- A changed stage boundary, write-containment rule, exit convention, or exported entry point updates this page and the operator README in the same change.
- A changed usage basis, counter, arithmetic rule, completeness requirement, or friction definition updates this page and the metric tests in the same change.
- A changed closure or tool-schema projection updates this page and its measurement tests in the same change.
- A changed comparison field or exclusion updates this page and the comparison tests in the same change.
- A newly observable model-identity field updates the identity limit stated here; it does not retroactively turn historical `null` observations into proof.

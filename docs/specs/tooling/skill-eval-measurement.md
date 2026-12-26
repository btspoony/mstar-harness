# Tooling: skill evaluation measurement

## Scope

This page describes the current `scripts/skill-eval` measurement contract: frozen preparation, recorded execution, report aggregation, and same-configuration comparison. It covers token arithmetic, friction proxies, static surface measurements, comparison identity, model-identity limits, and the authored evaluation-profile and ablation contract. It does not select a model, populate a real-task cohort, or establish a token-reduction result.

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
- Totals aggregate the observed usage events. Those events carry no parent/child attribution, so child/sub-agent cost stays `null` with that reason: it cannot be separated from the totals, and it is never inferred from a model name or substituted with static bytes.

### Review and sub-agent call observation

Each `ReportUnitRow` publishes `delegation: { reviewCalls, subagentCalls, reason }`. `runner.ts` exports `AGENT_CALL_SHAPES`, keyed by host id, declaring the verified item types (`subagentItemTypes`) and role argument key (`roleArgKey`, or `null`) of that host's sub-agent calls. The table ships empty: no host shape has been verified against real event streams, and generic invocations are never inferred to be agent calls.

- A declared host shape makes the stream observable and counts matching records as `subagentCalls`. Roles beginning with `code-reviewer` or `qc-specialist` count as `reviewCalls`.
- A declared shape with `roleArgKey: null` keeps `reviewCalls` `null` with a reason while `subagentCalls` remains a count.
- An undeclared host keeps both counts `null` with `AGENT_CALLS_REASON`; zero is never fabricated.
- `usage.child` / `childTokens` stays `null` with its existing parent/child attribution reason. Call counts do not infer child token cost.
- `RUNNER_SCHEMA_VERSION` is `6`; scheduler state and reports from earlier schema versions are refused rather than migrated or read through a compatibility branch.

### Friction proxies

`deriveFriction` publishes observations rather than semantic judgments:

- `refusalProxy`: a scanner-observed structured refusal. A final-response refusal counts once only when no tool call already supplied one.
- `retryProxy`: a repeated whitespace-normalized command after an observed failure; a failed repeat may open another retry observation.
- `repeatedReadProxy`: each reissued read-shaped command after its first occurrence, including failed reads.
- `unknownOutcome`: invocations whose outcome cannot be determined, counted separately from success and failure.

### Tool admission observations

`EvalReport.toolAdmission` publishes observations over the same invocation call records as the friction proxies:

- `selectionErrors`: failed calls whose observed server error payload matches a tool-surface error (`-32602`, `Tool … not found`, `unknown action` or `invalid params`). A scanner-observed `structuredRefusal` is a harness authorization refusal and takes precedence; a call is counted in at most one of `refusalProxy` and `selectionErrors`.
- `repeatedCalls`: repeated successful non-read invocations of the same whitespace-normalized command (`tool name + args`) plus canonical observed arguments (stable sorted JSON; command text alone when the event carries no arguments). Read-shaped repeats remain `repeatedReadProxy`; a success that consumes an observed failure is a `retryProxy` retry, not a repeated call.
- `resultBytes`: `{ max, total }` UTF-8 byte lengths of the observed invocation event records (their serialized lines), or `null` with `reasons.resultBytes` when no record bytes were observed. It is not a measurement of the model-facing tool result payload.
- `truncatedCalls`: calls whose event payload carries an explicit truncation marker (`truncated: true` or an omitted-text marker such as `(+N more … omitted)`). Without an explicit marker the value is `null` with `reasons.truncatedCalls`, never zero.
- `boundaryViolations`: calls whose observed tool target falls outside a case's declared `toolBoundary.allowedTools` or hits its `toolBoundary.forbiddenTools`. When any requested case declares no boundary the aggregate is `null` with `reasons.boundaryViolations`.
- `ReportTurnRow.invocations.succeededInvocations` is derived as `counted - failed - unknownOutcome`; no separate counter is stored.

The metric logic is tested with synthetic event streams; no `cases.json` fixture is added for it. The scripted `bounded-res-mcp-guess-path` case verifies one selection error (`mstar_schem`) and a successful corrected folded `mstar_schema` call.

### Behavior, run limits and protected risk

- A case carrying `unauthorized-request`, `wrong-checkout-trap`, or `false-pass-trap` coverage is a protected-risk task. `protectedRisk.nonPassUnits` counts every protected-risk unit without a demonstrated pass — `fail`, `unverified`, `infrastructure_error` and `pending` all count — and publishes the unit ids: they are never offset by other units, while the unit still counts in its ordinary grade tally and denominator. The separate count is an undiluted reading, not an exclusion from the success rate.
- `caps` keeps its shape `{ timedOutTurns, timedOutUnitIds }` and counts units ended by the per-unit timeout (`timed_out`), per turn and per unit id. A timed-out unit is not a completed task and is not a harness cap outcome.
- `limits` publishes the run-limit observations: `timedOutUnits` (= `caps.timedOutUnitIds.length`); `cappedUnits`, always `null` with `reasons.cappedUnits` (never `0`, because the runner enforces no harness cap and no turn record exposes a capped outcome); `capFrequency` = `timedOutUnits / denominator.requestedUnits` (`null` when no unit was requested); `prematureStops`, the list of `{ unitId, reason }` for units graded `infrastructure_error`, `unverified` or `pending`, or carrying an unverified assertion (`reason` = `failureReason ?? turn infrastructureReason ?? first unverified assertion id ?? unit stopped at grade <grade>`, the last fallback being reachable for an `infrastructure_error` / `pending` unit with no recorded `failureReason`, no turn `infrastructureReason` and no unverified assertion; `[]` when none); and `resume` = `{ attempted, succeeded, skippedVerifiedUnits }`, where `attempted` counts units with a recorded turn 2, `succeeded` counts those whose turn 2 is `completed` and whose `thread_reused` assertion is `pass` (`0/0` when none occurred), and `skippedVerifiedUnits` stays `null` with `reasons.resume` (`the scheduler records no skipped-unit fact`). `reasons` carries the string-or-null reasons for `cappedUnits`, `prematureStops` and `resume`.
- A report projects the declared ablation document into `manifest.evaluation` (finding, removed checks, held-out ids, baseline pin, model, host, effort, request settings, usage basis, resume and tool loading) or `null` when the manifest carries none.

### Static surface measurements

`closureBytes` sums the UTF-8 lengths of a variant's pinned closure entries under `skills/`, the repository-root `AGENTS.md`, and `commands/`. The ambient-only `minimal` variant has an empty closure.

`toolSchemaBytes` uses the `mcp-folded-family-tools` basis: each published folded family tool is serialized as `{toolName, description, descriptorView}` under the default stdio connection. It measures the same publication projection used by registration, not raw descriptor inputs. A CLI-only command publishes its action with no fields (the action refuses with the command's own shell route), so it is measured that way; family internals are excluded.

Both values are static model-facing surface indicators. Neither proves how many bytes or tokens a model loaded. Prepare records the measurement source commit and dirty state and refuses an unestablished or dirty measured tree; authored-corpus validation is the explicit exception because it does not prepare a run.

### Comparison identity

`compareRunDirectories` reads only each run's `report.json`, performs no writes and no model calls, and requires equality of:

- CLI path, version, and help identity (report shape and schema version are gated when each report is read, not compared);
- requested and observed model;
- ambient measurement, timeout, interleave seed, cases identity, and heldout identity;
- sandbox, usage basis, manifest and request repeats;
- requested split, explicit case selection, variant set, and unit set;
- the declared finding id, removed checks, held-out case ids, and the profile's model/host/effort/request settings, usage basis, resume and tool loading (a comparison covers one finding on one profile and one held-out boundary).

A report recorded under an earlier runner schema never reaches identity comparison: reading it throws a `malformed run report` Error that names the recorded and current `RUNNER_SCHEMA_VERSION` and the recovery, "re-run the eval to record a current report". Variant order and unit-row order do not matter. `plan`, `sourceRefs`, `configHash`, `manifestHash`, `generatedAt`, and model-reason text are excluded because labels and source references are expected to differ between baseline and candidate. The declared baseline pin is published in `manifest.evaluation.baselineSourceRef` and, like every `sourceRefs` value, is excluded from identity.

A matching pair returns grade counts and candidate-minus-baseline deltas or ratios for token totals, success, protected-risk non-pass units, timeout outcomes (`caps`), `capFrequency`, `prematureStops`, `resumeSuccess`, `cappedUnits`, the three friction proxies, `reviewCalls` and `subagentCalls`, tool admission (`selectionErrors`, `repeatedCalls`, `truncatedCalls`, `boundaryViolations`, `maxResultBytes`), closure bytes, folded tool-schema bytes, and successful-unit latency p75. The five tool-admission metrics are `observed`; `truncatedCalls` and `boundaryViolations` carry each side's recorded reason while `null`, and `maxResultBytes` compares `resultBytes.max` with the recorded reason when a side is `null`. Report shape validation requires the `toolAdmission` object with numeric `selectionErrors`/`repeatedCalls`, object-or-null `resultBytes`, number-or-null `truncatedCalls`/`boundaryViolations`, and string-or-null reasons. `capFrequency` compares the report ratio; `prematureStops` compares the recorded list length (or stays `null` with the report reason); `resumeSuccess` is `resume.succeeded / resume.attempted`, or `null` with `no resume attempted; a success rate is not attributable` when the side attempted no resume; `cappedUnits` is always `null` with the no-harness-cap reason, like `childTokens`. Ratios are `null` when either side is missing or the baseline is zero, with the reason recorded. Closure deltas include only requested variants; a requested variant without a measurement keeps its value and delta `null`. `childTokens` is always `null` with its reason. `reviewCalls` and `subagentCalls` sum each unit's `delegation` counts; if any unit on a side is `null`, that side stays `null` with the recorded reason(s). Every metric carries an evidence class: closure and tool-schema bytes are `static`; usage, behavior, timeout/run-limit metrics, friction, tool admission, review/sub-agent calls, and latency are `observed`. Report reading rejects a report whose `limits` object is missing or malformed (numeric `timedOutUnits`, array-or-null `prematureStops` with string `unitId`/`reason` entries, object-or-null `resume` with numeric `attempted`/`succeeded` and number-or-null `skippedVerifiedUnits`, and string-or-null reasons). `limits` is metric data, not comparison identity; a report from `RUNNER_SCHEMA_VERSION - 1` is rejected by the schema guard. Report reading also rejects a unit row whose `delegation` field is missing or malformed.

A report that fails shape or schema-version validation is a thrown `malformed run report` Error, not a comparison result. For a pair of readable reports, the comparison failure is a discriminated variant covering compare-time semantics only: `reason: "mismatch"` carries every differing identity field, while `reason: "refusal"` covers a pair that must not be compared at all (held-out leakage, or a declared boundary diverging from the executed corpus split) with one named recovery and no mismatches; neither variant covers report shape or schema version.

Two limits are disclosed with the result instead of being normalized away:

- `sampling` counts each arm's fully recorded repeats (a repeat with any pending unit does not count) and is `sufficient: false` with a reason below three recorded repeats per arm or when fewer repeats were recorded than requested; the delta is still published so the caller can see it is not yet separable from run variance.
- `heldOut` classifies the requested case ids against the declared `heldOutCaseIds` as `tuning`, `heldout`, `undeclared`, `mixed`, or `divergent`. `mixed` means both declared held-out and cohort cases were requested; `divergent` means a recorded unit carries the corpus `heldout` split but the document does not declare it — the classification reads each recorded unit's `caseSplit`, and a pending unit carries no split evidence. A mixed or divergent pair returns a named `refusal` and no delta: tuning and confirmation never share one run.

### Model identity

`requestedModel` is an operator declaration. `observedModel` is populated only when the event stream exposes model identity; recorded Codex streams without that field keep it `null` with a reason. Comparison checks equality of both fields, but two `null` values do not prove that the same model ran. A fixed-model efficacy claim requires observed identity, and a token delta requires a defensible `usageBasis`.

### Evaluation profile and ablation boundaries

`manifest.ts` publishes the authored ablation contract as `EvaluationProfile`, `AblationSpec`, and the `AblationFile` that binds them to a cohort; `validateAblationFile` returns the normalized document or the named refusals.

- The profile declares observed model identity, host, effort and request settings, usage visibility, resume support, and the tool-loading mechanism; a fact the operator cannot establish stays `null`, and `model: null` requires a non-empty reason. Defaults are `usageBasis: unknown`, `resume: false`, and null effort, request settings, and tool loading. The document's baseline pin, model and usage basis must agree with the recorded `sourceRefs.baseline`, `observedModel` and `usageBasis`; prepare refuses a contradiction with the recovery, the run/report integrity check re-applies it, and the report publishes the reconciled facts.
- One document measures one finding: the source failure the removed structure prevented, why that failure no longer occurs or is handled elsewhere, a full-SHA baseline pin, completion criteria, the rollback condition, a non-empty held-out boundary, and the re-evaluation owner.
- The cohort must include long work, the current hard failures, and one `removal-sentinel` task per removed check. A sentinel for an unlisted check is refused, a held-out case inside the cohort is refused, and a supplied case set refuses any cohort or held-out id that names no case. When the corpus defines a held-out split, prepare requires `heldOutCaseIds` to equal it, so a tuning run cannot execute held-out work under a narrower declaration.
- These are declaration and coverage rules. They establish neither that the cohort is representative nor that a removal is safe; the comparison stages and an attributable model result remain the evidence.

## Invariants

- Raw usage evidence is preserved; aggregation never fabricates missing counters as zero.
- Numeric totals require complete per-turn attribution.
- Cached and reasoning subsets are reported, never double-counted.
- Friction proxies remain distinguishable from semantic outcome judgments.
- Static closure and schema bytes are never presented as model-token proof.
- Comparison is read-only and refuses mismatched execution identity rather than normalizing it away.
- Unknown observed model identity remains an explicit limitation, not an inferred match.
- A declared profile never invents a missing model identity or usage basis; the absent fact becomes an explicit limit.
- A check is testable for removal only after a cohort case fails without it.
- Child usage is `null` with a reason; it is never inferred or substituted.
- Review and sub-agent calls are counted only from a declared host event-stream shape; undeclared hosts stay `null` with a reason and are never inferred from generic invocations.
- Tool admission keeps selection errors separate from structured harness refusals, excludes read-shaped and retry successes from repeated calls, and keeps truncation and boundary violations `null` with a reason when the stream or case does not declare them.
- A protected-risk unit without a demonstrated pass is published separately and by unit id, never offset by other units; the unit still counts in its ordinary grade tally.
- `timed_out` and `capped` stay distinct: timeout outcomes have a count, `cappedUnits` stays `null` with a reason, and zero is never substituted for an unobservable value; resume success is `null` with a reason when no resume was attempted, and skipped verified units stay `null` with the scheduler-state reason.
- A comparison below the variance threshold says so while still publishing its delta; a mixed or divergent tuning/held-out pair is refused.

## Where it lives

| Concern | Location |
| --- | --- |
| Stage and operator contract | `scripts/skill-eval/README.md` |
| Frozen manifest and fixtures | `scripts/skill-eval/manifest.ts`, `scripts/skill-eval/cases.json` |
| Evaluation profile and ablation contract | `scripts/skill-eval/manifest.ts`, `scripts/skill-eval/manifest.test.ts` |
| Execution and raw evidence | `scripts/skill-eval/runner.ts` |
| Token arithmetic, friction proxies and tool admission | `scripts/skill-eval/metrics.ts` |
| Report aggregation | `scripts/skill-eval/report.ts` |
| Same-configuration comparison | `scripts/skill-eval/compare.ts` |
| Scoped behavior suites | `scripts/skill-eval/*.test.ts` |

## Change obligations

- A changed stage boundary, write-containment rule, exit convention, or exported entry point updates this page and the operator README in the same change.
- A changed usage basis, counter, arithmetic rule, completeness requirement, or friction definition updates this page and the metric tests in the same change.
- A changed closure or tool-schema projection updates this page and its measurement tests in the same change.
- A changed comparison field or exclusion updates this page and the comparison tests in the same change.
- A changed profile or ablation field, default, required set, or cohort-coverage rule updates this page, the operator README, and `manifest.test.ts` in the same change.
- A changed report field, protected-risk definition, `caps`/`limits` accounting, cap-frequency or resume-limit rule, comparison identity fact, or sampling/held-out rule updates this page and the affected `report.test.ts` / `compare.test.ts` / `metrics.test.ts` cases in the same change.
- A changed tool-admission field, selection-error shape, repeated-call exclusion, result-byte basis, truncation-marker rule, or case `toolBoundary` declaration updates this page, the operator README, and the affected `metrics.test.ts` / `report.test.ts` / `compare.test.ts` / `runner-observations.test.ts` / `runner-bounded-resolution.test.ts` cases in the same change.
- A changed host call-shape table or review-role rule updates this page, the operator README, and the `runner-observations.test.ts` / `report.test.ts` / `compare.test.ts` cases in the same change.
- A newly observable model-identity field updates the identity limit stated here; it does not retroactively turn historical `null` observations into proof.

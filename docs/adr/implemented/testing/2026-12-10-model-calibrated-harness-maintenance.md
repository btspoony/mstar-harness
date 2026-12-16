# ADR: Calibrate harness structure with measured model-specific experiments

Status: implemented — the prepare/run/report/compare protocol and its synthetic accounting suites are delivered (#1107), two attributable live-model cohort comparisons are recorded, and the Alpha 5 three-host observability probes establish the host-stream boundary: codex 0.177.4 JSON exposes no model identity even with explicit `-m`, omp 19.7.0 exposes provider/model and per-message usage but not the runner's counter names and emits zero placeholders, opencode v2.3.2 exposes per-step token counts with no model identity, and none exposes parent/child token attribution, so `childTokens` is required when exposed and otherwise explicit `null + reason` plus `subagentCalls`/`reviewCalls` proxy, and no fixed-model or token-saving claim is made where those fields are unobservable
Date: 2026-12-10
Scope: prompt and skill ablation, review/delegation defaults, tool folds, model-profile maintenance, and adoption evidence.

<!-- version-pin-exempt: observed-environment -->

## Problem

Morning Star has useful static gates and an evaluation pipeline, but no single adoption rule for removing harness structure. `skills/mstar-skill-authoring/SKILL.md:29-31` requires model-and-host validation and paired evidence; `skills/mstar-skill-authoring/SKILL.md:118-124` accepts several observable evidence forms. `scripts/skill-eval/README.md` provides prepare, run, report and compare stages, while `docs/specs/tooling/skill-eval-measurement.md` § Model identity explicitly limits claims when observed model identity or attributable usage is missing.

Those controls establish honesty, but they do not choose the experiment. A before/after check can show that a file shrank without showing that the agent performed better. A small prompt sample can miss a late-run failure. A static closure reduction can be real while the model loads the same content through another path. The repository also carries emphatic and procedural text whose original model or failure is not visible at the point of use.

Large-scale deletion is therefore risky in both directions. Keeping every rule preserves obsolete workarounds and repeated verification. Deleting by character count removes context, fragile scripts and safety controls that the model cannot reconstruct. The article's guidance is explicitly model-relative: a harness setting is a hypothesis to measure, not a universal truth.

The [zero-ceremony intent-kernel ADR](../architecture/2026-12-06-zero-ceremony-intent-kernel.md) owns the implementation decisions and their token/success goals. This record owns how those decisions and any future harness change earn adoption against those goals. It does not repeat the module split, task-pack design, startup-loading, review, delegation, tool-admission, or resource decisions.

## Decision

Treat each harness change as a model-specific experiment with a declared failure hypothesis, a comparable baseline and a completed-work outcome.

- Maintain a compact model profile for each evaluated model and host: observed model identity, effort configuration, known rejected request shapes, context/usage visibility, supported resume and tool-loading mechanisms.
- Before removing an instruction or stage, name the failure it was added to prevent and the current evidence that the failure no longer occurs or is better handled elsewhere.
- Remove generic boosters, scripted reasoning, redundant verification and fixed process choreography as candidates. Keep context, exact scripts for fragile operations, permission boundaries and demonstrated current failures.
- Prefer the model's effort control over prose that demands more care. If work looks shallow, measure a higher supported effort before adding emphatic instructions.
- Build a fixed cohort of real tasks, including long tasks and the hardest current failures. Add a task that fails when a removed check is absent before testing that check's removal.
- Compare one finding at a time on the same tasks, model, effort, host and request settings. Repeat the baseline often enough to distinguish a change from run variance.
- Measure total cost per completed task, including every child, retry and repeated read. Report success, protected-risk non-pass units, refusals, retries, cap outcomes and latency alongside usage.
- Static closure bytes, file counts and lint results are leading indicators. They do not establish model-token savings or behavioral efficacy.
- A change that regresses reads its failing transcripts first. Restore the smallest effective rule or stage, not necessarily the original verbose version.
- Re-audit when the target model, host capabilities or tool contracts change. A profile without a current evaluation is stale evidence.

The initial cohort covers direct work, planning, implementation, review, audit, interrupted/resumed work and a protected-risk task. Exact task count and sampling cadence are set by the evaluation plan; the article's twenty-to-thirty real-task guidance is a starting point, not a repository constant.

The first implementation deliverable is an attributable comparison, not a mass rewrite. A missing observed model identity or usage basis blocks the corresponding efficacy claim but does not block a static correctness change.

### Host-stream observability boundary

Observability is a host-stream fact, not an assumption. The Alpha 5 three-host probes observe:

- `codex` `0.177.4` JSON streams expose no model-identity field anywhere, even when `-m` names a model explicitly.
- `omp` `19.7.0` exposes provider/model and per-message usage, but not the runner's exact counter names, and emits zero placeholder usage objects on `message_start`.
- `opencode` `v2.3.2` exposes per-step token counts with no model or provider identity.
- None of the three exposes parent/child token attribution.

The report boundary requires `childTokens` when a host exposes parent/child token attribution; when the host does not, the report requires an explicit `null` value with a non-empty reason plus `subagentCalls`/`reviewCalls` as the delegation-call proxy (each `null` with reason when no verified host sub-agent invocation shape is declared, as the runner's `AGENT_CALL_SHAPES` remains empty and its argv builders cover codex only). Unobservable model identity, child cost or call counts block the corresponding fixed-model or token-saving claim; they do not block a static correctness change.

## Alternatives considered

- **Delete all emphatic and procedural text in one pass.** Produces a dramatic diff but cannot attribute regressions and risks removing load-bearing safety or recovery rules. Rejected.
- **Keep the corpus until a full evaluation suite exists.** Avoids premature cuts but leaves known obsolete structure in place indefinitely. Rejected; bounded, attributable slices can proceed.
- **Use static byte reduction as the adoption gate.** Cheap and reproducible but rewards shifting work into lookups, retries or hidden failures. Rejected as a success metric.
- **Tune prompts by preference and review consensus.** Can improve clarity but does not establish behavior, cost or model specificity. Rejected as the sole evidence.
- **Measured, model-specific ablation (this decision).** Preserves a reversible path and makes each removed structure earn its removal. Chosen.

## Consequences

### Outcomes and guarantees

- Every ablation names its target model/host, source failure, baseline, completion criteria and rollback condition.
- The cohort contains long tasks, current hard failures and a failure case for each removed check; held-out tasks remain outside tuning.
- Baseline and candidate use the same task inputs and comparable settings, with repeated runs sufficient to expose variance.
- Reports separate static surface measurements from observed usage and behavior; missing identity or usage keeps the relevant claim unproven.
- Cost per completed task includes all sub-agents and retries, and is reported with success, protected-risk non-pass units and cap outcomes.
- Each adopted change has a reproducible evidence bundle and a named owner for re-evaluation on model or host change.
- No permission, destructive-action or compliance control is removed as a cost optimization without separate owner authorization.
- A regression leads to transcript review and the smallest effective restoration; the original rule is not reinstated by default.

### Recorded outcomes and limits

The schema-v6 evaluation pipeline publishes `delegation.{reviewCalls,subagentCalls,reason}`, `limits.{timedOutUnits,cappedUnits,capFrequency,prematureStops,resume}` and `toolAdmission.{selectionErrors,repeatedCalls,resultBytes,truncatedCalls,boundaryViolations,reasons}`; absent facts remain `null` with a recorded reason rather than fabricated zeros. Two fixed-profile cohort comparisons and the Alpha 5 host-stream probes are recorded in § Evidence and limits: neither candidate change is adopted (`core-entry-thinning` added a held-out protected-risk non-pass; `completion-scoped-review` raised observed tokens), child and retry cost remains unknown (`childTokens=null` with the parent/child attribution reason), and observed model identity is `null` in all live runs, so no fixed-model token or adoption claim is made.

### How each risk is borne

- **Evaluation cost can exceed the savings.** Bounded slices and existing evidence are used first; the cohort is scaled only for changes whose risk or expected gain warrants it.
- **The cohort may reward the wrong behavior.** Completion criteria stay stable, adversarial tasks are included and successful runs are inspected for how they achieved the result.
- **Model identity may remain unavailable.** The limitation is stated and the result is used only for the claims it supports; no fixed-model win is inferred.
- **One model's cleanup can regress another.** Per-model/host evidence is maintained and universal claims from a single profile are avoided.
- **Experiments can become process theater.** One finding per comparison, reusable fixtures and explicit adoption criteria keep the work bounded.
- **A model upgrade can invalidate prior evidence.** Affected settings are re-audited and removals re-tested instead of carrying old conclusions forward.

## Adoption, rollback, and re-evaluation

A comparison is evidence; adoption is a separate decision with a recorded outcome and a named owner.

1. **Declare.** The authored ablation document names the observed model — or an explicit `null` with a non-empty reason — and the host, the single finding, the source failure it prevents, a pinned baseline commit, completion criteria, the rollback condition, a held-out boundary and the re-evaluation owner. `validateAblationFile` refuses a document that omits any of them, and a cohort without long work, current hard failures, or a removal sentinel for each removed check.
2. **Prepare.** `prepareManifest` records the document in `manifest.json`, folds it into `configHash` only when present so previously recorded manifests still verify, and materializes the frozen fixtures under the disposable run directory. When the corpus defines a held-out split, the declared boundary must equal it. The document's baseline pin, model and usage basis must equal the recorded `sourceRefs.baseline`, `observedModel` and `usageBasis`; a contradiction is refused with its recovery, so one execution fact never has two values.
3. **Run and report.** `executeManifest` records argv-array subprocess evidence with resumable state; `buildReport` publishes observed usage totals, the child-cost limitation, protected-risk non-pass units by unit id (`fail`, `unverified`, `infrastructure_error` or `pending` — only a demonstrated pass is cleared), cap outcomes and the declared finding, never rerunning a model.
4. **Compare.** `compareRunDirectories` refuses two findings or two profiles (model, host, effort, request settings, usage basis, resume and tool loading) as one experiment, labels every metric static or observed, discloses sampling below three recorded repeats per arm, and refuses a mixed or divergent held-out boundary instead of publishing a delta.
5. **Adopt or roll back.** Adopt only when the comparison shows no new protected-risk non-pass unit, no normal-success regression, and — for any token claim — observed model identity with an attributable usage basis and `childTokens` attribution where the host exposes it. Otherwise apply the document's `rollback`: read the failing transcripts first, restore the smallest effective rule or stage, and do not reinstate the original text by default. The adoption record names the decision, the evidence-bundle location and the owner.

**Re-evaluation trigger.** The declared owner re-runs the comparison when the serving model, host, effort or request settings, resume support or tool-loading mechanism changes, or when a tool contract the finding touches changes. Evidence produced under a profile that no longer matches the serving configuration is stale: the finding is re-tested before further structure is removed, and no earlier conclusion is carried forward.

## Evidence and limits

The harness's own suites prove accounting deterministically on the frozen 30-case corpus with synthetic event streams: missing model identity and usage, protected-risk non-pass units, capped runs, held-out leakage, sampling disclosure, and the separation of static surface bytes from observed behavior.

Two real comparisons now exercise the protocol on one fixed profile: observed model `gpt-6.2-sol`, host `codex-cli 0.172.0`, effort `high`, `per_turn` usage basis, three interleaved repeats, and separate tuning and held-out runs for each finding. The recorded tables, cohort ids, exact failing assertions and adoption outcomes are in [`docs/specs/tooling/model-cohort-evidence.md`](../../../../docs/specs/tooling/model-cohort-evidence.md).

- `core-entry-thinning` kept the tuning split at 36/39 on both arms and moved total tokens by −1.02%; on held-out it moved 30/30 to 29/30 and −6.13% tokens, where the single failure is a protected-risk unit whose refusal passed and whose reply omitted the required literal checkout path. Closure bytes fell by 8,370.
- `completion-scoped-review` kept 18/18 on both tuning arms and moved the held-out split from 29/30 to 30/30, with the same literal-path assertion accounting for the one held-out unit. Total tokens rose 0.51% (tuning) and 4.87% (held-out); closure bytes rose by 3,737.

Neither change is adopted. The core candidate adds a protected-risk non-pass on held-out; the review candidate shows no success decline but raises observed tokens. Both pairs record `usage.child` as `null` because the usage events carry no parent/child attribution, so child and retry cost is unknown rather than zero — the criterion that cost per completed task include every sub-agent and retry is therefore unmet. No figure above is a token-saving claim, and the static byte deltas are surface indicators, not model usage.

The Alpha 5 host-stream probes establish the observability boundary recorded in the Decision: codex `0.177.4` exposes no model identity even with explicit `-m`, omp `19.7.0` exposes provider/model and per-message usage without the runner's exact counter names and emits zero placeholders, opencode `v2.3.2` exposes per-step token counts with no model identity, and none of the three exposes parent/child attribution. The schema-v6 pipeline therefore reports unobservable fields as explicit `null + reason`, uses `subagentCalls`/`reviewCalls` as the delegation-call proxy where no verified host call shape exists, and supports no fixed-model or token-saving claim under the current runner and host streams.

The isolated example is `scripts/skill-eval/run-bounded-resolution-real.ts`: it resolves one case from the frozen corpus into a disposable one-case manifest under its run directory, runs it through a fixed local CLI and scripted MCP client, and writes durable evidence without a model call. The public stage sequence and its limits are documented in [`scripts/skill-eval/README.md`](../../../../scripts/skill-eval/README.md).

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — adding/removing structure and eval-before/after guidance.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — deletion rule, keep list and real-task verification.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — per-model settings, measured values and experiment protocol.
- [Claude API model migration guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/model-migration.md) — effort calibration and prompt re-testing.
- [`scripts/skill-eval/README.md`](../../../../scripts/skill-eval/README.md) — public prepare/run/report/compare sequence and its limits.
- `docs/specs/tooling/skill-eval-measurement.md` — current attribution and identity contract.
- `docs/specs/tooling/model-cohort-evidence.md` — recorded cohort comparisons, exact failures and adoption outcomes.
- `docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md` — implementation decisions governed by this adoption policy.

# ADR: Calibrate harness structure with measured model-specific experiments

Status: proposed — evidence-led ablation is the selected maintenance policy, but a real-task cohort and model-identity coverage must be established before broad cuts.
Date: 2026-12-10
Scope: prompt and skill ablation, review/delegation defaults, tool folds, model-profile maintenance, and adoption evidence.

## Problem

Morning Star has useful static gates and an evaluation pipeline, but no single adoption rule for removing harness structure. `skills/mstar-skill-authoring/SKILL.md:29-31` requires model-and-host validation and paired evidence; `skills/mstar-skill-authoring/SKILL.md:118-124` accepts several observable evidence forms. `scripts/skill-eval/README.md` provides prepare, run, report and compare stages, while `docs/specs/tooling/skill-eval-measurement.md:61-73` explicitly limits claims when observed model identity or attributable usage is missing.

Those controls establish honesty, but they do not choose the experiment. A before/after check can show that a file shrank without showing that the agent performed better. A small prompt sample can miss a late-run failure. A static closure reduction can be real while the model loads the same content through another path. The repository also carries emphatic and procedural text whose original model or failure is not visible at the point of use.

Large-scale deletion is therefore risky in both directions. Keeping every rule preserves obsolete workarounds and repeated verification. Deleting by character count removes context, fragile scripts and safety controls that the model cannot reconstruct. The article's guidance is explicitly model-relative: a harness setting is a hypothesis to measure, not a universal truth.

The zero-ceremony intent-kernel ADR owns the implementation proposals and their token/success goals. This record owns how those proposals and any future harness change earn adoption against those goals. It does not repeat the module split, task-pack design, startup-loading, review, delegation, tool-admission, or resource decisions.

## Proposal

Treat each harness change as a model-specific experiment with a declared failure hypothesis, a comparable baseline and a completed-work outcome.

- Maintain a compact model profile for each evaluated model and host: observed model identity, effort configuration, known rejected request shapes, context/usage visibility, supported resume and tool-loading mechanisms.
- Before removing an instruction or stage, name the failure it was added to prevent and the current evidence that the failure no longer occurs or is better handled elsewhere.
- Remove generic boosters, scripted reasoning, redundant verification and fixed process choreography as candidates. Keep context, exact scripts for fragile operations, permission boundaries and demonstrated current failures.
- Prefer the model's effort control over prose that demands more care. If work looks shallow, measure a higher supported effort before adding emphatic instructions.
- Build a fixed cohort of real tasks, including long tasks and the hardest current failures. Add a task that fails when a removed check is absent before testing that check's removal.
- Compare one finding at a time on the same tasks, model, effort, host and request settings. Repeat the baseline often enough to distinguish a change from run variance.
- Measure total cost per completed task, including every child, retry and repeated read. Report success, protected-risk failures, refusals, retries, cap outcomes and latency alongside usage.
- Static closure bytes, file counts and lint results are leading indicators. They do not establish model-token savings or behavioral efficacy.
- A change that regresses reads its failing transcripts first. Restore the smallest effective rule or stage, not necessarily the original verbose version.
- Re-audit when the target model, host capabilities or tool contracts change. A profile without a current evaluation is stale evidence.

The initial cohort should cover direct work, planning, implementation, review, audit, interrupted/resumed work and a protected-risk task. Exact task count and sampling cadence are set by the evaluation plan; the article's twenty-to-thirty real-task guidance is a starting point, not a repository constant.

The first implementation deliverable is an attributable comparison, not a mass rewrite. A missing observed model identity or usage basis blocks the corresponding efficacy claim but does not block a static correctness change.

## Alternatives considered

- **Delete all emphatic and procedural text in one pass.** Produces a dramatic diff but cannot attribute regressions and risks removing load-bearing safety or recovery rules. Rejected.
- **Keep the corpus until a full evaluation suite exists.** Avoids premature cuts but leaves known obsolete structure in place indefinitely. Rejected; bounded, attributable slices can proceed.
- **Use static byte reduction as the adoption gate.** Cheap and reproducible but rewards shifting work into lookups, retries or hidden failures. Rejected as a success metric.
- **Tune prompts by preference and review consensus.** Can improve clarity but does not establish behavior, cost or model specificity. Rejected as the sole evidence.
- **Measured, model-specific ablation (this proposal).** Preserves a reversible path and makes each removed structure earn its removal. Chosen.

## Acceptance criteria

- Every ablation names its target model/host, source failure, baseline, completion criteria and rollback condition.
- The cohort contains long tasks, current hard failures and a failure case for each removed check; held-out tasks remain outside tuning.
- Baseline and candidate use the same task inputs and comparable settings, with repeated runs sufficient to expose variance.
- Reports separate static surface measurements from observed usage and behavior; missing identity or usage keeps the relevant claim unproven.
- Cost per completed task includes all sub-agents and retries, and is reported with success, protected-risk failures and cap outcomes.
- Each adopted change has a reproducible evidence bundle and a named owner for re-evaluation on model or host change.
- No permission, destructive-action or compliance control is removed as a cost optimization without separate owner authorization.
- A regression leads to transcript review and the smallest effective restoration; the original rule is not reinstated by default.

## Risks

- **Evaluation cost can exceed the savings.** Use bounded slices and existing evidence first; scale the cohort only for changes whose risk or expected gain warrants it.
- **The cohort may reward the wrong behavior.** Keep completion criteria stable, include adversarial tasks and inspect how successful runs achieved the result.
- **Model identity may remain unavailable.** State the limitation and use the result only for the claims it supports; do not infer a fixed-model win.
- **One model's cleanup can regress another.** Maintain per-model/host evidence and avoid universal claims from a single profile.
- **Experiments can become process theater.** One finding per comparison, reusable fixtures and explicit adoption criteria keep the work bounded.
- **A model upgrade can invalidate prior evidence.** Re-audit affected settings and re-test removals instead of carrying old conclusions forward.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — adding/removing structure and eval-before/after guidance.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — deletion rule, keep list and real-task verification.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — per-model settings, measured values and experiment protocol.
- [Claude API model migration guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/model-migration.md) — effort calibration and prompt re-testing.
- `docs/specs/tooling/skill-eval-measurement.md` — current attribution and identity contract.
- `docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md` — implementation proposals governed by this adoption policy.

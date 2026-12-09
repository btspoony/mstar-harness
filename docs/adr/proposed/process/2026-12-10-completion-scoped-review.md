# ADR: Move verification and independent review to the completed deliverable

Status: proposed — completion-scoped review is the selected direction, but seat selection and protected-risk exceptions require behavioral evidence and owner-approved policy.
Date: 2026-12-10
Scope: SDD task review, plan QC, PM Acceptance, prompt verification rituals, and security or permission checks.

## Problem

Morning Star spends review effort at several intermediate boundaries. `skills/mstar-harness-core/SKILL.md:31` defaults multi-task work to SDD; `skills/mstar-sdd/SKILL.md:62` requires a per-task review and fix loop; `skills/mstar-sdd/SKILL.md:91` and `skills/mstar-review-qc/SKILL.md:21` then require three plan-QC seats after every SDD task. `skills/mstar-review-qc/SKILL.md:23-24` adds targeted or full re-review waves. The bounded-review ADR limits how far one seat may expand, but it does not question whether every task and every SDD plan needs all these stages.

This structure was designed for agents that needed intermediate steering to stay coherent. On a model that plans and checks its own work, repeated review can add cost and latency without improving the completed result. The same problem appears in prompt text that says to double-check or re-verify without naming a failure or completion criterion.

The cost is not only model calls. Mandatory stages produce report files, consolidation, re-review routing and status transitions even when the deliverable already has a deterministic check or the assigned scope fits one context. They also encourage a false equation: more review seats are treated as more assurance, although three reviewers of the same diff can share the same blind spot.

Removing all review would be equally wrong. Independent review catches implementation blind spots, and security or permission checks protect risks that a worker must not waive. The decision is where those checks buy information, not whether verification matters.

Related records remain in force: `docs/adr/implemented/process/2026-09-17-bounded-review-seats.md` owns seat budgets and truncation semantics; `docs/adr/implemented/process/2026-11-08-pm-acceptance.md` owns PM Acceptance. This record governs stage selection, not their report formats or acceptance ownership.

## Proposal

Verify finished work against explicit completion criteria. Select review depth from the change's protected risk and evidence gap rather than from task count alone.

- A task is complete when its declared acceptance criteria are met and the smallest discriminating checks pass. Generic instructions to double-check, re-verify or review intermediate work without a named criterion are removal candidates.
- A deterministic check that directly exercises the changed behavior is preferred over a model-based review of the same fact. Existing implementer and CI evidence is consumed once, not re-executed by each review seat.
- Independent review runs on the integrated deliverable by default. A task-level review remains available when a task hands off a substantial interface, when a later task depends on a decision that is expensive to reverse, or when the task carries a protected risk.
- SDD plan QC uses one reviewer by default. Additional lenses are selected for named risks such as concurrency, authorization, data migration, public API compatibility or a large cross-domain change; three seats are not the definition of SDD.
- Re-review covers the finding and the fix delta. Unchanged scope is not reopened, and a full three-seat wave requires a stated reason.
- Security, permission, destructive-action and compliance controls remain independent controls. They are not collapsed into final quality review and are not removed as verification rituals.
- PM Acceptance remains the single completion gate. It checks the declared scope and evidence, including what any reviewer did not cover; it does not manufacture assurance by adding seats.

Every retained intermediate stage must name the decision it protects, the evidence it adds and the condition that ends it. A stage whose only justification is "because SDD requires it" does not survive the migration.

This proposal does not weaken a user-installed review policy. A repository that explicitly requires independent review keeps that requirement; the change removes defaults that no current risk or model evidence supports.

## Alternatives considered

- **Keep per-task L2 plus mandatory tri-review for every SDD plan.** Maximizes review visibility and preserves the current lifecycle, but pays for intermediate and repeated stages before the integrated result exists. Rejected as the default because no current evidence shows that the fixed seat count improves completed-work quality.
- **Delete all review and rely on implementer self-checks.** Removes orchestration cost but gives up independent detection of blind spots and makes protected risks depend on the worker that created them. Rejected.
- **Move every check, including security checks, to one final reviewer.** Reduces calls but destroys the separation between a worker's quality judgment and a control that can block an unsafe action. Rejected.
- **Replace model reviewers with a larger deterministic suite.** Keeps checks that exercise contracts and regressions, but cannot cover unspecified intent, architectural fitness or a new risk no test encodes. Rejected as a complete replacement; deterministic checks remain the first option for facts they can prove.
- **Completion-scoped, risk-selected review (this proposal).** Keeps independent judgment where the change earns it and removes ritual review. Chosen because it ties cost to information and keeps protected controls separate.

## Acceptance criteria

- The lifecycle no longer requires both per-task L2 review and three plan-QC seats solely because `execution_mode` is `sdd`; selection follows declared risk and handoff criteria.
- A representative set of small, medium and protected-risk changes shows the selected stages, the evidence each stage adds and the stages deliberately skipped.
- A check that would fail for a removed stage's original failure mode is present in the evaluation cohort before that stage is removed.
- Re-review assignments name the finding and fix delta; unchanged scope is not reassigned.
- Security, permission and destructive-action controls remain in force and have regression coverage independent of quality-review changes.
- PM Acceptance still rejects incomplete scope or missing required evidence regardless of how many review seats ran.
- Before/after measurements report success, protected-risk failures, review calls, repeated reads, total usage and latency on the same tasks and model configuration.

## Risks

- **Fewer reviewers may miss a blind spot.** Mitigate with risk-triggered lenses, protected independent controls and a cohort containing the failures each removed stage was designed to catch. A real regression restores the smallest effective stage.
- **A worker may treat self-verification as acceptance.** The completion gate stays PM-owned, and acceptance checks observable criteria rather than the worker's confidence.
- **Risk selection can become another subjective ceremony.** Keep the criteria few and evidence-based; record why an extra lens was selected, not a numeric score for every task.
- **Cost may move rather than fall.** If removed review causes failed integration or rework, measure cost per completed deliverable, including retries and later fixes.
- **Historical policies may require fixed seats.** Keep an explicitly declared repository policy as an override with an owner and reason; do not silently reinterpret it.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — verification rituals and redundant review steps.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — verification rituals and the safety-check keep list.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — completed-result review and protected controls.

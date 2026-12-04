# ADR: Requirements climb a carrier ladder before prose is deleted

Status: implemented — skill text is compressing only through a proven stronger carrier, not through an ablation-only sweep.
Date: 2026-12-04
Scope: agent-visible text — skill bodies and their references, and the compression rounds that edit them.

## Problem

Skill bodies grow because every requirement is written where a reader will look, and compression rounds then delete prose for the wrong reason: the paragraph restates a check, so it looks removable; or a check is named nearby, so a link looks sufficient. Both inferences fail in opposite directions. A restated requirement is only disposable when the enforcement predicate detects the requirement's shape and runs on the path the text names; a link is only a carrier when its target owns that exact clause at the current HEAD. Without a stated rule, each round re-derives the boundary, deletes the only copy of a rule whose check does not cover it, or keeps prose because "deleting feels risky" — and the paired A/B comparison that was supposed to settle it cannot: the evaluation harness records that arm divergence is provenance-only and model identity unverified, so it establishes no causal effect.

## Decision

Every requirement in agent-visible text has a strongest available carrier, and it is stated at the highest rung that can carry it. The claim inventory is written before the first edit or mutation; a report written after probes does not satisfy that order:

1. an executable constraint — a check that fails when the requirement is violated;
2. a validated canonical link — a pointer that is canonical, resolvable at HEAD, owned, and contract-specific;
3. concise judgment prose — the decision no check and no owner states.

A deletion requires one of three recorded proofs: a mutation that violates the requirement makes the named check fail and the restore makes it pass; or the link target is read at HEAD and satisfies all four properties while stating the same obligation; or a pressure prompt observes that the model already satisfies a redundant sentence with no independent obligation without the text; this no-op proof never removes a safety or recovery stop. Without a proof the prose is the remaining copy and stays, reported as an unvalidated candidate. Prose also stays when the carrier is advisory, when the matcher misses the requirement's shape (`hasRuleSignal` in `scripts/rule-duplication.ts` needs a `NEVER` / `MUST` / `HARD` token or an all-uppercase line), when the named check does not inspect the requirement (`mstar skill lint` runs frontmatter, five-question and ephemeral-citation checks; `resolveAssetPath` validates nothing), or when it is the recovery path a failing check does not print.

Efficacy is claimed only from materialized arms, observed model identity, and blind grading against a pre-registered rubric. Until arms materialize, a paired run returns `insufficient evidence`, and a byte reduction is reported as static measurement.

## Alternatives considered

- **Delete-first ablation: prune anything the rubric marks redundant, then re-measure.** Rejected: the graded arm materialized no divergence, so the measurement could not separate the text from model variance; and pruning on classification alone deletes rules whose enforcement is advisory, blind to their shape, or outside the named check. The saving is real in bytes and unsupported as behavior.
- **Prose-only status quo: keep everything and rely on review taste.** Rejected: it leaves the boundary unstated, so the same paragraph is defended in one round and deleted in the next, and the corpus pays context for restatements an existing check already owns.
- **Links as a second document class with no ownership test.** Rejected: "see the docs" pointers resolve to no clause, so the requirement survives neither in the body nor at the target; the four link properties are what make a pointer a carrier.
- **Enforce the ladder mechanically — a lint that rejects a prose line whose claim has an owner.** Rejected: claim classification needs reading, and a matcher over prose would either pass everything or force rewording that dodges it, which is the failure mode the no-op and predicate-blind-spot rules exist to avoid.
- **Raise the line ceilings instead of compressing.** Rejected: Guard 9's ceiling is a guardrail against silent growth, not the reason a restating paragraph exists; raising it leaves the duplicate rule in place.

## Consequences

- A compression round becomes inventory → classify → prove → delete, so its cost is the probe per deletion, not the deletion itself; the drift and lint runs are seconds, so a mutation matrix stays affordable.
- Every unproven candidate is kept and reported, which means byte totals fall more slowly than a classification-only sweep. That is the accepted cost: a kept paragraph can still be deleted in a later round with a probe, while a deleted only-copy cannot be recovered from the skill.
- The rule is process, not gate. Nothing fails a change that deletes without proof; the review duty is to ask for the mutation output or the target read, and the scorecard separates static correctness from model efficacy so neither is reported as the other.
- Gaps found while classifying — an advisory guard, a matcher blind spot, an unenforced citation path — are reported with an owner and closed by a later change to the check, never by editing runtime code inside an authoring round.

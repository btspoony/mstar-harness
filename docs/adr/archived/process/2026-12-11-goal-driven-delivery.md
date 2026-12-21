# ADR: Goal-contracted, prototype-bound delivery with independent blind product review

Status: implemented — archived; Goal Contract, prototype baseline, and blind product-review stages landed, while heavy offline anchor calibration and fixed-cohort adoption mandates are retired under the RC7 light-ceremony convergence ADR
Archived: 2026-12-21 — superseded by docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
Superseded-by: ../../implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
Date: 2026-12-11
Scope: development plans from Prepare through PM Acceptance: how owner intent is frozen, how acceptance criteria and tasks derive from it, what a prototype and visual evidence prove, what an independent product review receives and reports, and how its dimensional scores may be used

## Problem

A development plan can satisfy every one of its own acceptance criteria and still deliver something the owner did not ask for. The loss happens in three places, and nothing in the current flow stops it:

1. **The goal is rewritten by the people who implement it.** The owner states a goal in their own words. Prepare turns it into specifications, acceptance criteria and task briefs. From that point the original wording is gone, so a product rewrite — a narrower goal, a different user, a substituted behavior — is indistinguishable from a faithful refinement. Every later check compares the result with the plan prose, and the plan prose agrees with itself.
2. **The design baseline is prose or an unconfirmed artifact.** Where a plan names a prototype, the current iteration references file it under `iteration_refs` as "design context only" (`skills/mstar-iteration/references/iteration-artifact-boundaries.md`) and treat the retained revision as context that criteria must not contradict (`iteration-corpus-hygiene.md`). Nothing makes the confirmed prototype the object that final visual evidence is compared with. Final screenshots are then read against plan prose, or against nothing.
3. **The implementer's own account supplies the product judgment.** QC, L2 review and PR review judge code and risk against the plan. The report they consume is the implementer's. No independent reader holds the original intent, the confirmed prototype and the final evidence together and asks whether the product does what was wanted, and nothing more than what was wanted.

The result is goal drift that is locally correct at every step: ACs pass, QC approves, PM Acceptance signs a criterion map whose first column was written after the goal had already moved.

This is a process gap, not a missing gate. Adding a mandatory seat or a numeric threshold would add ceremony without deciding who owns the product judgment. The decision below keeps every existing authority where it is and changes what evidence reaches PM Acceptance.

## Decision

### 1. A Goal Contract is frozen from the owner's input before any product rewriting

Prepare produces one Goal Contract from the owner's original request, before specifications, ACs or task briefs exist. It is short enough to read on one page and carries six parts:

| Part | Content |
|---|---|
| Goal | What outcome the owner asked for, in one or two sentences that keep the owner's wording |
| Target users | Who the change is for; whose workflow changes and whose does not |
| Expected behavior change | What a user observes before and after |
| Non-goals | What the owner excluded or did not ask for |
| Success signals | How the owner will know it worked, in the owner's terms |
| Assumptions | What the author inferred that the owner did not say, each marked as an assumption |

Rules:

- The contract quotes or paraphrases the owner closely. It is not yet a product document and is not optimized.
- The owner confirms a contract revision. The confirmation is recorded with that revision identifier. A confirmed revision is frozen: it is never rewritten in place; any change produces a new revision.
- A change to the goal, the target users, the expected behavior, a non-goal or a success signal is a material goal change. It requires renewed owner confirmation of a new contract revision. An agent may propose it; an agent may not make it.
- A change to an assumption is not by itself a goal change and does not require re-confirmation. It is recorded against the contract, and the confirmed revision stays as it is. Only when a refuted assumption forces a change to one of the five confirmed fields does it become a material goal change.
- A change to how the goal is realized in the prototype does not rewrite the contract; the prototype revision is confirmed separately under §3.
- A material goal change is not the same event as a new implementation direction. With the goal unchanged, a new substantive implementation tradeoff may still re-open the implementation direction under the three-solution-options record. The two are never substituted for each other: a re-opened direction needs no new contract revision unless the goal changed, and a goal change is not answered by presenting options.

### 2. The contract is the root of a traceable chain

Every derived artifact names the contract revision and the goal items it serves:

| Link | Records | May be changed by |
|---|---|---|
| Behavior example / acceptance criterion | Contract revision; goal item; evidence type; prototype revision where the criterion is visual | Plan author, within the confirmed contract |
| Implementation task | The criteria it satisfies | Plan author |
| Confirmed prototype revision | Contract revision it realizes | Design author; owner confirms |
| Final evidence | Criterion; the head and prototype revision it was taken against; the evidence itself, or an explicit `missing` | The role that produced it |

Evidence types are exactly: `test`, `trace`, `screenshot`/`video`, `manual checklist`. Every acceptance criterion names one.

The locked criteria with their evidence form the evidence package §4 reviews. For each criterion it carries the definition, the goal item, the named evidence type and the actual evidence, or an explicit `missing` where none exists.

A criterion that traces to no goal item is either over-design or a missing goal item. The plan resolves which before lock; it does not carry the criterion forward untraced. A goal item with no criterion is a coverage gap and blocks plan lock.

### 3. An early plain-language prototype is the design and acceptance baseline

For any deliverable a user can see or use, Prepare or the first plan task produces a plain-language prototype: screens, states and copy in ordinary language, without product jargon and without a chosen visual system. Non-visual deliverables use an equivalent behavioral sketch — inputs, outputs and the paths a user takes.

- The owner confirms a specific prototype revision. That revision is the design baseline and the acceptance baseline for everything visual or behavioral.
- Final visual evidence is compared with both the confirmed prototype and the original contract, never with plan prose alone. Evidence that matches the prototype but not the goal, or the goal but not the prototype, does not pass; each is a finding.
- Final evidence records the prototype revision it was compared with. A prototype change after the comparison invalidates the comparison, not the criterion.
- Prototype approval is not implementation authorization and not merge authorization. It says the design is the one to build; execution, review, delivery and merge keep their existing authorities.

This changes the status the current iteration references give a retained prototype: "design context only" becomes "confirmed acceptance baseline". The references and capture-record comparison target have been amended to carry that baseline; anchor calibration, fixed-cohort adoption evidence and promotion remain pending.

### 4. An independent blind product review supplies acceptance evidence

Once the evidence package exists and before PM Acceptance, one independent reviewer judges the product. It is acceptance evidence for the PM, in the same position as an L1 report, an L2 review or a QC report: an input PM Acceptance reads and weighs, never a verdict that completes the plan.

- **Independent.** The reviewer did not implement, plan or review the work in any earlier role.
- **Different model family.** The reviewer runs on a model family different from the one that implemented the work. Where the host cannot supply one, the review records `cross-family: unavailable` with the reason, and PM Acceptance treats the product dimension as uncovered.
- **Blind.** Inputs are exactly three: the original owner intent (the confirmed Goal Contract), the confirmed prototype revision, and the evidence package — the locked acceptance criteria with each criterion's definition, goal item, named evidence type and actual evidence, or an explicit `missing`. The package contains no plan narrative, no task report and no QC verdict; the implementer's self-assessment is excluded wherever it appears. The reviewer is not told which parts were difficult or considered done.
- **Dimensions.** The reviewer reports five separate dimensions and no total:
  1. Requirement understanding — does the product address the goal, users and behavior change the contract states?
  2. Prototype fidelity — does the final evidence match the confirmed prototype revision, and where does it depart?
  3. Behavior coverage — is every criterion in the evidence package met with the evidence type it named, which are `missing`, and is any goal item without working behavior?
  4. Goal attainment — do the success signals hold, and are the non-goals untouched?
  5. Over-design — what was built that no goal item asks for?
- **Each dimension carries observed facts.** A finding names the goal item, the criterion or the prototype element it concerns and the evidence that shows it. A bare score is not a finding.
- **Not a QC seat.** This review is not added to `mstar review seats` selection, is not a fourth plan-QC seat and does not alter completion-scoped review selection. When it runs as a dispatched read-only seat it is bounded like any other seat, and a budget stop discloses what it did not cover. Its absence or a truncated run is disclosed to PM Acceptance, which decides whether the gap is filled; nothing auto-fails and nothing auto-passes.

### 5. Scores advise on separate dimensions; the owner decides direction

Where a product judgment benefits from a score, a dimensional rubric applies:

- Each dimension has its own rubric with observable anchors — a description of what the evidence shows at each level, written so two readers can point to the same observation.
- Anchors are calibrated against a small set of examples a human has rated. That anchor set is recorded with the rubric.
- Each use records the judge's ratings, the human ratings available for the same examples, and the agreement between them. Without a recorded agreement, the scores are reported as uncalibrated.
- Materials are presented to the judge in a blind order, without the source, author or expected rating.
- A judge may abstain when the evidence does not support a rating on a dimension. The abstention is recorded as `abstained` and that record is kept. Where the same evidence carries a human rating, the dimension is additionally recorded as `human-rated` with a reference to that rating. Only a dimension with neither a judge rating nor a human rating for usable evidence is uncovered at PM Acceptance. A human rating never stands in for a criterion's `missing` evidence: that criterion stays unmet until its named evidence type exists.
- No single number is produced. No optional product score, threshold or aggregate enters an automatic completion judgment, and none decides product direction, priority, or creative or brand judgment.
- A model score is optional advice attached to the evidence. PM Acceptance holds the criterion-to-evidence map; a score may be cited in its report but may not substitute for the map. Merge authorization keeps its existing path and gains no duty to consume the map.

### 6. Existing authorities are unchanged

- **PM Acceptance remains the sole completion authority.** It reads the trace chain and the independent review alongside the existing evidence and may not pass a criterion whose evidence is missing, failed or partially covered.
- **Subagent-driven development remains an execution and scheduling mechanism.** It decides who implements which task in which checkout. It gains no product authority.
- **QC, L2 review, PR review, protected controls, review-seat budgets and merge authorization are unchanged.** This record adds no seat to their selection and removes no control.
- **Prototype confirmation is owner confirmation of a design.** It is not owner approval to merge.

### 7. Evidence conventions are reused

Judge calibration, blind ordering and agreement recording follow the existing cohort conventions where they apply: a declared model profile and observed model identity, a tuning and held-out split for the anchor set, and the separation of static indicators from observed behavior, as specified in `docs/specs/tooling/skill-eval-measurement.md` and recorded in `docs/specs/tooling/model-cohort-evidence.md`. A score produced without observed model identity is reported without it and supports no cross-model claim.

This decision adds no judge service, no scoring dependency, no store row and no new command. A rubric is a document; a rating record is a document.

## Alternatives considered

- **Status quo: plan prose is the goal.** Costs nothing new. It is the condition that produced the drift: the original wording is discarded at Prepare, evidence is compared with prose that was written after the goal moved, and the implementer's account is the only product account. Rejected because every local check can pass while the product is wrong.
- **Rename the existing flow to GDD/BDD, with goals and examples as new labels for current sections.** Gives the vocabulary without the binding. A goal section that no artifact must trace to, and an example that nothing compares final evidence with, change no outcome. Rejected because the failure is a missing chain of custody for intent, not missing names.
- **Full replacement: rebuild the workflow around goals, prototypes and judging, with the product score as the completion gate.** Coherent, and it would make product quality the primary signal. It replaces PM Acceptance with a score, rebuilds SDD, review selection and the delivery chain at once, makes regressions impossible to isolate, and hands product direction to a judge. Rejected; no score should decide direction or completion.
- **Selected: B — keep the lifecycle and its authorities, add the missing chain.** A frozen Goal Contract, a traced chain, the confirmed prototype as the baseline for final evidence, one blind cross-family review and an advising rubric. Each link is a document or a review input; no authority moves. Chosen because it fixes where the drift enters at the cost the existing flow can absorb.

## Precedence

This record is `proposed`. It carries no `Supersedes:` header and no existing record gains `Superseded-by:`; the ADR lifecycle makes those moves only in the change that implements a replacement. Where an unfinished record's clause conflicts with this decision, **this record governs the future implementation of that clause while the older record stays proposed**. Neither record is edited by this change.

| Record | Bucket | Relationship |
|---|---|---|
| [Zero-ceremony intent kernel](../../implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md) | implemented | **Complementary.** Its review policy — completion-scoped selection, one seat by default, PM Acceptance as the sole completion gate — is exactly what §4 and §6 keep. This record adds no review seat to that selection. Its remaining follow-ups (task-pack migration beyond `/amazing-wish`, host tool profiles, and the GitHub adaptor deferred to milestone `6.1`) and its revised token guardrails touch nothing here. |
| [Object-first command surface](../../implemented/architecture/2026-12-10-object-first-command-surface.md) | implemented | **Complementary.** It owns which commands exist and how execution bookkeeping is automated. This record decides what evidence a plan owes; it adds no command. Its "acceptance must not weaken into a green lint" and its two completion levels agree with §6. |
| [Model-calibrated harness maintenance](../../implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md) | implemented | **Complementary; this record points to it.** It owns how a harness change earns adoption by model-specific, attributable comparison. Runtime adoption of this decision is a harness change and follows that protocol. §7 reuses its conventions for judge calibration and adds no experiment machinery. |
| [Bounded review seats](../../implemented/process/2026-09-17-bounded-review-seats.md) | implemented | **Complementary.** The seat budget, truncation semantics and selection are untouched. A blind product review dispatched as a seat is bounded like any other. |
| [PM Acceptance](../../implemented/process/2026-11-08-pm-acceptance.md) | implemented | **Complementary; this record defers to it.** The PM remains the only acceptance owner. This record adds inputs to the PM's criterion map; it grants no seat the power to accept. |
| [Owner-confirmed frontend verification mode](../../archived/process/2026-12-06-frontend-verification-mode.md) | archived | **Historical input; superseded by [four-layer skill OS](../../implemented/process/2026-12-17-four-layer-skill-os.md).** It established owner-confirmed frontend verification before the unified `verification_surface` × `verification_cadence` declaration; this record still states what evidence is compared with — the confirmed prototype revision and the contract — and adds the comparison target to the capture record. Current plans follow the four-layer declaration. |
| [Three solution options](../../implemented/process/2026-12-08-three-solution-options.md) | implemented | **Complementary.** That record governs how implementation alternatives reach the owner; this record's Goal Contract is the input they must satisfy. The two re-openings are distinct and neither replaces the other: a material goal change (§1) needs renewed confirmation of a new contract revision, while a new substantive implementation tradeoff re-opens the implementation direction under that record even when the goal is unchanged. |
| [Collaboration state authority](../../implemented/architecture/2026-11-21-collaboration-state-authority.md) | implemented, live provider behavior unverified | **Unrelated.** Its unfinished part is provider behavior; it states nothing about plans, prototypes or acceptance. |

No record in `docs/adr/proposed/` conflicts with this decision. No implemented record is demoted, narrowed or archived by it.

The only conflicting text was outside the ADR tree, in two current iteration references: `skills/mstar-iteration/references/iteration-artifact-boundaries.md` filed a retained prototype under `iteration_refs` as "design context only", and `iteration-corpus-hygiene.md` treated the retained revision as context that criteria must not contradict. Under this decision the confirmed prototype revision is the acceptance baseline that final evidence is compared with. Both references have since been amended to carry that baseline, together with the capture-record comparison target.

## Implementation boundary

**This record was originally filed as the decision only.** The Goal Contract, confirmed prototype baseline and independent blind product-review runtime stages, plus the five-dimension rubric and rating-record template, have since been delivered. Human-rated anchor calibration, fixed-cohort adoption evidence and promotion remain pending; scores remain `uncalibrated`.

Delivered runtime stages, each with its own evidence:

1. **Goal Contract** — delivered: the contract, its revision and owner confirmation are in the Prepare outputs and the plan metadata; acceptance criteria and task briefs carry the trace fields; plan lock carries the coverage checks.
2. **Prototype baseline** — delivered together: `iteration-artifact-boundaries.md` and `iteration-corpus-hygiene.md` now state a confirmed prototype revision as an acceptance baseline rather than design context only, and the `visual` + `final` capture record carries the comparison target (prototype revision, contract revision).
3. **Independent review and rubric** — delivered: the blind input set and the five dimensions are acceptance evidence in the PM acceptance procedure, and the five-dimension rubric and rating-record template are documents. Pending: human-rated anchor calibration, recorded judge-human agreement and fixed-cohort adoption evidence under the model-calibrated protocol.

The delivered stages promote nothing in the ADR tree by themselves. The record moves to `implemented/` when the pending anchor calibration and fixed-cohort adoption evidence are delivered.

## Consequences

Evidence types: `test`, `trace`, `screenshot`/`video`, `manual checklist`. No prototype revision applies to this record's own criteria; the criterion that introduces prototypes states what it requires of them.

| # | Criterion | Serves | Evidence type |
|---|---|---|---|
| 1 | A plan cannot lock without a Goal Contract carrying all six parts, a revision identifier and a recorded owner confirmation. | §1 | `trace`: plan metadata and the contract, for a locked plan; a lock refusal naming the missing part, for a plan without one |
| 2 | A plan whose contract revision differs from the confirmed one is refused at lock, and the refusal names renewed owner confirmation as the recovery. | §1 | `trace`: refusal text and the recovered lock |
| 3 | Every acceptance criterion in a locked plan names a contract revision, a goal item and one of the four evidence types; a criterion with no goal item or a goal item with no criterion blocks lock. | §2 | `trace`: the criterion-to-goal map, and the lock refusal for each gap |
| 4 | Every implementation task names the criteria it satisfies. | §2 | `trace`: task briefs |
| 5 | For a visual or behavioral deliverable, the plan names a confirmed prototype revision, and each visual criterion names the prototype revision it is judged against. | §3 | `trace`: plan and criterion fields |
| 6 | Final visual evidence records the prototype revision and contract revision it was compared with, and states the result against each separately. Evidence that matches one and not the other is reported as a finding. | §3 | `screenshot`/`video` plus the capture record; `trace` where no capture applies |
| 7 | The independent review's input set is exactly the confirmed contract, the confirmed prototype revision and the evidence package; the package lists every locked criterion with its definition, goal item, named evidence type and evidence or `missing`, and contains no plan narrative, task report or QC verdict. | §2, §4 | `test` on the input assembly; `trace` in the review record |
| 8 | The review reports the five dimensions separately with observed facts for each finding, names the criteria whose evidence is `missing`, and reports no total score. | §4 | `trace`: the review record |
| 9 | The reviewer's model family differs from the implementer's, or the review records `cross-family: unavailable` with a reason and PM Acceptance treats the product dimension as uncovered. | §4 | `trace`: the review record and the acceptance report |
| 10 | `mstar review seats` selection, the seat budget and the truncation label are unchanged; a product review is not selected by them. | §4, §6 | `test`: existing selection and budget suites pass unchanged |
| 11 | Each rubric dimension has observable anchors, and its anchor set has recorded human ratings and a recorded judge-human agreement; scores without an agreement are labeled uncalibrated. | §5 | `trace`: the rubric and its anchor-set record |
| 12 | A judge may record `abstained` on a dimension and the record is kept; where the same evidence has a human rating the dimension is recorded as `human-rated` with a reference, and only a dimension with neither reaches the acceptance report as uncovered. A criterion with `missing` evidence stays unmet whatever rating exists. | §5 | `test` on the tally; `trace` in the report |
| 13 | No optional product score, threshold or aggregate enters an automatic completion judgment. PM Acceptance holds the criterion-to-evidence map and may cite a score in its report; merge authorization keeps its existing path. | §5, §6 | `test` on the completion path; `trace` in the acceptance report |
| 14 | The PM acceptance procedure lists the blind product review among its evidence inputs, and a plan whose product review is absent or truncated records that fact in the acceptance report. | §4, §6 | `trace`: the procedure and the acceptance report |
| 15 | `iteration-artifact-boundaries.md` and `iteration-corpus-hygiene.md` state the confirmed prototype revision as an acceptance baseline, in the same change as criterion 6. | §3 | `manual checklist` over both files; `trace` in that change's diff |
| 16 | No judge service, scoring dependency, store row or command is introduced; the rubric and rating records are documents. | §7 | `manual checklist` over the dependency manifests and the command catalogue |
| 17 | Runtime adoption carries attributable before/after evidence on a fixed cohort, including a task that fails without the Goal Contract and passes with it. | §7 | `trace`: a recorded comparison with observed model identity, or the explicit limitation where identity is unavailable |

This record stays `proposed` until the pending anchor calibration and fixed-cohort adoption evidence exist; the delivered stages did not alter the criterion contract above.

## Risks

- **The Goal Contract becomes a formality the owner confirms without reading.** Keep it to one page in the owner's own terms, separate from specifications, and have Prepare present only the contract at confirmation. A contract that restates the specification has failed this test.
- **"Material goal change" is argued away to avoid re-confirmation.** The five confirmed fields name exactly which changes are material; a change to any of them is material regardless of how small it looks. An assumption change alone is not held up for confirmation, and the converse mistake — presenting new options where the goal itself moved — is kept out by the distinction in §1.
- **A frozen contract revision is edited in place.** Confirmed revisions are records with an identifier; a change writes a new revision and leaves the earlier one readable, so the original intent stays available to the blind review.
- **Prototype approval is treated as permission to build or merge.** §3 states it is neither. The record of confirmation says what it approves: the design baseline.
- **A cross-family reviewer is unavailable, or its family is not observable.** The review records the unavailability with its reason and the product dimension is uncovered at PM Acceptance; it is never reported as reviewed. No fallback model is silently substituted.
- **The blind review excludes facts the reviewer needs.** The exclusion removes the implementer's assessment, not the evidence. Where a reviewer cannot judge a dimension from the three inputs, it abstains on that dimension and says what is missing.
- **The product review drifts into a fourth QC seat.** It is not selected by `mstar review seats` and criterion 10 keeps that selection unchanged. Its cost is one bounded read-only pass per development plan, owed once before PM Acceptance.
- **The rubric quietly becomes the gate it was meant to replace.** No total is produced, each dimension is reported with its observations, and criterion 13 keeps any score out of the automatic completion judgment. Agreement below what the anchor set supports makes scores uncalibrated rather than disqualifying.
- **A small anchor set calibrates badly.** Record the set with the rubric, record agreement per use, and report uncalibrated scores as such. Growing the set is a harness change and follows the model-calibrated protocol.
- **The prototype-baseline change contradicted the two iteration references until they were amended.** They have been amended together with the capture-record comparison target (criterion 15); the record stays `proposed` for the remaining pending calibration and adoption evidence.
- **Over-design findings are used to cut scope the owner wanted.** An over-design finding is advice. Removing traced work needs a material goal change and owner confirmation; untraced work is removed at plan lock under §2.
- **Trace fields add ceremony to small plans.** The contract is one page and the trace is one line per criterion. Whether a single-row plan may carry a shorter form is left to the implementing plan, which must still satisfy criteria 1 to 4.

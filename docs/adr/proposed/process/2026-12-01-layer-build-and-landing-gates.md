# ADR: Gate layer publication on a build probe and make landing a conditional obligation

Status: proposed — the completion refusal ships with the engine, while the prose, template and compass column land with this record
Date: 2026-12-01

## Problem

Two layer facts had prose but no artifact.

The first is whether a layer's tasks form one compile unit. `skills/mstar-iteration/references/pr-stack.md` § Sizing measured a layer only by changed lines, so a layer could publish before anyone ran a build against its predecessor: a set of per-task ranges that each compile only together passed the size measure and failed the compiler. Nothing in the record said otherwise, because the only recorded facts were size, refs, readiness and merge evidence.

The second is when a published layer must advance. § Landing said a layer whose prerequisite is met *may* land before the iteration ends. Permission read as permission to wait: a reviewed, merge-ready layer could sit until iteration close with no refusal and no record, holding the review work of an entire iteration away from the target branch.

Both were observed in a real iteration. Six per-task layers that could not compile on their own were closed and re-issued as one atomic PR; the same content was submitted and reviewed twice. The re-issue was correct behaviour under the old contract — the size measure had nothing to object to, and waiting was allowed — which is why the fix is an artifact and a refusal, not better prose.

## Proposal

Three changes, one of them enforced by the engine and two obligations written into the iteration record.

**An optional `Build` declaration with one completion refusal.** The compass `## PR stack` table may carry a `Build` column. When it does, a row naming a real layer PR must record a passing declaration (`pass (<command>)`); `mstar lint --type iteration` reports the row as `lint.iteration.pr-stack-missing-build`, and `mstar plan complete` refuses an earlier `Done` plan whose real-PR row records no passing build with `coordination.layer-build-unproven`. A table without the column keeps the contract it recorded, so an in-flight iteration is unaffected. The declaration is written from a probe run on the candidate layer HEAD against its predecessor only, using the project's declared build entry point, and it precedes the layer ref and the push.

**Landing as a conditional obligation that ends at merge-ready.** A layer whose landing prerequisite is met enters review → merge at its accountable plan's completion checkpoint and continues to merge-ready; only an outstanding merge-authorization gap (owner approval, bot gate, `ship it`) may leave it at merge-ready, and that gap is recorded in the layer's row. Waiting for iteration end is not a permitted reason. The obligation therefore stops where authorization begins: it cannot force an approval it does not have.

**Retraction recorded instead of silent re-opening.** A published layer folded into an adjacent one records `Superseded by <PR or layer ref>` in its row, closes the PR, keeps the ref until cleanup, and never re-issues the same content as one atomic PR without that row; the absorbing layer's row names the absorbed range. The plan template carries the matching planning field, an optional `Compile cluster` on each task, so a plan can declare the grouping the probe would otherwise discover.

**Relation to the earlier layer record.** `2026-11-27-iteration-layer-publication-lint.md` fixes whether a plan has a layer record; this record fixes whether that layer is a valid publication unit and when it must advance. It keeps that record's rejections: no `plan layer` verb, no new lifecycle state, no second write path. The build fact rides an optional column on the same table, and the landing fact rides the same row.

## Alternatives considered

- **Require the `Build` column everywhere, including in-flight iterations.** It is the cleaner contract, and it was rejected because it would retroactively invalidate the record an open iteration already wrote; the column is mandatory only in tables that declare it, and the template ships it for new iterations.
- **Execute the build in the engine from the recorded command.** It would turn a declaration into proof, and it was rejected for the same reason the earlier record rejected a `plan layer` verb: the engine would acquire a project-specific build surface, an environment, a language matrix and its own failure taxonomy, while the coordinator already runs that build to know the layer is publishable. The engine stays a judge of records.
- **Make landing mandatory by refusing close while a merge-ready layer is open.** It converts a missing approval into an unclosable iteration, so an owner who has not answered blocks the corpus promotion too. The obligation stops at merge-ready instead.
- **Prose only, with no column and no refusal.** This is the state the proposal replaces, and it failed observably: six layers were published and re-issued with nothing objecting.
- **A separate `Build` record per layer outside the compass.** A second artifact to keep in sync with the row it describes; the one table already holds what the refusal reads.

## Acceptance criteria

- `bun run validation:drift` passes with the ADR tree, skill budgets and corpus rules intact.
- A compass whose `## PR stack` table declares `Build` and whose real-PR row records no `pass` yields `lint.iteration.pr-stack-missing-build`, and the completing plan is refused with `coordination.layer-build-unproven`; the same compass without the column yields neither.
- `skills/mstar-iteration/references/pr-stack.md` states the build boundary, the conditional landing obligation and the retraction record, and no longer contains the earlier permission wording.
- The compass template and the plan template ship the `Build` column and the `Compile cluster` field, so a new iteration records both facts without reading this record.

## Risks

- **A written `pass` is a record, not proof.** The engine never executes a build, exactly as the earlier record intended; a coordinator who writes `pass` without running the probe produces a passing record over an uncompiled layer. Merge authorization and whole-chain proof remain the delivery evidence, and the probe's command is recorded so a reviewer can re-run it.
- **A table without the column keeps today's behaviour.** Coverage is per table, so an iteration that never adds the column is unchecked — the template is the mechanism that closes that gap for new work, not the engine.
- **The landing obligation can still be read as a suggestion.** The refusal covers the build fact, not the landing fact; nothing mechanically checks that a merge-ready layer advanced. If that proves to happen, terminal close can read the same rows — adding it now would be a second gate for an unobserved gap.
- **The `Compile cluster` field can drift from the probe.** It is a planning declaration, so a stale cluster name misleads the layer split; the probe stays authoritative, and an undeclared cluster leaves layer shape to it.

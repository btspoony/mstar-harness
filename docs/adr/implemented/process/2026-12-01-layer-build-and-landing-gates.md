# ADR: Gate layer publication on a build probe and make landing due from plan completion

Status: implemented — the build refusal ships with the engine and the prose, template and compass column ship with this record
Date: 2026-12-01

## Problem

Two layer facts had prose but no artifact.

The first is whether a layer's tasks form one compile unit. `skills/mstar-iteration/references/pr-stack.md` § Sizing measured a layer only by changed lines, so a layer could publish before anyone ran a build against its predecessor: a set of per-task ranges that each compile only together passed the size measure and failed the compiler. Nothing in the record said otherwise, because the only recorded facts were size, refs, readiness and merge evidence.

The second is when a published layer must advance. § Landing said a layer whose prerequisite is met *may* land before the iteration ends. Permission read as permission to wait: a reviewed, merge-ready layer could sit until iteration close with no refusal and no record, holding the review work of an entire iteration away from the target branch.

Both were observed in a real iteration. Six per-task layers that could not compile on their own were closed and re-issued as one atomic PR; the same content was submitted and reviewed twice. The re-issue was correct behaviour under the old contract — the size measure had nothing to object to, and waiting was allowed — which is why the fix is an artifact and a refusal, not better prose.

## Decision

**An optional `Build` declaration with one completion refusal.** The compass `## PR stack` table may carry a `Build` column. When it does, a row naming a real layer PR must record a passing declaration beginning with the whitespace-delimited token `pass` — the documented shape is `pass (<command>)`; `mstar lint --type iteration --profile mstar` reports the row as `lint.iteration.pr-stack-missing-build`, and `mstar plan complete` refuses an earlier `Done` plan whose real-PR row records no passing build with `coordination.layer-build-unproven`. A table without the column keeps the contract it recorded, so an in-flight iteration is unaffected. The declaration comes from a probe on the candidate layer HEAD against its predecessor only, using the project's declared build entry point, and it precedes the layer ref and the push. The engine never runs that build: it judges the record.

**Layer obligations read only real publications.** A `Repo / PR` cell that is empty or reads `pending`, `tbd` or `todo` is not a publication record, and a row carrying a non-empty `Superseded by` is history, so neither satisfies the plan's publication obligation — the absorbing layer does, by covering the original range.

**Landing is due from the accountable plan's completion checkpoint, and stops where authorization begins.** § Landing owns only what the stack adds: which layer advances at which checkpoint, the bottom-up order over the contiguous ready prefix, and where an authorization gap is recorded. `mstar-delivery/references/pr-delivery.md` keeps owning merge-ready, merge authorization and the unresolved conversation gate for every PR in the chain, and this record neither restates nor narrows them. Waiting for iteration end is not a reason to hold a layer; the obligation cannot force an approval it does not have.

**Retraction recorded instead of silent re-opening.** A published layer folded into an adjacent one records `Superseded by <PR or layer ref>` in its row, closes the PR, keeps the ref until cleanup, and never re-issues the same content as one atomic PR without that row; the absorbing layer's row names the absorbed range and the plan that owns it. Whole-chain proof rests on the absorbing layer covering the original range, and cleanup's merged-only rule never deletes a retracted ref, so it stays as reported residue. The plan template carries the matching planning field, an optional `Compile cluster` on each task, so a plan can declare the grouping the probe would otherwise discover.

**Relation to the earlier layer record.** `2026-11-27-iteration-layer-publication-lint.md` fixes whether a plan has a layer record; this record fixes whether that layer is a valid publication unit and when it is due. It keeps that record's rejections: no `plan layer` verb, no new lifecycle state, no second write path. The build fact rides an optional column on the same table, and the landing fact rides the same row.

## Alternatives considered

- **Require the `Build` column everywhere, including in-flight iterations.** It is the cleaner contract, and it was rejected because it would retroactively invalidate the record an open iteration already wrote; the column is mandatory only in tables that declare it, and the template ships it for new iterations.
- **Execute the build in the engine from the recorded command.** It would turn a declaration into proof, and it was rejected for the same reason the earlier record rejected a `plan layer` verb: the engine would acquire a project-specific build surface, an environment, a language matrix and its own failure taxonomy, while the coordinator already runs that build to know the layer is publishable. The engine stays a judge of records.
- **Make landing mandatory by refusing close while a merge-ready layer is open.** It converts a missing approval into an unclosable iteration, so an owner who has not answered blocks the corpus promotion too. The obligation stops at the plan's completion checkpoint instead.
- **Prose only, with no column and no refusal.** This is the state the decision replaces, and it failed observably: six layers were published and re-issued with nothing objecting.
- **A separate `Build` record per layer outside the compass.** A second artifact to keep in sync with the row it describes; the one table already holds what the refusal reads.

## Consequences

- **A written `pass` is a record, not proof.** The engine never executes a build, exactly as the earlier record intended; a coordinator who writes `pass` without running the probe produces a passing record over an uncompiled layer. Merge authorization and whole-chain proof remain the delivery evidence, and the probe's command is recorded so a reviewer can re-run it.
- **A table without the column keeps the old behaviour.** Coverage is per table, so an iteration that never adds the column is unchecked — the template is the mechanism that closes that gap for new work, not the engine.
- **The landing obligation can still be read as a suggestion.** The refusal covers the build fact, not the landing fact; nothing mechanically checks that a merge-ready layer advanced. If that proves to happen, terminal close can read the same rows — adding it now would be a second gate for an unobserved gap.
- **The `Compile cluster` field can drift from the probe.** It is a planning declaration, so a stale cluster name misleads the layer split; the probe stays authoritative, and an undeclared cluster leaves layer shape to it.
- **A retracted ref survives cleanup.** Today's cleanup deletes a remote ref only after its PR shows merged, so a closed-but-unmerged retracted PR has no deletion path; the ref is retained and reported rather than silently dropped, which is the accepted cost of keeping per-row history honest.

## Addendum (2026-12-31)

- **Retired completion-store call site.** The `mstar plan complete` refusal `coordination.layer-build-unproven` and `mstar lint --type iteration --profile mstar` coupling to execution-store plan status are retired with `store.db` and the `plan.*` family. File-native landing is `mstar run land --run <id> --track <id>`, which enforces stacked predecessor order and proves Git landing via `proveLandedDelivery` (it never executes or trusts a recorded `pass (<command>)` build string). PR merge authorization and merge gates stay with `mstar pr merge-gate` and `skills/mstar-delivery/references/pr-delivery.md`.
- **Surviving compass and delivery rules.** Where a delivery compass is used, the file-only compass lint still runs `lintIterationCompass` and checks the optional `Build` column rule as `lint.iteration.pr-stack-missing-build` (`case "iteration"` in `packages/commands/src/families/validation.impl.ts`). The non-mechanical principles — layer compile-unit probes run by the coordinator before publication, bottom-up contiguous-ready-prefix landing, `Superseded by` retraction records rather than silent PR replacement, and merge authorization never forced by a publication rule — remain the rationale for stack delivery, while run-level track order and landing proof are enforced over `{RUNS_DIR}` ledgers.

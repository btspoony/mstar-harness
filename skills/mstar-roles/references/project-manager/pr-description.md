# Public PR Description Contract

Use this body interface when opening a standalone development PR or an iteration PR. Readers should understand the change and its evidence without reading the diff. It adds no receipt, validator or hash requirement and changes no merge authorization; a `visual-e2e` plan's publication gate is owned by `pr-delivery.md` § Publish the PR. When a later push (including review fixes) invalidates published Evidence, Visual evidence, Untested or Open findings, refresh those sections in the same PR body. Write the following in order.

## First line

Start with one sentence stating what changed, who benefits and how.

## Evidence

Show actual, comparable before/after observations proving this change works, not a retelling of the diff. Include the scoped command or procedure and its observed results. Publish the applicable form:

- Bug: the reproduction, a regression test failing before the fix and passing afterward, and one line of root-cause evidence. When no test can reach the path, publish actual before/after runs of the same reproduction instead and explain under Untested why no regression test covers it.
- Visual: before/after comparison screenshots, before on the left and after on the right, published under the public-reference rule — never a local artifact path — whose eligibility and read-back are owned by **`mstar-phase-gates`** (frontend verification mode) § Phase 2; offering them adds no capture task and no scenario row to a plan that owes none, and `visual-e2e` captures belong in `## Visual evidence` below.
- Performance: a before/after table from the same machine, dataset and command, stating the conditions.
- Documentation or agent instructions: before/after counts from scoped static checks; these do not prove runtime compliance.

Check selection belongs to the seat that produces the evidence; this interface specifies what readers see. Real-browser/E2E work beyond the plan's owner-confirmed `visual-e2e` task still needs separate authorization under `references/project-manager/acceptance.md` § Narrow acceptance-execution exception. Disclose unavailable evidence under Untested rather than inventing results or expanding verification authority.

## Visual evidence

Required for a standalone development or iteration PR body, each delivered plan's content set by its declared `ui_verification_mode` (a plan whose front matter carries no declaration states `N/A — mode not declared (plan predates ui_verification_mode)` rather than inferring one): `visual-e2e` carries one row per plan-named scenario with the scenario, viewport/theme, expected versus actual, outcome (`passed | failed | blocked`), and the link that scenario's evidence resolves at — the published attachment or comment link, or an owner-approved hosted copy whose access and retention are stated beside the scenario, never the local artifact path the phase 1 record holds — with the long material (flow video, logs, reproduction, environment) in the linked comment rather than the body — filled from what the publisher actually published and read back, never from an assumed or prepared URL, because the plan's final task records local artifacts only and publication belongs to publishing this PR; a command's exit status is not proof, a partial attachment failure blocks publication, and every URL must resolve on the head being published; `unit-lint` writes `N/A — unit-lint mode` and keeps its test/lint evidence; `N/A` writes `N/A — no frontend deliverable`. A head push that changes a verified surface invalidates the affected rows, which are recaptured and republished before merge-ready → **`mstar-phase-gates`** (frontend verification mode) owns capture phases, publication surfaces, public-reference eligibility, oversize recovery and read-back.

## Try

Give one command readers can run to try the change themselves, distinct from the verification command. If not applicable, state why.

## Untested

List what was not verified, carrying forward PM Acceptance's unverified ACs and any truncated coverage. Write `None` when nothing remains untested. Disclosure does not turn an unsupported required AC into a pass.

## Open findings

List every open issue linked to the delivered plan(s) with its severity, tracking location and blocker-defer flag, or write `N/A — none open`. This applies to standalone and iteration PRs alike; the disclosure contract is `references/project-manager/qc-and-residuals.md`.

## Merge danger

Write `Door: one-way | two-way` and one `Blast radius` line naming the affected users, systems or data. Door describes rollback cost, not severity: a change that cannot be reverted without external coordination is `one-way`; otherwise it is `two-way`.

## Iteration-only additions

Include the `pr_merge_policy` required by `mstar-roles/references/project-manager/pr-delivery.md`「Publish the PR」item 5; its definition stays there. For a layer PR also state the stack position: iteration id, layer order, predecessor PR and accountable plan (`mstar-iteration/references/pr-stack.md`「Opening」). Standalone PRs do not invent a compass or iteration policy.

Follow the project's title convention when one is declared.

# Public PR Description Contract

Use for Direct Contract, standalone development and iteration PRs. Readers should understand the change and evidence without the diff. This adds no receipt, validator, hash or merge authorization; `references/pr-delivery.md` § Publish the PR owns visual publication gates. Refresh Evidence, Visual evidence, Untested, Open findings and Close-out after any invalidating push.

## First line

Start with one sentence stating what changed, who benefits and how.

## Evidence

Show actual, comparable before/after observations proving this change works, not a retelling of the diff. Include the scoped command or procedure and its observed results. Publish the applicable form:

- Bug: the reproduction, a regression test failing before the fix and passing afterward, and one line of root-cause evidence. When no test can reach the path, publish actual before/after runs of the same reproduction instead and explain under Untested why no regression test covers it.
- Visual: before/after comparison screenshots, before on the left and after on the right, published under the public-reference rule — never a local artifact path — whose eligibility and read-back are owned by **`mstar-phase-gates/references/verification.md`** § Phase 2; offering them adds no capture task and no scenario row to a plan that owes none, and `verification_surface: visual` captures belong in `## Visual evidence` below.
- Performance: a before/after table from the same machine, dataset and command, stating the conditions.
- Documentation or agent instructions: before/after counts from scoped static checks; these do not prove runtime compliance.

Check selection belongs to the seat that produces the evidence; this interface specifies what readers see. Real-browser/E2E work beyond the plan's owner-confirmed `verification_surface: visual` capture task still needs separate authorization under `skills/pm/references/acceptance.md` § Narrow acceptance-execution exception. Disclose unavailable evidence under Untested rather than inventing results or expanding verification authority.

## Visual evidence

Required for a standalone development or iteration PR body, each delivered plan's content set by its declared `verification_surface` and `verification_cadence` (a plan whose front matter carries no declaration states `none — declaration missing` rather than inferring one): `verification_surface: visual` with `verification_cadence: final` carries one row per plan-named scenario with the scenario, viewport/theme, expected versus actual, outcome (`passed | failed | blocked`), and the link that scenario's evidence resolves at — the published attachment or comment link, or an owner-approved hosted copy whose access and retention are stated beside the scenario, never the local artifact path the phase 1 record holds — with the long material (flow video, logs, reproduction, environment) in the linked comment rather than the body — filled from what the publisher actually published and read back, never from an assumed or prepared URL, because the plan's final task records local artifacts only and publication belongs to publishing this PR; a command's exit status is not proof, a partial attachment failure blocks publication, and every URL must resolve on the head being published; `behavioral` writes `N/A — behavioral surface` and keeps its probe/test evidence; `none` writes `N/A — no verification surface`. A head push that changes a verified surface invalidates the affected rows, which are recaptured and republished before merge-ready → **`mstar-phase-gates/references/verification.md`** owns capture phases, publication surfaces, public-reference eligibility, oversize recovery and read-back.

## Try

Give one command readers can run to try the change themselves, distinct from the verification command. If not applicable, state why.

## Untested

List what was not verified, carrying forward PM Acceptance's unverified ACs and any truncated coverage. Write `None` when nothing remains untested. Disclosure does not turn an unsupported required AC into a pass.

## Open findings

List linked open issues with severity, tracker and blocker-defer flag, or `N/A — none open` (`mstar-artifacts/references/severity-and-findings.md`).

## Close-out (OD-004)

Record `ADR: <path|none>`, `Spec: <path|none>`, `Knowledge: <path|none|skipped — reason>` (Direct Contract included), `verify doctor --app <app>` and `mstar audit health`; refresh `sync_commit` and `CONCEPTS.md`. Ledger-free Direct Contract runs no `mstar run archive`.

## Merge danger

Write `Door: one-way | two-way` and one `Blast radius` line naming affected users, systems or data. `one-way` means rollback needs external coordination; otherwise `two-way`. Use `mstar-blast-radius` (`/amazing-impact-check`) for subtle non-grep risk.

## Iteration-only additions
Include `pr_merge_policy` (`mstar-delivery/references/pr-delivery.md`「Publish the PR」item 4). Layer PRs also state stack position: iteration id, layer order, predecessor PR and accountable plan (`mstar-iteration/references/pr-stack.md`「Opening」). Standalone PRs invent no compass. Follow the project's title convention.

# Direct single-seat PR review

One read-only `code-reviewer` seat reviews the named PR, branch or diff and returns findings plus single-seat verdict evidence. It skips tier seats, owns no dispatch and never posts a GitHub Review; the lead pipeline's independent verdict/posting is unchanged.

## Target and re-review

Resolve the PR number, branch or explicit diff/scope. Read the diff plus changed files and direct importers; only findings introduced or worsened by this change count. One session reviews one PR; deferred siblings stay in the report/response.

A prior report is priority input: newest by `generated_at`, follow `supersedes:`, use its `head`/`base`. Revalidate prior findings; a fixed finding is not re-listed, and changed evidence reopens only that claim. No usable head/base means a fresh review with the reason. A re-review writes the increment diff from the primary checkout and reviews the increment.

## Evidence rules

Static by default, never a verification report. Cite exact `file:line`. If the smallest check settles the claim within budget, run it and report the confirmed defect; otherwise drop the claim. Unavailable verification is never a finding. Collector observations are leads; open the cited code yourself.

A finding needs all three:
1. Defect, not improvement: reachable normal-path trigger, observable wrong outcome if shipped (wrong output, data loss, broken contract, dead path, unreadable command, or a test failing/passing for the wrong reason). Rare theoretical edges are omitted unless scoped.
2. Introduced or worsened here; pre-existing untouched defects are out of scope.
3. Wrong artifact for tests/docs: a test fails/is flaky, pins wrong behavior, cannot run/is skipped, or pins a forbidden non-product fact; documentation changes what a reader does.

No polish: coverage, naming, organization, fixtures, duplication, wording, structure, formatting, abstraction, unmeasured micro-optimization, dependency upgrades and future extensibility are not listed or scored. The sole exception is a convention-only `nit` introduced here with a citable repo-wide `file:line` exemplar. Drop polish silently; record a substantive rejection as one Considered-and-rejected bullet.

## Attack, vet, verdict

Counter-example, simpler explanation and evidence verifiability per candidate; open cited lines; dedupe and dispose by-design or duplicate. The main agent is the final vet.

Classify findings `must-fix` (unsafe and reachable here), `should-fix` (substantive, not ship-stopping), `may-fix` (real non-blocking defect or test/doc finding capped here) or `nit` (the citable inconsistency). Test/doc findings never hold the merge. Leftover unmet linked-issue ACs are tally increments, not extra findings: an implementation AC that is unsafe-to-ship or a broken public contract increments must-fix (`blocked`), another implementation AC increments should-fix (`needs fixes`), and a tests/docs AC increments may-fix and never changes the verdict. Verdict evidence derives from the tally after those increments: must-fix -> `blocked`; else should-fix -> `needs fixes`; else `ship it`; `incomplete` only if stopped before synthesis, a required domain never opened, or an unreadable diff basis. Label it a single-seat direct review, not the tier's independent synthesis.

## Archive and output

Save under `{REVIEW_DIR}/<run-dir>/` (`<date>-pr<N>`, `-branch-<slug>` or `-diff-<short-sha>`): `report.md`, then `report-r2.md` etc. on re-review; never overwrite. Write through the primary checkout, never the review worktree. Frontmatter: `type: direct-pr-review`, `generated_at`, plus `head`/`base` when known. Body: findings, single-seat verdict evidence, evidence summary, `next`, optional `notes`, report path; never a posted URL. One claim is a finding or a lead, never both. Findings stay in the report; issue capture needs a separate request.

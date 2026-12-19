# 50-PR Recurring-Bug Regression Promotion Loop

Read-only proposal workflow that turns recurring defects from recent merged PRs into durable checks. It runs on demand or at natural maintenance checkpoints — no CI cron, background job, or automatic edits.

## Load order

Lifecycle-independent (Layer 3 pure domain method). Load alongside `mstar-coding-behavior/references/constraint-ladder.md` when choosing a promotion carrier; no `mstar-harness-core` boot is required unless a lifecycle conflict arises.

## Triggers

- Periodic maintenance (roughly every 50 merged PRs, or at the close of an iteration/release cycle).
- Explicit operator request to mine recurring regressions.
- A spike in repeat defects or reverts touching the same subsystem.

## Procedure (read-only until approved)

1. **Gather the last 50 merged PRs** using read-only commands:
   - Merged PR list: `gh pr list --state merged --limit 50 --json number,title,mergedAt,url`
   - Review threads and inline comments for each PR: `gh api repos/{owner}/{repo}/pulls/<n>/comments` and `gh api repos/{owner}/{repo}/pulls/<n>/reviews`
   - Revert commits in the window: `git log --grep="^Revert" -n 50 --oneline` (cross-reference the reverted PR number)
   - Optional signal when the repo uses the collaboration issue store: `mstar issue list` to spot issues with repeated occurrences.
2. **Cluster by root cause.** Group review comments and reverts by underlying failure mode (not wording or file path). Keep only defect classes that recur **`>= 2` times across distinct PRs**. One-off bugs stay in PR history or standard `Capture`; do not propose rules for single occurrences.
3. **Pick the strongest carrier** per `mstar-coding-behavior/references/constraint-ladder.md` (stop at the highest level that catches the defect):
   - **Unit / regression test** — when broken behavior or a contract regression can be reproduced with a fixture.
   - **Deterministic lint / hook rule** — when the bad pattern is statically detectable across diffs.
   - **1-line `REVIEW.md` rule** — only when no automated check can see the defect class. Keep it to one line; avoid multi-paragraph prose rules that drift and bloat review context.
   - If deleting an ambiguous option eliminates the mistake outright, note that design simplification as the preferred option.
4. **Emit the proposal table and stop.** Return a read-only table for maintainer review:

   | Defect class (root cause) | PR / revert links | Count | Proposed carrier | Target file & 1-line rule / test sketch |
   | --- | --- | --- | --- | --- |
   | `<root cause>` | `#123`, `#147` | `2` | `test` \| `lint` \| `REVIEW.md` | `<path>`: `<concrete check or 1-line rule>` |

   List skipped clusters briefly in one line (for example, `count = 1` or already covered by an existing check with its path). Wait for explicit owner/maintainer confirmation before editing any test, lint, hook, or `REVIEW.md` file.
5. **Apply approved items in a separate edit.** Implement only the confirmed promotions in a scoped change, referencing the source PRs in the commit/PR description. Do not copy incident narration into runtime rule prose; durable design rationale belongs in `{ADR_DIR}`.

## Guardrails

- Read-only by default: do not edit product code, tests, linters, `REVIEW.md`, or `AGENTS.md` without explicit approval on the proposal.
- No invented automation: do not add CI crons, bots, or scheduled workflows as part of this loop.
- No rule bloat: skip single-occurrence issues and never propose multi-paragraph prose when a test, lint, or 1-line checklist entry works.

## Completion criterion

A valid run produces a read-only proposal table where every candidate cites `>= 2` distinct merged PRs or reverts, maps to one carrier from the constraint ladder, names a concrete target path and 1-line rule/check sketch, leaves the working tree untouched, and waits for explicit maintainer confirmation.

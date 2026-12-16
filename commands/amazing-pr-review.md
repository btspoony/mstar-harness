---
name: amazing-pr-review
description: "Quick single-seat pre-merge review of a PR, branch or diff: one read-only seat returns findings and verdict evidence. Never posts, approves, requests changes or merges; default/deep or posting routes to the lead pipeline."
input: "[pr|branch|scope] [quick]"
---
# PR Review, Single Seat

## Entry

- Mode: `direct · read-only`; View: `code-reviewer`; Exit: findings + single-seat verdict evidence (no posted URL).
- Authority: read-only advisory; no edits, issues, plan/workflow rows or commits.
- Escalation: `default`/`deep` stops and names the lead route (`mgr` multi-seat review for non-delivery; `pm`/`pm-iteration` for delivery). Posting needs Owner authorization; otherwise local-report only.
- Closure: `skill=mstar-audit; unconditional=references/command-entries/amazing-pr-review.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/direct/finding-format.md=report; references/direct/pr-review.md=method`

The Closure line is the only loading instruction.

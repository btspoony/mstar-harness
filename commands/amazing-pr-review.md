---
name: amazing-pr-review
description: "Deep pre-merge review of a PR / branch / diff at quick / default / deep strength returned as findings and a single-seat verdict from one read-only seat; the lead pipeline adds tier synthesis and the posted GitHub review when a PR number exists. Read-only advisory — never approves, requests changes, or merges. Not for self-reviewing your own change."
input: "[pr|branch|scope] [quick|default|deep]"
---
# Deep PR Review

## Entry

- Work mode: `direct · read-only`
- View: `code-reviewer`
- Boot: `drt` direct protocol (preset `direct`) → bind `code-reviewer` and select `pr-review` → `mstar-audit` PR-review entry; no lifecycle core, role hub or host reference.
- Exit: findings + single-seat verdict report (no posted URL); the lead pipeline's verdict + posted review is unchanged

Procedure → skill `mstar-audit` → `command-entries/amazing-pr-review`; fallback: read `skills/mstar-audit/references/command-entries/amazing-pr-review.md` from the installed plugin/repo.

---
name: amazing-pr-review
description: "Quick, single-seat pre-merge review of a PR / branch / diff: one read-only seat returns findings and single-seat verdict evidence. Independent default/deep verdicts and the posted GitHub review belong to the lead pipeline, not this direct entry. Read-only advisory — never approves, requests changes, or merges. Not for self-reviewing your own change."
input: "[pr|branch|scope] [quick|default|deep]"
---
# PR Review, Single Seat

## Entry

- Work mode: `direct · read-only`
- View: `code-reviewer`
- Boot: `drt` direct protocol (preset `direct`) → bind `code-reviewer` and select `pr-review` → `mstar-audit` PR-review entry; no lifecycle core, role hub or host reference.
- Exit: findings + single-seat verdict evidence (no posted URL). `default` / `deep` need independent seats and a posted review, so a request for them stops and names the lead route (`/iteration-start` or `pm`); that pipeline's verdict and posted review are unchanged.

Procedure → skill `mstar-audit` → `command-entries/amazing-pr-review`; fallback: read `skills/mstar-audit/references/command-entries/amazing-pr-review.md` from the installed plugin/repo.

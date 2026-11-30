---
name: amazing-pr-review
description: "Deep pre-merge review of a PR / branch / diff at quick / default / deep strength: one tally-derived verdict, findings, and the posted GitHub review when a PR number exists. Read-only advisory — never approves, requests changes, or merges. Not for self-reviewing your own change."
input: "[pr|branch|scope] [quick|default|deep]"
---

# Deep PR Review

## Entry

- Work mode: `direct · read-only`
- View: `code-reviewer`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/code-reviewer.md` → `mstar-audit` (SKILL.md + `references/pr-review.md`) · `mstar-coding-behavior` (evidence discipline) · `mstar-branch-worktree` (worktree isolation) · `mstar-host` → active host reference (invoke capability; on dsh the `deep` tier's seats run the native `workflow` script `mstar-pr-seats` → `references/dsh-workflow-scripts.md` §3)
- Exit: verdict + report

A read-only, evidence-first review that decides whether a change is safe to ship. Output: the verdict computed from the finding tally (`ship it` / `needs fixes` / `blocked` on a settled run, or the derived `incomplete` override with its cause and unscanned scope), a display-only score band, the findings, and the GitHub Review URL when a PR number exists — posting is then mandatory, and the review never APPROVE / REQUEST_CHANGES / merges. **Advisory** — no workflow or plan write.

**Procedure SSOT** → `mstar-audit` SKILL.md (common core) + `references/pr-review.md` (`pr` variant: target resolution and re-review, tier ladder and budgets, three-stage pipeline, worktree isolation, synthesis, posting, report archive, batch).

## Execute

Execute **`mstar-audit` § `pr` variant end to end** (`references/pr-review.md`): resolve the target first and follow § Re-review when a prior report covers it, then resolve the tier per § Review depth (tiers) against that resolved scope and run the tier's seat plan under its wall-clock budget.

This session is the `code-reviewer` view and owns synthesis and posting: it may fan out only read-only `scout` / `explore` seats under an explicit delegation grant, and the posted GitHub `event: COMMENT` review is its own deliverable. One session reviews one PR; deferred sibling PRs are reported in the report and response. Confirmed findings are reported only — nothing is captured to the issue store unless the user separately asks — and no workflow, plan or state row is written. When the requested depth needs independent multi-seat review whose verdict must be independent of this one, stop and name `/iteration-start` or `pm` as the lead entry instead.

## Report

Verdict + findings + posted review URL, the `tier:` declaration with any degradation `- notes:` (§ Review depth), and the archived local report plus evidence under `{REVIEW_DIR}/<date>-pr<N>/`.

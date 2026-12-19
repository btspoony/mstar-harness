# ADR: Opt-in Owner-delegated PR Merge Sign-Off for `orche`

Status: implemented — `orche` denies PR Merge Sign-Off by default and may sign off an exact PR and current head SHA only under explicit, recorded opt-in Owner delegation while keeping deterministic gates and human-Owner-only waivers mandatory.
Date: 2026-12-19
Scope: `skills/orche/SKILL.md`, `skills/orche/references/wish-handoff.md`, `skills/orche/references/report.md`, `skills/mstar-dispatch-gates/SKILL.md`, `skills/mstar-harness-core/references/entry-contract.md`, `skills/pm-iteration/references/entry-modes.md`, `skills/mstar-roles/references/project-manager/pr-delivery.md`, and `AGENTS.md`.

## Problem

In supervised multi-track or autonomous runs where `orche` coordinates `pm` / `pm-iteration` sessions, requiring the human Owner to manually approve every `owner-gated` or standalone PR turns `orche` into a passive relay that stalls whenever the Owner steps away. Conversely, silently letting `orche` approve or execute merges breaks the separation of duties between goal supervision and merge authority, weakens unresolved-thread and review-bot waivers, and makes it unclear which head SHA any sign-off actually covered.

## Decision

`orche` supports **opt-in Owner-delegated PR Merge Sign-Off** under strict, explicit boundaries:

- **Denied by default; opt-in at supervision startup.** During `handoff` or patrol startup, `orche` explicitly asks the Owner whether to delegate **PR Merge Supervision & Sign-Off**. Silence means denied. When granted, `orche` records `pr_merge_signoff_delegated: owner-opted-in` (including scope and Owner confirmation) in the Lead Design artifact and its report.
- **Exact PR and current head SHA binding.** Under recorded delegation, `orche` verifies goal alignment and merge-readiness, then signs off the **exact PR number and current head SHA**. Any subsequent push invalidates that sign-off and requires a fresh check on the new head.
- **Mandatory deterministic gates and human-Owner-only waivers.** Delegated sign-off never bypasses required CI checks, attached review-bot bars, or `mstar pr merge-gate` (0 unresolved review threads, or written waivers issued solely by the human Owner naming each thread or finding/score on that head). `orche` may never waive unresolved threads, bot findings, or bot score thresholds.
- **Strict zero-edit and no-merge-execution boundary.** Even when delegated sign-off is active, `orche` writes no tracked files or product branches, creates no `store.db` plan/execution rows, never approves `Done`, and never executes `git merge` or `gh pr merge`. The human Owner, `pm`, or `pm-iteration` executes the merge once the recorded sign-off and deterministic gates pass.

## Alternatives considered

- **Silent default delegation whenever `orche` supervises a session.** Rejected: delegating merge authorization without explicit Owner opt-in creates an ambient privilege escalation where users lose visibility into who authorized merging to protected branches.
- **Grant `orche` direct merge execution (`gh pr merge` / `git merge`).** Rejected: combining supervision, sign-off, and execution in one identity removes the deterministic handoff point where `pm` / `pm-iteration` (or the Owner) re-verifies the live head SHA, merge-gate output, and repository policy immediately prior to merge.
- **Total ban on delegated sign-off, forcing human approval on every supervised PR.** Rejected: for long-running supervised deliveries where the Owner explicitly wants `orche` to verify goal fit and clear `owner-gated` PRs once all deterministic gates are green, a total ban creates avoidable stalls and encourages ad-hoc informal bypasses.

## Consequences

- Unattended or multi-track supervision can proceed end-to-end when the Owner explicitly opts in, without weakening default security posture for ordinary sessions where delegation remains denied.
- Human-Owner-only waiver authority remains cleanly separated: a stuck review thread, failing CI check, or unmet bot bar still stops for the human Owner even under delegated sign-off.
- Every delegated sign-off leaves an auditable record bound to an exact PR and head SHA, and every new commit invalidates it automatically.
- `orche`'s operational footprint stays strictly zero-edit and non-executing; `pm` / `pm-iteration` remains the single delivery actor that reconciles the live head and executes merges when authorized.

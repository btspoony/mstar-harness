# `amazing-help` direct card

## Entry
- Mode: `direct · read-only`; View: `none`; one seat, no second seat.
- Authority: read-only manual and entry router; no edits, issues, plan/workflow rows, commits, or execution of the routed task.
- Escalation: work requests, lifecycle or authorization conflicts, or multi-plan delivery stop and hand off to the `pm` skill, `pm-iteration` skill, or the owning entry.
- Exit: one concise reply with exact pointers and at most one copy-ready prompt.
- Constraints: read-only advisory; verify flags and schemas from current files, `--help`, or `schema --command` before citing; single-seat with no subagent dispatch.

## Inputs and triggers
- Input `[question|topic|symptom]`: bare summarizes available entries; a message asking to execute work bypasses help and hands off to its owning entry.
- Open `troubleshoot` (`references/troubleshooting.md`) for runtime errors, refusals, drift/lint failures, stalled PR loops, or version drift.

## Routing snapshot

| Need | Entry |
| --- | --- |
| Cross-session supervision, wish/handoff | `orche` |
| Non-delivery multi-seat audits, shadow checks, research | `mgr` |
| Single-plan or hotfix delivery | `pm` |
| Multi-plan iteration with stacked layer PRs | `pm-iteration` |
| Named read-only checks | `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/amazing-wish`, `/amazing-audit`, `/amazing-pr-review`, `/amazing-test-audit` |
| Explicitly authorized E2E check | `/amazing-e2e-check` |
| Direct writable maintenance sweeps | `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, `/codebase-skills-improve` |

Close calls: `pm` (one plan/hotfix) vs `pm-iteration` (multi-plan); `orche` (cross-session lead relay) vs `mgr` (multi-seat non-delivery); `mstar-audit` (broad findings) vs `mstar-blast-radius` (executable safety proof); `mstar-perf` (benchmarks/forensics) vs `mstar-verification` (functional/visual evidence); `teach` (how it works) vs `why` (rationale). Full Layer 0/3 map lives in `SKILL.md`.

## Workflow
1. Classify the question (setup, entry choice, close-call, `troubleshoot`, or CLI/MCP lookup); ask at most one clarifying question if ambiguous; hand straight off if the user asked for work.
2. Probe workspace state only when it changes the answer using read-only checks: `mstar-harness harness paths --check`, `mstar-harness doctor`, `mstar-harness status validate` (`mstar` is the short alias; state if the CLI is absent and continue from on-disk files).
3. Read the authoritative source (`SKILL.md`, doc, `mstar-harness <family> --help`, or `mstar-harness schema --command <id>`) before citing flags, options, or rules.
4. Lead with the answer, include at most one copy-ready prompt in a fenced block, cite exact pointers, and stop without executing underlying work.

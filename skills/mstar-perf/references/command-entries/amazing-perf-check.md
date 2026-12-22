# `amazing-perf-check` direct card

## Entry
- Mode: `direct · read-only`; View: `none`; one seat, no second seat.
- Authority: read-only benchmark vetting and bottleneck forensics; no production edits, issues, plan/workflow rows, or commits.
- Escalation: production fixes, sustained metric hillclimb loops, or multi-plan delivery stop and hand off to the `pm` skill or `pm-iteration` skill.
- Exit: one verdict report leading with a strict four-verdict label and qualifying context.
- Constraints: read-only; assign `inconclusive` whenever a limiter, tuning parity, or error/work-executed check is missing; single-seat with no subagent dispatch.

## Inputs and triggers
- Input `[vet|forensics] [target|artifact]`: state the claim, decision it changes, and expected noise floor before running.
- Open `vet` (`references/benchmark-checklist.md`) when vetting a benchmark, PR before/after number, or library/config choice.
- Open `forensics` (`references/direct/perf-forensics.md`) for optimization ordering (7 Performance Mantras), captured `cpuprofile`/`heapsnapshot`/trace/`spindump` SQLite forensics, or live runtime diagnosis.

## Verdict Rules
- Verdict vocabulary: `faster` | `slower` | `no measurable difference` | `inconclusive`.
- Mandatory `inconclusive` triggers (name the exact gap):
  - Claimed difference lacks a profiled limiter.
  - Any side ran untuned (debug build, missing index, commit-per-row, mismatched cache/flag parity).
  - Error counts or work-executed checks (questions #4 and #7 in `vet`) were skipped.
- Every primary number carries unit, run count, median plus range, and profiled limiter. A delta inside run-to-run spread reports `no measurable difference`.

## Workflow
1. Write the exact claim in shippable words, the decision threshold, and the expected noise floor.
2. Open `vet` and/or `forensics` matching the request lane.
3. Keep profiling outside the reported timing run; verify error and executed-work counts; run alternating A/B trials (`>= 5` per side unless an explicit ballpark exception applies).
4. Lead with the verdict, attach primary number plus full qualifying context, and link raw runs or profiler artifacts separately.

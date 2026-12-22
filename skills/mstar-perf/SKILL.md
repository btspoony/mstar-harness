---
name: mstar-perf
description: "Use when vetting a benchmark or speedup/regression claim, profiling a performance issue, inspecting captured CPU/heap/trace artifacts, or running metric-driven hillclimb loops. Read-only diagnosis unless the calling task authorizes edits."
---

# Performance Method (`mstar-perf`)

Evidence-first method for vetting performance numbers, diagnosing captured or live bottlenecks, and running iterative metric-driven hillclimbs without fooling the operator with noise, untuned sides, or unexecuted work.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Pair with `mstar-verification` when a deliverable owes functional or visual verification evidence alongside numbers.

## Workflow

1. **Write the decision and noise floor before running.** State the exact claim in shippable words, the outcome that changes the decision, and the expected run-to-run spread.
2. **Select the lane and open its reference.**
   - Vetting a benchmark, PR before/after number, or library/config choice → open `references/benchmark-checklist.md`.
   - Profiling a performance bug, inspecting captured CPU/heap/trace/spindump artifacts, or driving a sustained metric hillclimb → open `references/hillclimb-and-forensics.md` (and vet the baseline/harness with `references/benchmark-checklist.md`).
3. **Measure, isolate the limiter, and record the spread.** Run profiling outside the reported timing run, verify error and executed-work counts, and run alternating A/B trials (`>= 5` per side unless an explicit ballpark exception applies).
4. **Emit the verdict and primary number.** Report one of the four verdicts with unit, run count, median plus range, and the profiled limiter. Place raw runs and profiler artifacts in linked evidence rather than cluttering the PR body.

## Decision Rules

- **Strict verdict vocabulary.** Every number closes with exactly one verdict: `faster` | `slower` | `no measurable difference` | `inconclusive`.
- **Mandatory `inconclusive` triggers.** Assign `inconclusive` (and name the exact gap) whenever a claimed difference lacks a profiled limiter, any side ran untuned (debug build, missing index, commit-per-row, mismatched cache/flag parity), or error/work-executed checks (questions #4 and #7 in `references/benchmark-checklist.md`) were skipped.
- **Keep the qualifying context attached.** Every reported primary number carries unit, run count, median plus range, and profiled limiter. A gap inside the run-to-run spread reports `no measurable difference`.
- **One change, one measurement in hillclimb.** Freeze the vetted harness before looping, apply one architecture-grounded hypothesis per iteration, keep only wins that clear noise with a green regression gate, and revert everything else in full.
- **Scope boundary.** Read-only measurement, profiling, and forensics grant zero authority to edit production code outside the calling task's write ownership.

## Evidence

- Verdict (`faster` | `slower` | `no measurable difference` | `inconclusive`) stated first.
- Primary number with unit, run count, median plus range, and profiled limiter (for example: `p50 41 ms -> 33 ms, median of 7 alternating runs/side, range 32–35 ms after, single-core JSON parse bound`).
- Answers to the applicable vetting questions backed by actual command output, error counts, and work-executed counts (not code inspection guesses).
- For forensics or hillclimb: artifact paths, SQLite query/source symbol attribution (or paired diff), and iteration log (`decision.tsv` or `mgr` trail) with kept vs reverted rows.

## References

| When | Open |
| --- | --- |
| Direct `/amazing-perf-check` read-only task card | `references/command-entries/amazing-perf-check.md` |
| Direct forensics slice (7 Performance Mantras, Trace-to-SQLite, live diagnosis) | `references/direct/perf-forensics.md` |
| Vetting any benchmark, before/after PR claim, library/config comparison, or hillclimb harness before freezing | `references/benchmark-checklist.md` |
| Ordering optimization ideas (7 Performance Mantras), querying cpuprofile/heapsnapshot/trace/spindump via SQLite, live runtime forensics, or running a hillclimb loop | `references/hillclimb-and-forensics.md` |
| Formatting the performance evidence section of a PR description | `mstar-roles/references/project-manager/pr-description.md` (§ Evidence) |
| Collecting or independently judging non-perf product evidence | `mstar-verification` |

# Hillclimb and Forensics

Tactics for narrowing performance bottlenecks, inspecting captured artifacts, and driving sustained iterative optimization against a frozen metric. Vet every baseline and harness with `references/benchmark-checklist.md`.

## 7 Performance Mantras (Cost Order)

Apply in order from cheapest leverage upward; stop as soon as an earlier mantra clears the target (during hillclimb, borrow the ordering rather than the stop rule):

1. **Don't do it.** Drop work whose output nothing consumes rather than optimizing it.
2. **Don't do it again.** Memoize, cache, or reuse already-computed results safely.
3. **Do it less.** Shrink payload size, iteration count, frequency, or over-fetching.
4. **Do it later.** Defer non-critical work off the startup or user-wait path.
5. **Do it when they're not looking.** Precompute, warm, or schedule asynchronously off the interactive path.
6. **Do it concurrently.** Parallelize independent I/O or compute once contention is understood.
7. **Do it cheaper.** Micro-optimize instructions, allocations, or data structures only after 1–6.

## Trace-to-SQLite Forensics (Captured Artifacts)

For existing captures (`cpuprofile`, `heapsnapshot`, `.json.gz` trace, or `spindump`), read the fixed artifact instead of rerunning the app:

1. **Isolate raw payloads from the main context.** Parse large artifacts in a worker script or an isolated `drt` seat dispatched by the caller / `mgr` and bring only reduced query results back.
2. **Normalize into queryable SQLite before reading.** Load samples, stack frames, or heap nodes into SQLite (one row per sample, frame, or node) so hotspots are queried deterministically instead of guessed from raw JSON/text dumps.
3. **Query to the cause.** Rank self-time and inclusive-time frames and walk the call tree to the hot path; for leaks, follow retainer chains from the retained object to a GC root; for spindumps, isolate on-CPU or blocked threads and their wait reasons.
4. **Attribute to source symbols.** Map hot frames to `file`, `symbol`, and `line` via the artifact's own symbols. Mark unresolved frames honestly rather than guessing source locations.
5. **Diff paired captures when available.** Compare before/after SQLite tables to confirm a fix moved the hot frame. Without a paired capture, label the finding the strongest artifact-supported hypothesis rather than a confirmed root cause.
6. **Output:** artifact path and format, reduced finding, source symbol location, and whether a paired capture confirmed it.

## Live Runtime Forensics

Distinct from offline trace forensics — use when no capture exists yet:

1. **Capture real signal on the live surface** reproducing the user-visible symptom (profiler, trace, metrics, or counters — kept outside the reported timing run).
2. **Reduce to one smoking gun.** Strip noise until a single mechanism, thread, allocation spike, or wait explains the delay.
3. **Prove the mechanism cheaply before proposing a fix.** Use a targeted probe or temporary instrumentation to confirm toggling/isolating the suspect moves the signal. Keep production code untouched until the calling task authorizes edits.

## Scientific Hillclimb Loop

For sustained iterative improvement of one measurable metric (use a targeted fix instead for a one-off regression):

1. **Ground workload, metric, and stop predicate.** Trace the target, identify realistic dimensions (data size, history, state, concurrency), and pick a case reproducing the complaint. Fix one metric, its better direction, and a checkable stop predicate pairing a target with an attempt floor (for example, `>= 50% better than baseline AND >= 10 iterations`) so a lucky early run cannot end the sweep.
2. **Build, vet, and freeze the harness.** Confirm the harness separates hard realistic cases from easy cases. Vet it with `references/benchmark-checklist.md`, make it emit error and work-executed counts, and freeze one repeatable command (median of N alternating runs). Record the baseline metric plus a green run of the regression gate before any edit.
3. **Open a decision log.** Keep an untracked/gitignored append-only TSV (`decision.tsv`: `id`, `hypothesis`, `change`, `before`, `after`, `delta`, `tests`, `verdict`, `note`) or an equivalent `mgr` trail, and read it before each attempt.
4. **Run one architecture-grounded hypothesis per iteration.** Name the exact mechanism ordered by the 7 Performance Mantras (for example, "defer X off startup because it blocks first render"). Apply the single edit in an isolated worktree (fan independent hypotheses across parallel worktrees only when authorized), measure before/after on the frozen harness, and run the regression gate.
5. **Keep or revert cleanly.** Accept only when the delta clears the noise floor and the regression gate stays green; revert anything else in full. Stage accepted changes explicitly into one commit per accepted win. Record every row (kept or reverted).
6. **Push past the first plateau.** After several rejects in a row, pivot mantra category, combine near-misses, reread source/profiles, or test a bolder architectural move before declaring the hill climbed. Correctness and simplicity outrank raw speed: revert wins that break behavior and keep simplifications that hold the number.
7. **Stop cleanly and hand off.** Stop when the stop predicate holds or remaining ideas fall below worth-the-cost, without relaxing the predicate. If stuck, surface the blocker and exact gap. Return metric/target, baseline → final (`%` delta), kept vs reverted counts, one-line summary per accepted commit, decision-log path, and next best untried idea.

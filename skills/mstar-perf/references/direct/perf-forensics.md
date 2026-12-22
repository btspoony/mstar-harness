# Direct Performance Forensics

Read-only slice for ordering bottleneck ideas, inspecting captured artifacts, and isolating live runtime causes. Vet any baseline or harness with `references/benchmark-checklist.md`. Editing hillclimb loops escalate to `pm` or `pm-iteration`.

## 7 Performance Mantras (Cost Order)

Apply from cheapest leverage upward; stop as soon as an earlier mantra clears the target:

1. **Don't do it.** Drop work whose output nothing consumes rather than optimizing it.
2. **Don't do it again.** Memoize, cache, or reuse already-computed results safely.
3. **Do it less.** Shrink payload size, iteration count, frequency, or over-fetching.
4. **Do it later.** Defer non-critical work off the startup or user-wait path.
5. **Do it when they're not looking.** Precompute, warm, or schedule asynchronously off the interactive path.
6. **Do it concurrently.** Parallelize independent I/O or compute once contention is understood.
7. **Do it cheaper.** Micro-optimize instructions, allocations, or data structures only after 1–6.

## Trace-to-SQLite Forensics (Captured Artifacts)

For existing captures (`cpuprofile`, `heapsnapshot`, `.json.gz` trace, or `spindump`), read the fixed artifact instead of rerunning the app:

1. **Isolate raw payloads from the main context.** Parse large artifacts in an isolated worker script and return only reduced query results — keep raw dumps out of conversation context.
2. **Normalize into queryable SQLite before reading.** Load samples, stack frames, or heap nodes into SQLite (one row per sample, frame, or node) so hotspots are queried deterministically rather than guessed from raw JSON or text dumps.
3. **Query to the cause.** Rank self-time and inclusive-time frames and walk the call tree to the hot path; for leaks, follow retainer chains from the retained object to a GC root; for spindumps, isolate on-CPU or blocked threads and their wait reasons.
4. **Attribute to source symbols.** Map hot frames to `file`, `symbol`, and `line` via the artifact's own symbols. Mark unresolved frames honestly rather than guessing source locations.
5. **Diff paired captures when available.** Compare before/after SQLite tables to confirm a fix moved the hot frame. Without a paired capture, label the finding the strongest artifact-supported hypothesis rather than a confirmed root cause.
6. **Output:** artifact path and format, reduced finding, source symbol location, and whether a paired capture confirmed it.

## Live Runtime Forensics

Use when no capture exists yet:

1. **Capture real signal on the live surface** reproducing the user-visible symptom (profiler, trace, metrics, or counters — kept outside the reported timing run).
2. **Reduce to one smoking gun.** Strip noise until a single mechanism, thread, allocation spike, or wait explains the delay.
3. **Prove the mechanism cheaply before proposing a fix.** Use a targeted probe or read-only isolation check to confirm the suspect drives the signal. Production code stays untouched in this read-only entry.

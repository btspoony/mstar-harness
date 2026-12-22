# Benchmark Checklist

Vet every performance number — PR before/after claims, regression reports, hillclimb harnesses, and library/config choices — with run evidence rather than code guesses.

## Pre-run Checks

1. **Write the claim in shippable words.** State the exact sentence to ship (for example, "export is 30% faster at p50 on the 60k-row dataset"), the decision it changes, and the noise floor.
2. **Read the measurement script.** Record what it times, what it counts, and what it ignores (warmup, serialization, retries, errors, background queues).
3. **Check host load and core count.** Run `uptime` and `nproc` (or OS equivalent such as `sysctl -n hw.ncpu`). If background load cannot be stopped, interleave A and B runs so both sides share the noise, and record the contention.

## 7 Vetting Questions

Each question settles from a concrete run artifact, counter, or profile:

| # | Question | Settling check |
| --- | --- | --- |
| 1 | **Why not double?** | Profile outside the reported timing run (profilers add overhead). Check per-process CPU (`top`, `pidstat`), runtime profiler (`node --cpu-prof`, `py-spy`, `perf`), I/O wait, and syscall counts (`strace -c` on Linux). Map the hot spot to source and verify the load generator is not saturated first. Unchanged numbers require a limiter explanation before dismissing the change. |
| 2 | **Was it tuned?** | Run every side with production parity: release builds, production flags and env, batching/transaction settings, connection pools, matching cache warmth, and identical versions/data. A default/debug/unindexed limiter marks that side untuned; retune and remeasure before choosing a winner. Narrowing the claim to "as shipped today" still fails option-selection comparisons. |
| 3 | **Did it break limits?** | Check Amdahl, bandwidth, and core arithmetic: compare bytes/s to disk or network ceilings, ops/s × cost to available cores, and saved time to the changed piece's share (removing a 10% piece yields at most ~11% total speedup). Numbers past physical limits measured a cache, no-op, or bug. |
| 4 | **Did it error?** | Count failures and non-success responses, and verify output correctness rather than mere presence. Fast rejections and slow retries/timeouts distort latency. Add error counting when the harness lacks it. |
| 5 | **Does it reproduce?** | Execute at least 5 alternating A/B runs (`A, B, A, B, ...`) to neutralize warmup, lazy init, caches, and drift. Report median and full range. A gap inside the run-to-run spread reports `no measurable difference`; use a rank-sum test or harness stats on close calls. |
| 6 | **Does it matter?** | Pair any microbenchmark with the end-to-end user-wait path at realistic data size and concurrency, stating the micro piece's share of total wait. A 1% helper bounds total request gain to ~1%. |
| 7 | **Did it even happen?** | Verify the work executed inside the timed region: requests reached the server, rows landed, bytes were read, and outputs were consumed. Unawaited promises, uniterated generators, JIT dead-code elimination, and timeouts report timing for skipped work. |

## Ballpark Exception

When the operator explicitly asks for a quick ballpark estimate, 1 run is acceptable under two conditions:

- Questions **#4 (Did it error?)** and **#7 (Did it even happen?)** still get checked.
- The report states explicitly that it is a single unrepeated ballpark run.

Option selection (choosing libraries, architectures, or configs) stays excluded from the ballpark exception.

## Report Format

- **Lead with the verdict:** `faster` | `slower` | `no measurable difference` | `inconclusive`.
- **Keep the context attached:** primary number, unit, run count, median + range, and profiled limiter. Example: `p50 41 ms -> 33 ms, median of 7 alternating runs/side, range 32–35 ms after, bound by single-core JSON parse`.
- **Mark `inconclusive` explicitly** whenever a claimed difference lacks a named limiter, any side ran untuned, or questions #4 or #7 went unchecked; name the missing check.
- **Keep the PR body tight:** one primary number in the PR body, with full per-run tables, ranges, and profiler artifacts linked separately.

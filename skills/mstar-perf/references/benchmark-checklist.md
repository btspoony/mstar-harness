# Benchmark Checklist

Vet every performance number — PR claims, regressions, hillclimb harnesses, and library/config choices — with run evidence.

## Pre-run Checks

1. **Write the claim in shippable words.** State the exact sentence (e.g., "export is 30% faster at p50 on 60k rows"), decision changed, and noise floor.
2. **Read the measurement script.** Note what it times, counts, and ignores (warmup, serialization, retries, errors, queues).
3. **Check host load and cores.** Run `uptime` and `nproc` (or `sysctl -n hw.ncpu`). If load cannot stop, interleave A/B runs and note contention.

## 7 Vetting Questions

Each settles from a run artifact, counter, or profile:

| # | Question | Settling check |
| --- | --- | --- |
| 1 | **Why not double?** | Profile outside timed runs (`top`, `pidstat`, `node --cpu-prof`, `py-spy`, `perf`, `strace -c`). Map hot spot to source; check load generator saturation. Unchanged numbers need a limiter explanation. |
| 2 | **Was it tuned?** | Run every side with production parity: release build, prod flags/env, batching/tx, pools, cache warmth, identical data/versions. Untuned sides (debug, unindexed) invalidate winner selection — retune and remeasure. |
| 3 | **Did it break limits?** | Check Amdahl, bandwidth, and core math (bytes/s vs disk/net ceiling, ops/s × cost vs cores, saved time vs piece share; removing 10% yields <= ~11%). Past limits means cache, no-op, or bug. |
| 4 | **Did it error?** | Count failures/non-2xx responses and verify output correctness, not presence. Fast failures and slow retries distort latency; add counting if missing. |
| 5 | **Does it reproduce?** | Run >= 5 alternating A/B trials (`A, B, A, B, ...`) to neutralize warmup/drift. Report median and range; gaps inside spread report `no measurable difference` (use rank-sum/stats on close calls). |
| 6 | **Does it matter?** | Pair microbenchmarks with the end-to-end user-wait path at realistic size/concurrency, stating the micro share of total wait (a 1% helper caps total gain at ~1%). |
| 7 | **Did it even happen?** | Confirm work executed inside the timed region (requests hit server, rows landed, bytes read, outputs consumed). Unawaited promises, uniterated generators, DCE, and timeouts time skipped work. |

## Ballpark Exception

For an explicit quick ballpark request, 1 run is acceptable if **#4 (Did it error?)** and **#7 (Did it even happen?)** are checked and the report labels it a single unrepeated ballpark run. Excludes option selection (libraries, architectures, configs).

## Report Format

- **Lead with the verdict:** `faster` | `slower` | `no measurable difference` | `inconclusive`.
- **Attach context:** primary number, unit, run count, median + range, profiled limiter (e.g., `p50 41 ms -> 33 ms, median of 7 alternating runs/side, range 32–35 ms after, single-core JSON parse bound`).
- **Mark `inconclusive` explicitly** on missing limiter, untuned side, or unchecked #4/#7; name the missing check.
- **Keep the PR body tight:** one primary number there; link full tables and profiler artifacts separately.

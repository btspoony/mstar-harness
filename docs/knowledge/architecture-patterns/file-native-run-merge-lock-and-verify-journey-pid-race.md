---
module: file-native mstar run merge lock and mstar verify journey process execution
date: 2026-12-31
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "landing or archiving tracks in a file-native run (mstar run land / mstar run archive)"
  - "recovering from a crashed mstar run merge.lock or diagnosing run.merge-lock-active / run.merge-lock-live"
  - "verifying landed delivery purely from Git (proveLandedDelivery)"
  - "writing or debugging verify.journey process-group abort tests or PID-file synchronization"
tags:
  - file-native-run
  - merge-lock
  - o-excl
  - stale-pid
  - prove-landed-delivery
  - verify-journey
  - pid-race
related_components:
  - packages/engine/src/domains/run/lock.ts
  - packages/engine/src/domains/run/land.ts
  - packages/engine/src/kernel/delivery-proof.ts
  - packages/commands/src/families/verify.ts
  - packages/engine/src/domains/run/verification-journey.ts
  - packages/commands/src/effects/process.ts
  - packages/commands/test/verify.test.ts
sync_commit: c717c6106a54f49f0cf0a16319b5395d2685ba05
last_updated: 2027-01-02
affected_paths:
  - packages/engine/src/domains/run/lock.ts
  - packages/engine/src/domains/run/land.ts
  - packages/engine/src/kernel/delivery-proof.ts
  - packages/engine/src/domains/run/ledger.ts
  - packages/commands/src/families/verify.ts
  - packages/engine/src/domains/run/verification-journey.ts
  - packages/commands/src/effects/process.ts
  - packages/commands/test/verify.test.ts
---

# File-native run merge.lock and verify.journey process/PID race lessons

## Context

With the execution store (`store.db` workflows/plans) retired ([2026-12-29-retire-execution-store-for-file-native-runs.md](../../adr/implemented/architecture/2026-12-29-retire-execution-store-for-file-native-runs.md)), multi-track runs coordinate on files and Git: a run's ledger (`{HARNESS_DIR}/runs/{RUN_ID}/ledger.json` / `{HARNESS_DIR}/runs/{RUN_ID}/ledger.md` via `packages/engine/src/domains/run/ledger.ts`) records tracks and landed SHAs, and a short-lived lock file (`{RUN_DIR}/merge.lock`) serializes landing and archiving for one run. Meanwhile `mstar verify journey --command <hermetic-cmd>` executes external shell commands and records real outcomes; testing its abort/timeout teardown produced a classic PID-file and fixed-timer race (fixed in `packages/commands/test/verify.test.ts`).

These three areas share a single engineering principle: **never infer ownership, liveness or completion from unverified file presence or wall-clock sleeps — use atomic creation, observed process state, and Git/tree proofs.**

## Guidance

### 1. `{RUN_DIR}/merge.lock` acquisition: `O_EXCL` (`wx`) creation, not test-then-write

`acquireMergeLock` in `packages/engine/src/domains/run/lock.ts` creates `{RUN_DIR}/merge.lock` with `openSync(path, "wx")` (Node's `O_CREAT | O_EXCL`), writing a JSON record `{ pid, trackId, acquiredAt, host }` (where `acquiredAt` is `new Date().toISOString()` and `host` is `hostname()`). Only `EEXIST` is treated as contention (returns `null` from `tryCreate`); other open errors propagate.

Pitfalls and rules around this:
- **Never do `existsSync` then `writeFileSync` to claim a lock.** Two landing processes would both pass `existsSync` and both enter the critical section. Exclusive create (`"wx"`) is the atomic mutex.
- **An existing lock without `forceStaleLock` refuses with `run.merge-lock-active`.** The `RunError` carries `lock_path`, the parsed `holder` record, and a `recovery` string naming the exact command to retry with `--force-stale-lock` (`mstar run land --run ... --track ... --force-stale-lock` or `mstar run archive ... --force-stale-lock`). An unreadable/corrupt lock file is parsed as `holder: null` (`readLock` returns `null` on bad JSON or non-string/missing fields) and still refuses unless explicitly forced — corrupt lock bytes never fail open.
- **Explicit `--force-stale-lock` still refuses a LIVE same-host holder (`run.merge-lock-live`).** Before removing a lock, if `existing !== null && existing.host === hostname() && processAlive(existing.pid)`, `acquireMergeLock` throws `run.merge-lock-live` with recovery to wait for or stop that exact PID first. `processAlive(pid)` uses `process.kill(pid, 0)` and treats `EPERM` as alive (process exists, we just cannot signal it) — never equate `EPERM` with death.
- **Cross-host locks can only be proven stale via explicit override.** Liveness via `process.kill(pid, 0)` is meaningful only when `existing.host === hostname()`. A lock left by a dead container or different machine cannot be checked for liveness locally, so automatic refusal without `--force-stale-lock` plus explicit operator confirmation (`--force-stale-lock`) is the recovery boundary — never silently auto-steal locks by timeout age alone.
- **Stale recovery re-acquires atomically and detects the steal race.** After clearing the stale-holder check, `acquireMergeLock` calls `unlinkSync(path)` and immediately calls `tryCreate()` (`"wx"`) again. If a competing writer created a new lock in between (`tryCreate` returns `null` again), it throws `run.merge-lock-active` ("Another writer acquired the merge lock ... while stale recovery ran") instead of overwriting or entering the critical section. Always retry exclusive create after unlink and fail closed if it loses the race.
- **Release checks lock identity before unlinking.** `releaseMergeLock(handle)` reads the current file and unlinks ONLY if both `current.acquiredAt === handle.record.acquiredAt` and `current.pid === handle.record.pid` match (and leaves a replacement writer's lock intact if ours is gone or unreadable). Without this check, a slow holder that finishes late would delete the lock now owned by someone else. Note the `acquiredAt` timestamp is written from milliseconds precision — do not reuse a stale handle across two acquisitions by the same PID in the same millisecond; `landRunTrack`/`archiveRun` acquire fresh handles per call.

### 2. Run `land` and `archive` share the lock and pure-Git landing proof

`packages/engine/src/domains/run/land.ts` wraps both `landRunTrack` and `archiveRun` in the same lock:
- `landRunTrack` acquires with `trackId` (`acquireMergeLock(runDirOf(...), input.trackId, ...)`), runs inside `try { ... } finally { releaseMergeLock(lock) }`, and checks: run ledger status is `active` (`run.archived` otherwise), track is active (`requireActiveTrack`), zero open Steering Memos (`assertNoOpenSteeringMemos` enforces zero open Steering Memos as a hard landing refusal), stacked predecessor tracks already landed (`assertPredecessorsLanded`), branch recorded (`run.branch-missing` otherwise), and Git checkout/target/commit refs readable (`run.target-missing` when `mergeCommit` or branch target cannot be resolved via `gitObjectExists`).
- `proveLandedDeliveryOutcome` (and its thin wrapper `proveLandedDelivery` returning `ValidationResult[]` — `[]` iff `kind === "proven"`) in `packages/engine/src/kernel/delivery-proof.ts` proves landing **purely from local Git object/graph reads** (`rev-parse`, `merge-base`, `rev-list`, `gitAncestry`, `treeEntryAt`), never from a merge label or provider UI state. Only `outcome.kind === "proven"` allows writing `status: "landed"` to the ledger; `unproven` and `hard` both throw `RunError("run.land-unproven", ...)` ("Nothing was written.").
- **Routes and content checks in `proveLandedDeliveryOutcome`:**
  - A resolvable local delivery ref supplies the delivery tip. When the branch was deleted after merge, landing may instead use the recorded head if its commit object exists, or an explicit landing commit strictly after the ledger base that touches an owned path; the resolved tip is passed to the proof as `deliveryTip`. Never fabricate a branch ref or accept a pre-base/no-owned-path landing commit.
  - If delivery tip does not contain `accepted` in ancestry: if the tip's tree equals `accepted`'s tree, treat as a `rewritten` equivalent tip; otherwise inspect `merge-base` and accepted-range entries for content-carriage checks rather than assuming rewrite.
  - Accepted-content check (`acceptedContentOnTarget`) walks each entry in the accepted range (`acceptedRangeEntries`): a deleted path (`status === "D"`) must be absent on target, and every modified/added file's mode AND blob object on target must equal those at the accepted commit. Tree equality alone is not enough — a branch can carry the exact tree of a squash commit (`same-tree`, `squash` first-parent non-merge commit carrying `tip` tree) and still be `unproven` if `acceptedContentOnTarget` reports dropped files. Proven routes recorded on the track include `ancestor`, `merge`, `squash`, `content`, `same-tree` or `rewritten` (returned landed.route uses `outcome.route ?? "ancestor"`).
  - **Unreadable Git history is `hard`, never a pass or silent fallback:** when `gitAncestry` or `rev-parse` returns `undefined` (e.g. shallow clone missing objects, unfetched refs), `proveLandedDeliveryOutcome` returns `kind: "hard"` with `fetch` recovery instructions instead of guessing landed/not-landed. Fetch full history into the track's recorded checkout before retrying.
- `archiveRun` acquires the lock with pseudo-track id `"archive"`, refuses non-active runs (`run.already-archived` — note: archive is not idempotent, callers must expect `run.already-archived` on a retry) and requires a non-empty `--reason` (`run.reason-required`). `run.merge-lock-active` on archive protects tracks currently mid-landing from having their run archived underneath them (flagged in `packages/commands/src/gate-registry.ts` protected-risk notes).

## `verify.journey` command execution and the test PID-file race

### 3. How `verify.journey` runs and tears down commands

In `packages/commands/src/families/verify.ts` (`verb === "journey"`):
- `prepareJourneyExecution` (`packages/engine/src/domains/run/verification-journey.ts`) validates/normalizes the scenario and command (rejecting unit-only behavioral probes per `detectUnitOnlyBehavioralProbe`), returning `trimmedCommand` (`null` only when nothing to execute).
- The command runs as `["sh", "-c", prepared.trimmedCommand]` via `context.effects.spawn` with:
  - `cwd: context.cwd`, `env: buildHermeticJourneyEnv(process.env)`, `stdinMode: "ignore"`, `maxTailBytes: JOURNEY_STREAM_TAIL_BYTES`;
  - `processGroup: true` — in `packages/commands/src/effects/process.ts` this spawns with `detached: true` (on non-Windows) so the child leads its own process group and grandchildren belong to that group.
  - `signal: timeoutController.signal`, where `timeoutController` aborts on EITHER caller context.signal abort (`callerAborted = true`) OR a `JOURNEY_COMMAND_TIMEOUT_MS` (`90_000` ms) timer (`timedOut = true`), with `.unref()` on timers and removal of the caller abort listener + `clearTimeout` in `finally`.
- **Process-group kill semantics (`abort` in `packages/commands/src/effects/process.ts`):** on abort, it signals the process group with `SIGTERM` (`signalProcessGroup`), schedules `SIGKILL` to the group after `PROCESS_GROUP_KILL_GRACE_MS` (handling grandchildren that `trap '' TERM`), and also schedules a force-settle after `PROCESS_GROUP_KILL_GRACE_MS * 2 + 100` ms with destroyed stdio streams — because a grandchild inheriting pipe fds can keep Node's `close` event from firing even after SIGKILL.
- **Outcome derivation and refusal to lie:** `packages/commands/src/families/verify.ts` maps timeout to `{ exitCode: null, signal: spawned.signal, timedOut: true, errorMessage: "Command timed out after ...ms" }`. Caller abort that is not a timeout throws `command.cancelled` (`process admission cancelled`) — it is NEVER recorded as a failed journey outcome. For recorded runs, `recordVerificationJourney` refuses `--outcome passed` when the command timed out, errored, died by signal or exited non-zero (`verify.invalid-input` naming the failure detail and telling the operator to omit `--outcome` or pass `failed`/`blocked`), derives `passed`/`failed` from the exit status when `--outcome` is omitted, and builds a counterexample from the output tail on failure. Without `--command` (record-only mode), `recordVerificationJourney` records explicit `--outcome` results through `recordVerification`.

### 4. The PID-file race in `verify.journey` teardown tests (what broke and the fix pattern)

The hermetic test in `packages/commands/test/verify.test.ts` launches a shell command that backgrounds a `sleep 60` grandchild, writes the grandchild's PID (`$!`) to a PID file, and then tests (a) caller `AbortController` abort returning `command.cancelled` and killing the grandchild, and (b) a `trap '' TERM` shell whose TERM-ignoring process group still gets SIGKILLed.

Three mistakes made the old test flaky under CI startup load:
1. **Non-atomic PID file writes (`echo $! > pidFile`).** The reader could observe a created-but-empty or partially written file and parse `Number("") === 0` or `NaN`. Fix: publish via temp file + atomic rename in the shell command — write to `${pidFile}.tmp` with `printf '%s\n' "$!"` and then `mv` onto `${pidFile}`. On POSIX filesystems `mv` within the same directory is an atomic rename, so readers see either no file or a complete PID.
2. **Fixed wall-clock timer aborts (`setTimeout(() => controller.abort(), 150)`).** Under load, 150 ms could elapse before the child shell even executed its background launch — so abort fired before the PID file existed (or killed a shell that had not spawned the grandchild yet), making PID assertions and process-death checks race. Fix: start the `executeCommand` / `spawnProcess` promise WITHOUT a blind abort timer, then poll observable state with `waitForPidFile` (20 ms sleep loop up to a 5000 ms deadline, returning only when `readFileSync` parses as an integer `> 0`), and only then record `abortStarted = Date.now()` and call `controller.abort(new Error(...))`.
3. **Fixed post-abort sleeps and unawaited cleanup (`setTimeout(..., 100)` before `isAlive`).** After receiving `command.cancelled` or the `spawnProcess` result, a 100 ms sleep assumed grandchildren were already reaped. Fix: assert the command outcome first (`code === "command.cancelled"`, and measure abort-to-completion from `abortStarted` against a generous bound such as `< 5000` ms, excluding startup time), then call `waitForExit(pid, 3000)` (polling `isAlive(pid)` at 20 ms intervals until exit or deadline) before asserting `expect(isAlive(pid)).toBe(false)`. Always put `if (!controller.signal.aborted) controller.abort(...)` and `await commandPromise.catch(() => undefined)` in `finally` so a failing assertion never leaks a 60-second `sleep` process into the test runner.

Apply this pattern to ANY test that synchronizes with an external process: **publish state atomically (tmp + rename), wait for observed state rather than elapsed wall time, start latency measurements at the action under test, and bound-poll for postconditions instead of fixed sleeps.**

## Why This Matters

File-native coordination removes a central database mutex. Without `O_EXCL` creation, live-holder PID checks and identity-checked release, two agents can land conflicting tracks or archive a run mid-merge. And process-teardown tests that race startup with fixed timers produce the worst kind of CI noise: reds that disappear on rerun and train reviewers to ignore real regressions.

## When to Apply

- Touching `packages/engine/src/domains/run/lock.ts`, `packages/engine/src/domains/run/land.ts`, `packages/engine/src/kernel/delivery-proof.ts`, or run `archive`/`land` command flags in `packages/commands/src/families/run.ts`.
- Writing tests for `verify.journey` or `spawnProcess` process-group aborts in `packages/commands/test/verify.test.ts` or `.agents/skills/verify-mstar/` journeys.

## Examples

- `acquireMergeLock` / `releaseMergeLock` / `mergeLockState` in `packages/engine/src/domains/run/lock.ts`; call sites in `packages/engine/src/domains/run/land.ts`.
- `proveLandedDeliveryOutcome` routes in `packages/engine/src/kernel/delivery-proof.ts`; regression tests in `packages/engine/test/verification.test.ts` and run landing tests under `packages/engine/src/domains/run/` / `packages/engine/test/`.
- `waitForPidFile` and `waitForExit` helpers in `packages/commands/test/verify.test.ts` (lines ~182–205).

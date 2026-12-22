# Engineering Disciplines

Six tactical disciplines for debugging, boundaries, types, shared state, and multi-unit changes. Each names a contested engineering judgment and ships with a settling test answerable from a read, diff, or short observation.

## 1. Attack the premise

When two or more fixes sharing one premise fail the same gate, stop before attempt three, write the premise in one sentence, and run an observation that can falsify it before editing code again.

- **Failure signal**: patches vary in syntax while keeping the same assumed cause, target layer, or reproduction model intact.
- **Action**: state the premise explicitly ("the retry happens after X", "this config is loaded from Y"), probe the live path directly, and let that observation choose the next edit.
- **Settling test**: read the last two failed attempts side by side and ask whether they share one untested assumption.

## 2. Make operations idempotent

Reconcile observed current state against the goal state instead of replaying blind step sequences; design leftover artifacts (locks, temp files, claimed jobs) to be self-identifiably stale, and replace files atomically via write-temp-then-rename.

- **State reconciliation**: inspect what already exists before creating, migrating, or deleting so retries converge cleanly.
- **Staleness metadata**: attach owner, PID, epoch, or deadline metadata to claim/lock records so recovery detects abandoned work without guessing.
- **Atomic swap**: write complete output to a sibling temp file, then rename into place so readers see either the old or new complete artifact.
- **Settling test**: trace the operation and ask what happens if it runs twice in a row or crashes between any two writes.

## 3. Boundary discipline

Validate and narrow untrusted data at system boundaries, trust internal types once inside, and keep business logic in pure functions invoked by thin I/O shells.

- **Boundary parsing**: parse environment variables, CLI flags, HTTP payloads, disk files, and external responses once at entry, returning typed structures or explicit errors.
- **Thin shells**: keep filesystem, network, clock, and process calls in the outer shell while pure helpers hold branching, transformation, and validation rules.
- **Settling tests**: (a) is this data crossing a trust or process boundary right now? (b) can this logic become a pure function that the outer shell calls?

## 4. Domain modeling and type-system discipline

Encode valid domain shapes in types rather than runtime defensive prose, choosing the simplest total type and strengthening it only when the looser shape forces non-null assertions (`!`), casts, or throws.

- **Constructive shapes**: model non-empty lists as `[T, ...T[]]` and mutually exclusive states as discriminated unions instead of parallel optional fields.
- **Branded primitives**: produce branded IDs and validated wrappers only inside verifying guard functions, never through bare `as` casts.
- **Unknown containment**: stop `Record<string, unknown>` at the boundary parser; internal functions consume parsed domain types.
- **Narrowing hierarchy**: prefer `switch` on a discriminant, then `in`, then `typeof`/`instanceof`, then user-defined type guards (`isX`), leaving `as` as a last resort.
- **Exhaustiveness and inference**: close union switches with `const _exhaustive: never = x`, and prefer `satisfies` over `as` so literal precision survives.
- **Anti-overengineering settling test**: keep boring direct code until a second synchronized boolean or cross-file branch repetition appears in the diff.

## 5. Separate before serializing shared state

Checkout isolation is only the first layer: two writers editing different fields of one shared file, manifest, or in-memory object still create shared mutation and merge conflicts.

- **Default to separation**: give each actor its own output file, shard, or record and merge on read or during one final reduction step.
- **Earn serialization**: serialize structurally only when a genuine single-writer invariant demands it; reaching for a lock or queue is a design smell to check first.
- **Settling test**: list every write target per actor and ask whether two actors genuinely require one shared write target.

## 6. Build the lever and sequence verifiable units

For non-trivial repeated edits, migrations, or checks, do unit 1 by hand, build the minimal rerunnable script or codemod, and confirm it reproduces unit 1 before running it across the remaining units (a deterministic tool beats agent fan-out).

- **Lever shape**: keep the script small, local, deterministic, and inspectable; avoid turning a one-off migration into a framework.
- **Self-proving sequence**: deliver units or commits in an order where each step justifies the next (failing test to fix, subtraction to reshape, baseline to treatment) and ends with its own green check.
- **Settling test**: from the diff or artifact, is the rerunnable lever present (for producer/verification seats, did it reproduce unit 1), and does each delivered unit record its own green check?

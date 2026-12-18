# Architecture: refusal recovery registry and executable matrix

## Scope

This page describes the current contract for the covered refusal recovery surface: the engine-kernel registry, its typed producing contexts and admissible transitions, the command-layer spelling into executable argv or typed actions, the generated code-by-producing-context matrix, and the fail-closed coverage gates. It covers the covered inventory of cleanup guards, delivery violations and shared guards. The general envelope contract and full-surface `next[]` policy are in [agent-navigation.md](agent-navigation.md); operational risk tiers and gate metadata are in [command-risk-tiers.md](command-risk-tiers.md).

## Current state

### Kernel registry and producing context

`REFUSAL_RECOVERIES` in `packages/engine/src/kernel/refusal-recovery.ts` is the covered inventory. Each `RefusalRecoveryRegistration` carries one `code`, a `family` (`checkout-lifecycle`, `delivery-check`, or `shared-guard`), repository-relative `sources` naming the producing modules, a non-empty `recoveries` list, and an optional `stateIndependent: true`. A code has exactly one registration.

A `RecoveryStep` states:

- `producingContext`: the exact fact the refusal is raised on.
- `intent`: one declared `RecoveryIntent` from `RECOVERY_INTENTS`.
- `admissibleContexts`: the non-empty list of contexts the repair leaves behind.
- `requires`: optional non-empty detail-key markers identifying the producing cause when one code serves several causes.

`ProducingContext` is a discriminated union: `LifecycleContext` (`kind: "lifecycle-state"`, exact `state` from the workflow lifecycle statuses) or `PreconditionContext` (`kind: "precondition"`, non-blank `name`). The two are not interchangeable. `lifecycleContext` and `preconditionContext` construct them, and `contextKey` produces `lifecycle:<state>` or `precondition:<name>` for indexing and deduplication.

A registration never mixes context kinds. A shared guard normally has one precondition step, and a code that shares its identity with another cause carries `requires` markers so a refusal missing those detail keys is not treated as that cause and falls back to its caller's own text. Examples include `coordination.invalid-transition` requiring `active_checkout_paths` and `command.invalid-input` requiring `launch_directory`. `dashboard.harness-unavailable`, the dashboard's refusal before it opens its listener, is a shared guard on the `harness-dir` precondition with intent `harness.paths`; its generated matrix row starts `dashboard` from a directory with no resolvable root and clears by re-resolving the harness root with `mstar harness paths`, without starting a listener.

Lifecycle admissibility is a transition, not a restatement of the producing state. `recoveryOutcome(intent, from)` is the transition table: it returns the reachable lifecycle states for an intent raised in `from`, or `undefined` when no repair is admissible there. A completed lifecycle is never reopened or amended. A state-independent registration (`stateIndependent: true`) is allowed only on lifecycle-state steps for Git, process or repository-read blockers whose repair is identical in every lifecycle state; `recoveryFor` resolves it to its first step without an observed state.

`recoveryFor(code, observed?)` resolves a registration: state-independent registrations return their first step, a single precondition step returns itself, and otherwise the step whose producing context matches the observed lifecycle state or precondition name is selected. `validateRefusalRecoveryRegistry` refuses duplicate codes, missing sources or steps, mixed context kinds, state-independent precondition steps, unknown lifecycle states or blank precondition names, undeclared intents, empty admissible lists, admissible contexts of a different kind or unknown state, empty `requires`, duplicate producing contexts within one code, and lifecycle admissibility that disagrees with `recoveryOutcome`.

### Command-layer spelling and typed actions

`packages/commands/src/refusal-recovery.ts` owns how a registered intent becomes operator-facing output. `RECOVERY_ARGV` maps each `RecoveryIntent` to a renderer returning `{ argv?, action?, prose }`.

Executable argv is written as direct literals, with placeholders such as `<workflow-id>` or `<path>` preserved so the sentence and the executable continuation come from one step. The repair seam publishes only `mstar`, `git`, `chmod`, and `cp` programs; `mstar` argv is checked against the live CLI grammar. Continuations are scoped by `scopedArgv`: a flag-supplied session identity is carried as `--session-id` only for verbs in `SESSION_SELECTOR_VERBS`, a recovery's own replacement identity is never duplicated, and a resolved harness root is appended as `--harness` when the refusal names one.

Rendering can branch on the refusal's own facts. `remote.observe-dispatch` publishes `observe` followed by `outbox-dispatch`. The engine publishes `reviewed_resolution` on every dispatch refusal, including post-input fork or scope validation, a draining selector, an unresolved-ahead intent and a state-change race (`packages/engine/src/domains/collaboration/collaboration-remote.ts`). It is derived from the intent row's `resolves` value (constant `true` where a helper only runs for a reviewed resolution), and a refusal raised before the row awaits the intent read under the same handle, admitting the previous generation while the selector drains, and publishes a real boolean; the dispatch step carries `--input` only when `refused_verb` is `outbox-dispatch` and `reviewed_resolution` is `true`, while other carriers and ordinary intents use the base re-check alone. The dispatch operation is derived from the refusal's operation id.

`RecoveryAction` is the structured form for repairs that are not CLI argv:

| Kind | Shape | Use |
| --- | --- | --- |
| `engine` | `operation: "workflow-note-coverage"` plus workflow and optional file/harness | Re-read retained ledger coverage through an engine operation. |
| `env` | `name`, `sourceArgv` | Publish a launcher environment value; `MSTAR_RUN_ORIGIN` is sourced from `mstar session origin --shell`. |
| `terminal` | `reason`, optional `next` argv list | Structurally non-repairable or guidance-only causes with no honest local rerun. |

Most `terminal` actions omit `next` and publish guidance rather than a fake rerun — for example platform-unsupported delivery checks, cleanup protective conditions, an unknown remote outbox intent, a missing collaboration authority, a foreign cutover manifest, a stale observation, a conflicting outbox receipt, unresolved merge threads and incomplete review-setup operands. The launch-directory terminal action carries a `next` argv. A terminal action with `next` becomes an envelope continuation; a terminal action without it publishes a terminal navigation record and no argv.

`resolveStep` resolves the registered step against the observed lifecycle state, the `requires` cause markers, and the `recovery_authoritative` marker. A producer that marks its result `recovery_authoritative` short-circuits the registry's sentence and executable argv resolution, so the producer's own guidance and its explicit `next` win. Terminal actions still publish `details.navigation.action` even under the marker when no executable continuation is present. `renderRecovery` renders the sentence and argv from the same resolution, while `recoveryArgv`, `recoveryNext`, and `recoveryAction` feed the envelope. `refusalEnvelope` in `packages/commands/src/envelope.ts` gives an explicit input `next` precedence, then the registry argv, then a terminal action's named continuation, and includes the same `Next:` block in the refusal message. `recoveryArgvForStep` and `recoveryActionForStep` resolve one specific step so gates and the matrix judge every step, not whichever step a code-level lookup selects.

### Generated code-by-state matrix

`scripts/generate-refusal-recovery-matrix.ts` generates rows from `REFUSAL_RECOVERIES` through `matrixCases()`: every registration produces one row per producing context, keyed by lifecycle state or precondition name. Rows are never hand-listed independently of the registry; `DRIVERS` must supply a driver for each code-and-context key, and `undrivenRows()` is the missing-driver gate. Shared drivers live in `scripts/fixtures/refusal-recovery/providers.ts`, `delivery.ts`, and `cleanup.ts`.

Each row creates a disposable fixture repository and store, reaches the producing state through the same engine operations and CLI entry points, obtains the refusal (or a `worktree cleanup` decision reason carrying a covered cleanup code), then executes the registered step. `mstar` argv runs through the CLI entry; the other allowed programs run directly. A row may supply one `<input>` document per published step through `Observation.inputs`, so a multi-step recipe whose steps take different documents (for example `observe` an observation and `outbox-dispatch` a reviewed-resolution fork) runs each step with its own document; otherwise the row's shared facts apply. Structured actions execute the engine operation, publish the environment value, or record a terminal outcome; a terminal action records `terminal:<reason>` and proves no rerun is needed. For argv and engine/env actions, `cleared()` proves the producing condition is gone. A row that cannot be driven fails rather than being skipped. The matrix also runs a deliberately inadmissible negative row: the paused protective-path step executed while its lifecycle is running must be refused by the engine, proving the state policy is enforced. `bun run matrix:refusal-recovery` executes the matrix and exits non-zero on a failing row; `--json` prints the machine form. The module also exports focused public-API proofs used by gate selectors. The reviewed-resolution dispatch proof derives the published recipe from the observed carrier's own code and `reviewed_resolution` fact, executes the full observe-then-dispatch trace with per-step documents, and proves a post-input mismatch refusal still publishes `reviewed_resolution: true` and replays to fork validation rather than a missing-input refusal; it never fabricates an input to choose the recipe.

### Coverage gates and gate-registry join

`scripts/lint-refusal-recovery.ts` is the fail-closed coverage gate over the declared surface. It derives covered codes from real producer sources rather than a manual list: `cleanup.refuse.*` literals in `packages/engine/src/domains/workflow/cleanup.ts` and `worktree.delivery.*` literals in `packages/engine/src/domains/workflow/delivery-check.ts`. A newly raised code that is not registered fails. For every registration it runs the kernel validation, resolves each step's argv or action with the per-step resolvers, rejects prose-only recoveries, parses every published `mstar` argv against the live grammar derived by `extractCliGrammar` and `argvFailure` in `scripts/lint-refusal-quality.ts`, and requires a matrix row that is not in `undrivenRows()`. Counts printed by the gate are derived from source and the registry, never pinned.

`scripts/lint-gate-registry.ts` adds the elevated-gate join. Before checking gates it runs the same kernel registry validation and `recoveryShapeFindings()`, which resolves each registered step through `recoveryArgvForStep`/`recoveryActionForStep`, allows only the four published programs, and validates every `mstar` argv against the live CLI grammar. Its main entry fails on any malformed registration, recovery shape defect, missing recovery registration, or broken test selector. `--missing` reports the distinct recovery ids elevated gates name that the registry does not register, grouped by code.

CI runs `bun run matrix:refusal-recovery`, `bun run lint:gate-registry`, and `bun run lint:refusal-recovery` in `.github/workflows/ci.yml`. Kernel and command tests also prove registry validity, producer source literals, transition admissibility, generated matrix coverage, and rendered refusal text.

## Invariants

- One code has exactly one registration, one context kind, and at most one step per producing context.
- A producing context is either an exact lifecycle state or a named precondition; the two are never mixed or treated as interchangeable.
- A cause marker (`requires`) is required to identify a shared code's specific cause; a refusal missing the marker is not that cause.
- Admissible lifecycle contexts are the reachable states from `recoveryOutcome`, never a copy of the producing state; completed lifecycles are never repaired by reopening or amending.
- `stateIndependent` applies only to lifecycle-state steps.
- The kernel owns policy and transitions; the commands layer owns argv, typed actions, prose rendering and CLI grammar.
- Every published recovery is executable argv or a typed action; a terminal action never fabricates a rerun argv.
- An authoritative producer owns both the sentence and the executable continuation; its explicit `next` wins, while a terminal action may still publish `details.navigation.action`.
- Every registered row has a matrix driver that reaches the refusal and proves the repair or terminal outcome; any undriven row fails the gate.
- Covered source codes and gate counts are derived from the live source and registry, never pinned by hand.
- The gate-registry join checks each registered step and every elevated gate's recovery id; prose is never accepted as recovery proof.

## Where it lives

| Concern | Location |
| --- | --- |
| Kernel registry, producing contexts, intents, transition table, validation | `packages/engine/src/kernel/refusal-recovery.ts` |
| Command-layer argv, typed actions, scoping and rendering | `packages/commands/src/refusal-recovery.ts`, `packages/commands/src/families/navigation.ts` |
| Envelope integration | `packages/commands/src/envelope.ts` |
| Generated code-by-state matrix and drivers | `scripts/generate-refusal-recovery-matrix.ts`, `scripts/fixtures/refusal-recovery/` |
| Coverage gate and CLI grammar proof | `scripts/lint-refusal-recovery.ts`, `scripts/lint-refusal-quality.ts` |
| Gate-registry join and recovery shape check | `scripts/lint-gate-registry.ts` |
| Tests | `packages/engine/src/kernel/refusal-recovery.test.ts`, `packages/commands/src/refusal-recovery.test.ts`, `scripts/generate-refusal-recovery-matrix.test.ts`, `scripts/lint-refusal-recovery.test.ts`, `scripts/lint-gate-registry.test.ts` |
| CI entry points | `.github/workflows/ci.yml`, `package.json` scripts |

## Change obligations

- A new covered refusal code adds its kernel registration with sources, producing context, intent and admissible contexts, plus its command-layer argv or typed action and a matrix driver; a code raised by a declared producer without registration fails the coverage gate.
- A new recovery intent or step kind updates the kernel intent list, the transition table, the command-layer renderer, the generated matrix, and both gates in the same change.
- A changed lifecycle transition or admissibility rule updates `recoveryOutcome`, the registry validation, the matrix rows and this page together.
- A new shared code with multiple causes adds its `requires` markers and resolves only on the matching marker in the same change.
- A new published program or argv shape updates the program allowlist, CLI grammar extraction, matrix execution and coverage checks in the same change.
- A changed terminal action reason or continuation updates `RecoveryAction`, the command renderer, the envelope terminal handling and the matrix proof.
- A changed gate-registry recovery id or shape updates the gate registry and this page together; the gate stores the recovery id and never a second copy of argv.

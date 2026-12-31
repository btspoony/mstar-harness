# Architecture: refusal recovery registry

## Scope

This page describes the current contract for the covered refusal recovery surface: the engine-kernel registry, its typed producing contexts and admissible transitions, the command-layer spelling into executable argv or typed actions, and the fail-closed coverage gates. It covers the covered inventory of cleanup guards, delivery violations, verification/review/store preconditions and shared guards. The general envelope contract and full-surface `next[]` policy are in [agent-navigation.md](agent-navigation.md); operational risk tiers and gate metadata are in [command-risk-tiers.md](command-risk-tiers.md).

## Current state

### Kernel registry and producing context

`REFUSAL_RECOVERIES` in `packages/engine/src/kernel/refusal-recovery.ts` is the covered inventory. Each `RefusalRecoveryRegistration` carries one `code`, a `family` (`checkout-lifecycle`, `delivery-check`, or `shared-guard`), repository-relative `sources` naming the producing modules, a non-empty `recoveries` list, and an optional `stateIndependent: true`. A code has exactly one registration.

A `RecoveryStep` states:

- `producingContext`: the exact fact the refusal is raised on.
- `intent`: one declared `RecoveryIntent` from `RECOVERY_INTENTS`.
- `admissibleContexts`: the non-empty list of contexts the repair leaves behind.
- `requires`: optional non-empty detail-key markers identifying the producing cause when one code serves several causes.

`ProducingContext` is a discriminated union: `LifecycleContext` (`kind: "lifecycle-state"`, exact `state` from the workflow lifecycle statuses) or `PreconditionContext` (`kind: "precondition"`, non-blank `name`). The two are not interchangeable. `lifecycleContext` and `preconditionContext` construct them, and `contextKey` produces `lifecycle:<state>` or `precondition:<name>` for indexing and deduplication.

A registration never mixes context kinds. A shared guard normally has one precondition step, and a code that shares its identity with another cause carries `requires` markers so a refusal missing those detail keys is not treated as that cause and falls back to its caller's own text. Examples include `coordination.invalid-transition` requiring `active_checkout_paths` and `command.invalid-input` requiring `launch_directory`. `view.harness-unavailable`, the workbench's refusal before it opens its listener, is a shared guard on the `harness-dir` precondition with intent `harness.paths`; its recovery re-resolves the harness root with `mstar harness paths` without starting a listener.

Lifecycle admissibility is a transition, not a restatement of the producing state. `recoveryOutcome(intent, from)` is the transition table: it returns the reachable lifecycle states for an intent raised in `from`, or `undefined` when no repair is admissible there. A completed lifecycle is never reopened or amended. A state-independent registration (`stateIndependent: true`) is allowed only on lifecycle-state steps for Git, process or repository-read blockers whose repair is identical in every lifecycle state; `recoveryFor` resolves it to its first step without an observed state.

`recoveryFor(code, observed?)` resolves a registration: state-independent registrations return their first step, a single precondition step returns itself, and otherwise the step whose producing context matches the observed lifecycle state or precondition name is selected. `validateRefusalRecoveryRegistry` refuses duplicate codes, missing sources or steps, mixed context kinds, state-independent precondition steps, unknown lifecycle states or blank precondition names, undeclared intents, empty admissible lists, admissible contexts of a different kind or unknown state, empty `requires`, duplicate producing contexts within one code, and lifecycle admissibility that disagrees with `recoveryOutcome`.

### Command-layer spelling and typed actions

`packages/commands/src/refusal-recovery.ts` owns how a registered intent becomes operator-facing output. `RECOVERY_ARGV` maps each `RecoveryIntent` to a renderer returning `{ argv?, action?, prose }`.

Executable argv is written as direct literals, with placeholders such as `<workflow-id>` or `<path>` preserved so the sentence and the executable continuation come from one step. The repair seam publishes only `mstar`, `git`, `chmod`, and `cp` programs; `mstar` argv is checked against the live CLI grammar. Continuations are scoped by `scopedArgv`: a flag-supplied session identity is carried as `--session-id` only for verbs in `SESSION_SELECTOR_VERBS`, a recovery's own replacement identity is never duplicated, and a resolved harness root is appended as `--harness` when the refusal names one.

Rendering can branch on the refusal's own facts. `remote.retry-verb` publishes the refused `status`, `bind` or `observe` verb with only the operands that verb's CLI grammar requires (`--input` for `bind` and `observe`), so the corrected document resubmits to the same verb; `remote.observe` publishes a terminal observation-refresh-required action and `remote.bind` publishes a corrected bind.

`RecoveryAction` is the structured form for repairs that are not CLI argv:

| Kind | Shape | Use |
| --- | --- | --- |
| `env` | `name`, `sourceArgv` | Publish a launcher environment value. |
| `terminal` | `reason`, optional `next` argv list | Structurally non-repairable or guidance-only causes with no honest local rerun (for example `retired-execution-command`, platform-unsupported delivery checks, unresolved merge threads, stale remote observations, missing collaboration authority, foreign cutover manifests). |

Most `terminal` actions omit `next` and publish guidance rather than a fake rerun — for example platform-unsupported delivery checks, cleanup protective conditions, a stale remote observation, a missing collaboration authority, a foreign cutover manifest, unresolved merge threads and incomplete review-setup operands. The launch-directory terminal action carries a `next` argv. A terminal action with `next` becomes an envelope continuation; a terminal action without it publishes a terminal navigation record and no argv.

`resolveStep` resolves the registered step against the observed lifecycle state, the `requires` cause markers, and the `recovery_authoritative` marker. A producer that marks its result `recovery_authoritative` short-circuits the registry's sentence and executable argv resolution, so the producer's own guidance and its explicit `next` win. Terminal actions still publish `details.navigation.action` even under the marker when no executable continuation is present. `renderRecovery` renders the sentence and argv from the same resolution, while `recoveryArgv`, `recoveryNext`, and `recoveryAction` feed the envelope. `refusalEnvelope` in `packages/commands/src/envelope.ts` gives an explicit input `next` precedence, then the registry argv, then a terminal action's named continuation, and includes the same `Next:` block in the refusal message. `recoveryArgvForStep` and `recoveryActionForStep` resolve one specific step so gates judge every step, not whichever step a code-level lookup selects.

### Static registry and grammar validation

Recovery coverage is checked statically against the live registry and CLI grammar; no generated code-by-state matrix, matrix driver fixtures, or missing-driver row set is produced or executed.

`scripts/lint-refusal-recovery.ts` derives `declaredCoveredCodes()` directly from producer source literals through `DECLARED_SOURCE_PATTERNS`: `cleanup.refuse.*` codes in `packages/engine/src/domains/run/cleanup.ts` and `worktree.delivery.*` codes in `packages/engine/src/domains/run/delivery-check.ts`. `gateFindings` reports an unregistered declared code (`unregistered-code`), every kernel validation message from `validateRefusalRecoveryRegistry` (`invalid-registration`), and every step that resolves to neither argv nor a typed action through `recoveryArgvForStep` / `recoveryActionForStep` (`prose-only`). Step resolution is judged on the step under test with synthetic producing details and every `requires` marker populated, never a code-wide lookup. Every published `mstar` argv must pass `argvFailure` against the live grammar derived by `extractCliGrammar()` from `scripts/lint-refusal-quality.ts` (`invalid-argv`).

`evaluateLiveRegistry()` wires the live `REFUSAL_RECOVERIES`, `declaredCoveredCodes()`, and `extractCliGrammar()`. The script entry point exits `0` and prints the registered count, declared surface code count, and `0 findings` when clean, or prints each `FAIL` line and exits `1`.

### Coverage gates and gate-registry join

`scripts/lint-refusal-recovery.ts` is the fail-closed coverage gate over the declared surface. A newly raised `cleanup.refuse.*` or `worktree.delivery.*` code that is not registered fails, as do invalid registrations, prose-only steps, and grammar-invalid `mstar` argv. Counts printed by the gate are derived from source and the registry, never pinned.

`scripts/lint-gate-registry.ts` adds the elevated-gate join. Before checking gates it runs the same kernel registry validation and `recoveryShapeFindings()`, which resolves each registered step through `recoveryArgvForStep`/`recoveryActionForStep`, allows only the four published programs, and validates every `mstar` argv against the live CLI grammar. Its main entry fails on any malformed registration, recovery shape defect, missing recovery registration, or broken test selector. `--missing` reports the distinct recovery ids elevated gates name that the registry does not register, grouped by code.

CI runs `bun run lint:gate-registry` and `bun run lint:refusal-recovery` in `.github/workflows/ci.yml` (`package.json` scripts `lint:gate-registry` and `lint:refusal-recovery`). Kernel and script tests prove registry validity, producer source literals, transition admissibility, static gate findings, and terminal-action rendering.

## Invariants

- One code has exactly one registration, one context kind, and at most one step per producing context.
- A producing context is either an exact lifecycle state or a named precondition; the two are never mixed or treated as interchangeable.
- A cause marker (`requires`) is required to identify a shared code's specific cause; a refusal missing the marker is not that cause.
- Admissible lifecycle contexts are the reachable states from `recoveryOutcome`, never a copy of the producing state; completed lifecycles are never repaired by reopening or amending.
- `stateIndependent` applies only to lifecycle-state steps.
- The kernel owns policy and transitions; the commands layer owns argv, typed actions, prose rendering and CLI grammar.
- Every published recovery is executable argv or a typed action; a terminal action never fabricates a rerun argv.
- An authoritative producer owns both the sentence and the executable continuation; its explicit `next` wins, while a terminal action may still publish `details.navigation.action`.
- Every covered producer code is registered and every registered step resolves to executable argv or a typed action that passes the static grammar and program checks; a prose-only or grammar-invalid step fails the gate.
- Covered source codes and gate counts are derived from the live source and registry, never pinned by hand.
- The gate-registry join checks each registered step and every elevated gate's recovery id; prose is never accepted as recovery proof.

## Where it lives

| Concern | Location |
| --- | --- |
| Kernel registry, producing contexts, intents, transition table, validation | `packages/engine/src/kernel/refusal-recovery.ts` |
| Command-layer argv, typed actions, scoping and rendering | `packages/commands/src/refusal-recovery.ts`, `packages/commands/src/families/navigation.ts` |
| Envelope integration | `packages/commands/src/envelope.ts` |
| Static coverage gate and CLI grammar proof | `scripts/lint-refusal-recovery.ts`, `scripts/lint-refusal-quality.ts` |
| Gate-registry join and recovery shape check | `scripts/lint-gate-registry.ts` |
| Tests | `packages/engine/src/kernel/refusal-recovery.test.ts`, `packages/commands/src/refusal-recovery-self-loop.test.ts`, `scripts/lint-refusal-recovery.test.ts`, `scripts/lint-gate-registry.test.ts`, `scripts/lint-refusal-quality.test.ts` |
| CI entry points | `.github/workflows/ci.yml`, `package.json` scripts |

## Change obligations

- A new covered refusal code adds its kernel registration with sources, producing context, intent and admissible contexts, plus its command-layer argv or typed action; a code raised by a declared producer without registration fails the coverage gate. Retired execution commands resolve to the terminal `retired-execution-command` action with no argv.
- A new recovery intent or step kind updates the kernel intent list, the transition table, the command-layer renderer, and both gates in the same change.
- A changed lifecycle transition or admissibility rule updates `recoveryOutcome`, the registry validation, the kernel tests and this page together.
- A new shared code with multiple causes adds its `requires` markers and resolves only on the matching marker in the same change.
- A new published program or argv shape updates the program allowlist, CLI grammar extraction and coverage checks in the same change.
- A changed terminal action reason or continuation updates `RecoveryAction`, the command renderer, the envelope terminal handling and the self-loop/terminal tests.
- A changed gate-registry recovery id or shape updates the gate registry and this page together; the gate stores the recovery id and never a second copy of argv.

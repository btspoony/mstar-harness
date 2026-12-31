# ADR: Object-first agent command surface with three-value admission

Status: implemented — the object-first catalogue, three-value admission, one-tool-per-family MCP fold and the coordinator/leaf seat split are the standing command surface; collaboration commands were deliberately left with their existing ids, semantics and data.
Date: 2026-12-10
Scope: engine execution domain, command catalogue, CLI/MCP discovery, runtime skills and host adapters

## Problem

At decision time the catalogue exposed 132 commands and 913 options through `getCommandDefinitions()`. Many options were transport facts — session identity, operation ids, revisions, root selection and harness paths — repeated across commands. The model had to discover grammar, reconstruct runtime state and perform bookkeeping the engine could derive. A failed guess added help reads and retries rather than useful work.

The cost was not only command count. The surface mixed four different things:

1. **Execution bookkeeping**: workflow registration, plan binding, progress, phase transitions, terminal discard.
2. **Persistent collaboration functions**: issues, relations, milestones, repository identity, migration, backup and provider reconciliation.
3. **Deterministic acceptance**: lint, worktree checks, review-report validation and merge-thread checks.
4. **CLI-unique tools**: scaffolding and structured external effects such as submitting a PR review.

Treating all four as one flat action list produced two opposite failures. Execution ceremony consumed context on ordinary tasks, while hiding collaboration functions removed capabilities the model could not reconstruct from a generic shell. An earlier audit initially made that second mistake by proposing to internalize `issue link/export/batch` and milestone writes; that classification was rejected and is not part of this decision.

Lint alone also could not authorize execution. It establishes document conformance, not caller identity, frozen input, concurrent ownership, idempotency or delivery proof. Conversely, a registered workflow was not evidence that its plan was correct or complete.

This record owns the model-visible command taxonomy, the boundary between execution automation and collaboration functions, and the evidence required before a command is admitted. The current surface it produced is described in [the object-first command surface spec](../../../specs/architecture/object-first-command-surface.md). It complements the implemented [zero-ceremony intent kernel](../../implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md), which owns broader domain extraction, loading and resource policy. The implemented [CLI/MCP parity](2026-09-26-command-and-mcp-parity.md), [agent navigation](2026-12-01-engine-output-as-agent-navigation.md), [bounded review seats](../process/2026-09-17-bounded-review-seats.md), [DSH identity](2026-10-19-dsh-native-identity-channels.md) and [capability-first host adapter](2026-12-06-capability-first-host-adapter.md) records remain current. Measurement and adoption follow the [model-calibrated maintenance record](../../implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md).

No other ADR is superseded. Their ownership is:

| Record | Retained ownership | Relationship to this ADR |
|---|---|---|
| `2026-12-06-zero-ceremony-intent-kernel.md` | Domain extraction, skill loading, risk-tiered review, resource signals and overall token target | Its §5 family-fold/tool-admission direction is realized here as concrete one-family/one-tool, action-schema and transport-exclusion rules. Its §4 risk-selected review policy remains the prerequisite for retiring `review.seats`. |
| [2026-12-09-direct-role-capability-packs.md](2026-12-09-direct-role-capability-packs.md) (implemented) | Direct-role identity, capability closure and startup loading | Complementary. This ADR governs command and transport surfaces, not which role skills load. |
| `2026-12-10-model-calibrated-harness-maintenance.md` | Experiment cohort, model identity, adoption and rollback evidence | This ADR points to it for efficacy proof and claims no token savings from static counts. |

## Decision

### 1. Admit a model-visible command by the value it makes verifiable

Every model-visible command serves at least one of these values:

| Value | Required answer | Typical evidence |
|---|---|---|
| **Input** | What exact structure, target, scope or constraint must the model supply? | A schema, scaffold, brief or diff input with deterministic validation |
| **Process** | What durable fact lets a stateless model know where work stands and what happens next? | A checkpoint, status projection, receipt or resumable operation |
| **Acceptance** | What machine-checkable result distinguishes complete, incomplete and failed work? | Exit code, violations, verdict or verified terminal receipt |

A command serving none of the three leaves the default model surface. It is not deleted from the codebase when an internal caller, host protocol or maintenance consumer still needs it.

A fourth class, **CLI-unique capability**, is admitted when a generic shell or file operation cannot preserve the required contract: a fixed external payload, an environment scaffold, a destructive-effect guard or a durable host protocol. It still declares its input, result and recovery. `harness init`, `harness report`, `pr review post` and guarded `worktree cleanup` are the current examples.

The test applies to the user-facing capability, not to whether its implementation is a separate process. Several capabilities may share one entry point; one capability may require several internal operations.

The same rule applies to input fields. An action publishes only the fields it consumes. Shared transport fields remain where authorization or idempotency requires them, such as `actor`, `operation` and `expect`; unrelated filters or payload branches are removed rather than silently stripped. Each action's schema and help are generated from that action's contract.

### 2. Separate execution authority from collaboration authority

The boundary is authority, not the word `store` in a command name.

**Execution authority** is the disposable working set in `{HARNESS_DIR}/store.db`: workflows, plan rows, sessions, leases, frozen inputs and operation receipts. The engine derives and mutates these facts; models do not copy CAS tokens, operation ids or session refs between commands to satisfy transport bookkeeping. Where a token is still accepted it is optional, and the transaction resolves it internally.

**Collaboration authority** is persistent business data in the collaboration lane or bound provider: issues, occurrences, relations, transitions, repository identity, milestones, bindings, observations and outbox intents. Its commands stay model-visible because they express user decisions and data transformations that cannot be inferred from execution state.

Two additional state classes are neither. The `planboard.md` lane is a short-lived pointer queue with no lifecycle authority, checked by `iteration planboard`. Host-local bindings, such as dsh `executionBinding` or omp model-handoff state, belong to their host adapter; they are neither copied into the execution store nor exposed as a second generic command family.

Consequences of the boundary: `store` operations keep describing collaboration data lifecycle, not execution history; `store backup` backs up collaboration data, and `store init` / `store upgrade` do not import or upgrade execution history. Store-level operations stay CLI-only by an explicit per-command transport declaration (currently all 24 store actions), not by a blanket payload claim: `store backup` covers the collaboration lane, and a remote status read returns selector, binding and repository diagnostics. The transport policy is separate from what an individual command reads or writes, and MCP omits the CLI-only `store` family entirely (no `mstar_store` tool); `mstar schema --family store` lists them and their shell routes.

### 3. Name commands by object first and action second

The object prefix answers "what am I operating on?"; the action answers "what am I doing?". This preserves the discoverability of the `plan`, `workflow`, `issue` and `store` families while reducing actions within each family.

Only genuinely cross-object capabilities are top-level: `status`-scoped reads, `lint`, `doctor`, `schema`, `dashboard` and `harness`. A flat `run`, `done` or `verify` is not the taxonomy because it hides whether the target is a plan, task, workflow or review. Execution entries therefore read `plan run`, `plan done`, `workflow resume` and `iteration run`.

### 4. Compose execution bookkeeping without inventing a resident runtime

Every CLI and MCP command is a **one-shot invocation**. No long-lived `plan run` or `review run` process waits for the model to return. A capability may be composed inside one engine operation, reused by a host adapter, or exposed as a separate model-visible command; it does not disappear merely because an orchestration entry could call it internally.

The classification is mandatory:

- **Input capability**: returns a structure the model needs before or during work, such as a task brief, diff package, seat prompt, path or schema.
- **Process capability**: returns durable state or a progress fact the model must consult between invocations, such as status, budget, remaining work or recovery state.
- **Acceptance capability**: validates an artifact or outcome and returns a deterministic verdict.
- **Internal transport**: launches a child process or binds a host protocol and is not useful as a standalone model action.
- **Execution bookkeeping**: a low-level write an execution intent composes, while keeping an explicit diagnostic or recovery route.

A capability is composed only when the same invocation consumes its result. If the model must query, supply or correct a fact between invocations, that capability keeps a model-visible entry. `plan prepare`, `plan progress`, `workflow evidence`, `roles dispatch`, `worktree qc-alignment` and `iteration push-check` are therefore independently callable at their decision points, even where a combined entry also records the same fact.

Delivered mappings are behavioral changes, not renames:

| Predecessor | Current behavior |
|---|---|
| `workflow register` | `plan run` reads a linted plan, derives identity and branch anchors, opens the execution transaction and records one supplied checkpoint. |
| `plan bind` / `session recover` | `workflow resume` is the explicit one-shot recovery entry and accepts a reason, an operation id and optional attestation; a bind the calling identity already holds returns `ok` with `replayed: true`. |
| `workflow phase` / `workflow lifecycle` | `workflow status` and `iteration next` derive the current stage. A valid transition may be composed; stop and abandon remain explicit intents. |
| `workflow delivery-worktree` / `workflow checkout` | `worktree register` records ownership so cleanup keeps its evidence; it performs no Git mutation. |
| `plan complete` / `status workflow-close` | `plan done` and `workflow close` re-prove scope, acceptance and delivery evidence before recording their distinct terminal states. |
| `workflow discard` | `workflow cleanup` is an explicit coordinator operation after a valid terminal close and required promotion. It requires a reason, derives the current revision inside the transaction and deletes only execution rows. |

Automation preserves one transaction for registration, frozen inputs and the replay receipt; caller and owner checks with refusal of live foreign-holder takeover; CAS or equivalent conflict detection inside the authoritative transaction; re-validation of completion and delivery evidence; separation of plan `Done`, workflow closure and actual merge; and explicit authorization for merge, publish, deletion and other destructive effects.

The model-facing result omits transport tokens — including `status.validate`, which publishes state and workflow summaries with CAS tokens removed — and exposes stable ids, state, evidence handles, violations and executable top-level `next[]`. The navigation invariants remain normative in [the agent navigation spec](../../../specs/architecture/agent-navigation.md): one CLI/MCP envelope, state-derived grammar-valid `next[]` on `ok` and `refused`, no empty navigation array, and preserved failure facts.

### 5. Hold one seat classification, stated in the command layer

The command layer is the single seat-classification owner. An entry declares whether it establishes a coordinator seat, acts through an existing binding, or is read-only. Both leaf guards derive from that declaration: the MCP `--seat leaf` check and the dsh `pre-execute` mirror, pinned to each other over the whole catalogue by a regression suite.

Inside the `workflow` seat family the rule is default deny: every workflow action is coordinator-only except the read-only `workflow.status`. `plan run`, `plan done`, `iteration run`, `session run` and `worktree register` join the coordinator set (and the whole `workflow` family besides `workflow.status` is coordinator-only); `plan prepare` and `plan progress` act through an existing binding and stay leaf-reachable; `plan status` is read-only and stays leaf-reachable without any binding. Read-only entries such as `iteration status`, `iteration next`, the `review` inspection actions, `worktree verify`, `worktree qc-alignment` and `schema` stay leaf-reachable.

Identity is transport-specific:

| Transport | Identity rule |
|---|---|
| CLI | Uses the operator's configured identity channel; no invented session argument |
| omp | Uses the managed host identity injection |
| dsh | Uses `exec.agent.id` through native tools; the generic MCP bridge cannot forward identity |
| Generic stdio MCP | Publishes a caller selector only under `--trust-caller-session-id`; otherwise identity-dependent actions refuse and name the CLI or native route |
| Unpinned MCP root | Requires an explicit root selector; launch cwd never supplies an implicit workspace |

`mstar_plan_bind` and `mstar_execution_clear` remain the dsh routes that own plugin-local state; `mstar_audit_validate` is removed in favor of the shared `mstar audit validate` command. A plugin and CLI that disagree on a command id refuse by name with a supported upgrade or CLI recovery; a missing definition must not throw during native-tool registration. Live foreign-holder takeover stays forbidden; recovery requires operator authorization, a reason and the existing audited recovery or attestation route.

### 6. Preserve collaboration semantics

No collaboration verb is replaced by a generic review or status operation.

- `issue link` keeps its two-form contract: an issue relation or a plan/iteration provenance target.
- `issue batch` keeps its 1–100 operation atomic boundary, positional references and batch-level replay.
- `milestone update --status delivered` remains an explicit state change requiring zero open issues; the engine also permits an empty milestone to be delivered, and that behavior is preserved.
- `milestone assign` remains the only issue-to-milestone association mutation.
- Remote outbox operations retain `enqueued`, `unconfirmed`, `confirmed`, `conflict` and `abandoned`; only `confirmed` proves an external effect.

Improvement comes from one authoritative schema, a concise object-level help page, and result text that explains what the receipt proves. The model does not have to read several skills to construct one valid payload.

### 7. Make acceptance explicit and proportional

Acceptance has two distinct levels:

1. **Implementation complete**: declared acceptance criteria pass in the reviewed scope, with no unmet required check.
2. **Delivery complete**: the implementation is merged or otherwise landed according to its declared route, and required evidence is recorded.

A green lint is evidence for the rule it implements, not a substitute for tests, behavioral review, delivery proof or owner authorization. `plan done` reports which level it establishes and never infers or performs a merge.

Fixed review-seat arithmetic is not an acceptance criterion. Independent review is selected for named risks such as concurrency, authorization, data migration, public contracts and expensive handoffs; protected controls and the existing PM acceptance authority remain until their owning records change. The zero-ceremony record owns the replacement policy, delivered as completion-scoped selection. `review seats` remains published until that replacement retires it.

### 8. Migrate discovery and skills with the commands

Command definitions are the grammar authority. CLI help, MCP tool discovery, `schema`, runtime skills and host adapters consume the same catalogue; there is no second command registry and no alias layer.

CLI and MCP share command semantics, input schemas, execution operations and refusals. Their discovery shapes differ: the CLI exposes command paths, while MCP publishes folded family tools over the same definitions. MCP tool count is bounded by object families, not command actions: one object family publishes one tool, such as `mstar_review` or `mstar_issue`, and `size`, `seat-prompt`, `budget`, `report-path`, `tally` and `verify` are `mstar_review` values; `pr review post`, `pr merge-gate` and `pr checks` are values of the `mstar_pr` tool's `action` parameter.

Each family schema publishes `action` and a bounded field union. Admission selects the action's own schema before execution and rejects fields belonging to another action; silently stripping them is forbidden. Large action-specific payloads stay behind `schema` rather than being duplicated into every tool description. `tools/list` carries concise purpose, supported actions and the retrieval handle, not the full workflow manual.

A transport-specific exclusion is an explicit per-command declaration with a documented reason, never a second implementation or a hidden semantic fork. The store lifecycle commands are declared CLI-only one by one — the declaration currently covers all 24 store actions — because they are operator-only maintenance (some create the execution authority; others operate on the collaboration lane or its provider state), not because any one of them exposes execution session rows; they are omitted from MCP tool publication (no `mstar_store` tool) and each keeps its own verbatim CLI route in `mstar schema --family store`. Silence is forbidden. A rename that changes a prefix must not silently change transport eligibility.

Every removed public command disappears from CLI help, MCP discovery, schemas, skill instructions and stale refusal text in the same cutover. Internal implementation may remain, but no legacy alias preserves the old model contract.

### What shipped

The delivered surface is 116 definitions in 22 families; the CLI-only `store` family publishes no MCP tool, and every other family folds to one `mstar_<family>` tool. The eight daily Plan/Workflow entries are `plan run`, `plan status`, `plan progress`, `plan done`, `workflow status`, `workflow resume`, `workflow close` and `workflow cleanup`, with `plan prepare`, `workflow evidence`, `workflow config`, `workflow delivery-snapshot`, `workflow note`, `plan findings-cleanup`, `iteration planboard`, `session origin`, `roles dispatch`, `host plugin`, `harness report` and `review validate-qc-report` independently callable. `review *` owns preparation and inspection; `pr review post`, `pr merge-gate` and read-only `pr checks` own PR state, checks and effects. `iteration run|status|next|push-check|planboard`, `session run|origin` and `worktree register|verify|qc-alignment|cleanup` complete the execution group. Scaffolds and acceptance checks landed as `harness init|paths|report`, `audit report|scan|validate`, `host plugin`, `review validate-qc-report` and `lint --type compound|design-md|skill`.

The cutover removed every superseded non-collaboration id from the published surface, including the `pr-review` family, `path resolve|check`, `worktree check` and the `migrate` stub.

## Alternatives considered

- **Keep all commands and improve help prose.** Preserves every route but leaves discovery and repeated derivation costs in model context. Rejected as the lead; better help remains part of the migration.
- **Flatten commands into generic `run`, `status`, `verify` and `done`.** Reduces visible verbs but hides the operated object and makes process state harder to locate. Rejected in favor of object-first grouping.
- **Delete every command that is not lint or a test.** Correctly identifies deterministic acceptance as valuable but discards input scaffolds, durable process state, external protocols and collaboration functions. Rejected.
- **Internalize issue, milestone and store collaboration commands as maintenance-only.** Appears to reduce surface cost but removes persistent business operations the model needs. Rejected; the audit's earlier classification is withdrawn.
- **Automate the entire execution state machine, including merge and cleanup authorization.** Removes ceremony but conflates reversible bookkeeping with consequential effects. Rejected; authorization and destructive-effect boundaries stay explicit.
- **Compile skills, CLI and MCP from one workflow specification.** Could eliminate drift but introduces a generator and generated-artifact authority before the semantic boundary is stable. Rejected for this change; reconsider only if measured drift justifies it.
- **Rename commands without changing behavior.** Lowest implementation risk but preserves token-heavy input derivation and does not satisfy the three-value admission rule. Rejected as insufficient.

## Consequences

**What it costs.**

- The catalogue is organised by object, so a genuinely cross-object action needs an explicit top-level home rather than joining a convenient family. `status`-scoped reads, `lint`, `doctor` and `schema` carry that exception.
- Automated bookkeeping moves failure modes rather than deleting them. Derivation resolves explicit input first, then trusted invocation association, then authoritative records; ambiguity refuses, and the engine never silently picks the most recent workflow. Derived success applies only when the caller already holds the target state, so foreign holders, stale revisions and unauthorized effects still refuse.
- A status projection can become a second authority if written to. It reads the same execution transaction and carries no independent writable truth; document state remains in Git and collaboration state in its own authority.
- Grouping can hide a dangerous capability. Permission and destructive-effect constraints appear before the action they govern, and host-side maintenance filtering is optional presentation, not semantic removal.
- Acceptance can weaken into a green lint. Each acceptance result names the criterion and evidence it proves; tests, behavioral review, delivery proof and authorization remain separate obligations.
- A smaller catalogue can merely move work into prompts. Refusals, retries and repeated reads are measured alongside tokens; a smaller surface that causes more guessed sequences fails the intent.
- A cross-host cutover can leave stale discovery. CLI, MCP, skills and host adapters migrate together, and installed-package checks verify the shipped surface rather than source imports alone.
- Restoring a capability can explode MCP context. One family tool with action-specific admission is preserved; no per-verb tool and no duplicated payload schema in `tools/list`.
- Identity composition can create a privilege bypass. Seat classification, host-proven identity and dsh native routes remain independent checks; a combined entry cannot widen any of them.
- A combined entry can hide incompatible preconditions. `plan run` and `review run` publish explicit input, required prior state, writes, result and replay contracts; they are not generic dispatchers.
- Collaboration commands can drift during cleanup. Their payload schemas, atomicity, state distinctions and existing tests remain the migration gate.

**What is deferred, and why it is visible rather than silent.**

- The 6.0 command fold resolved the deferred convergence recorded at decision time: `status.validate` publishes no CAS tokens; `status.findings-cleanup` is `plan.findings-cleanup`, `status.tech-debt` is `issue.tech-debt`, `planboard.check` is `iteration.planboard`, `dispatch.validate` is `roles.dispatch`, `qc.validate-report` is `review.validate-qc-report`, `plugin.validate` is `host.plugin`, `run.origin` is `session.origin`, `report` is `harness.report`, `workflow.delivery-anchors` and `workflow.compass-ref` are `workflow.config`, `workflow-note.append` is `workflow.note`, and `compound.validate` / `design-md.validate` / `skill.lint` are `lint --type compound|design-md|skill`.
- Collaboration convergence removed the project tier: `mstar-project-governance`, `mstar-issue-mirror` and `mstar-remote-collaboration` are one `mstar-collaboration` skill, and collaboration commands address the repository directly (`issue tech-debt` owns the rollup).
- `review seats` remains until the risk-selected review policy record replaces it.
- `issue export` keeps its current alias behavior under the repository-scoped collaboration contracts.

**Efficiency is unmeasured.**

Static definition, option and tool counts are leading indicators, not proof of model cost. No attributable before/after cohort covers this surface: the recorded comparisons in the model-calibrated maintenance record carry unknown child and retry cost, and that record states its cost-per-completed-task criterion is unmet. This ADR therefore claims no token saving. The evidence that would settle it is the measurement bundle defined there: successful-task tokens, cached input, refusals, retries, repeated reads, cross-action field-rejection rate, success rate and latency, taken for the same model identity on both surfaces.

## Addendum (2026-12-31)

The durable principles of this record survive — three-value admission (§1), `<object>.<action>` naming (§3), explicit per-command CLI-only transport declarations rather than blanket family hiding (§8's principle), and one folded MCP tool per published family with per-action input admission. Their concrete v6 surface examples in §§2–8 and "What shipped" are superseded or historical; the current normative state is specified in [object-first-command-surface.md](../../../specs/architecture/object-first-command-surface.md):

- **§2 execution authority:** `{HARNESS_DIR}/store.db` and its workflows/plan rows/sessions/leases are retired with no compatibility reader, replaced by file-native run ledgers under `{RUNS_DIR}` (`2026-12-29-retire-execution-store-for-file-native-runs.md`). The collaboration lane survives as the SQLite authority for issues, milestones and bindings, and the `store` family's current CLI-only membership is declared one by one in `packages/commands/src/cli-only.ts` (no longer a fixed 24-action set; `view.decide` and `skill-draft.*` are also CLI-only).
- **§4 and §8 workflow/plan vocabulary:** `plan run/status/progress/done/prepare`, `workflow status/resume/close`, `iteration planboard`, `session origin` and `review validate-qc-report` named above are retired; their surviving capabilities are top-level `mstar run`, `mstar planboard`, `mstar verify --run`, `milestone` and `mstar planboard` (`2026-12-29-retire-execution-store-for-file-native-runs.md`).
- **§5 seat rule:** the single-seat module `packages/commands/src/coordinator-seat.ts` remains, but its coordinator-only family and action sets are currently empty (see the live spec's "Seats and identity" section); dsh native routes named in §5/Consequences no longer exist (`2026-12-27-lightweight-remote-collaboration.md` and current dsh zero-native-tools surface).
- **§6 remote outbox states and §7 store-backed acceptance:** `enqueued`/`unconfirmed`/`confirmed`/`conflict`/`abandoned` remote outbox states were removed by `2026-12-27-lightweight-remote-collaboration.md`; store-backed `plan run`/`plan done` acceptance rows and `review seats` were retired by the file-native run and Strict Review-Once decisions (`2026-12-28-contract-verify-review-once.md`).
- **Counts and UI:** the `116` definitions / `24` store actions counts, `dashboard` surfaces and `mstar_plan_bind` / `mstar_execution_clear` references in "What shipped" and Consequences are historical. Default installs now expose 0 MCP tools (`--with-mcp` opt-in), and the `runtime` MCP profile publishes six family tools (`status`, `run`, `planboard`, `verify`, `view`, `schema`). Current sibling relationships and the latest supersession links are stated in the records linked from the live spec rather than by the "No other ADR is superseded" table above.

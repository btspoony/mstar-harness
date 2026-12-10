# ADR: Object-first agent command surface with three-value admission

Status: proposed — the object taxonomy, three-value admission and automation boundary were merged as design in #1113; implementation has not started, and host migration plus measured token/efficiency evidence remain pending.
Date: 2026-12-10
Scope: engine execution domain, command catalogue, CLI/MCP discovery, runtime skills and host adapters

## Problem

Morning Star currently exposes 132 commands and 913 options through `getCommandDefinitions()`. Many options are transport facts — session identity, operation ids, revisions, root selection and harness paths — repeated across commands. The model must discover grammar, reconstruct runtime state and perform bookkeeping that the engine could derive. A failed guess adds help reads and retries rather than useful work.

The cost is not only command count. The current surface mixes four different things:

1. **Execution bookkeeping**: workflow registration, plan binding, progress, phase transitions, terminal discard.
2. **Persistent collaboration functions**: issues, relations, milestones, projects, migration, backup and provider reconciliation.
3. **Deterministic acceptance**: lint, worktree checks, review-report validation and merge-thread checks.
4. **CLI-unique tools**: scaffolding and structured external effects such as submitting a PR review.

Treating all four as one flat action list creates two opposite failures. Execution ceremony consumes context on ordinary tasks, while hiding collaboration functions removes capabilities the model cannot reconstruct from a generic shell. The earlier audit initially made that second mistake by proposing to internalize `issue link/export/batch` and milestone writes; this proposal explicitly rejects it.

Lint alone also cannot authorize execution. It establishes document conformance, not caller identity, frozen input, concurrent ownership, idempotency or delivery proof. Conversely, a registered workflow is not evidence that its plan is correct or complete.

This record owns the model-visible command taxonomy, the boundary between execution automation and collaboration functions, and the evidence required before a command is admitted. It complements the proposed [zero-ceremony intent kernel](2026-12-06-zero-ceremony-intent-kernel.md), which owns broader domain extraction, loading and resource policy. The implemented [CLI/MCP parity](../../implemented/architecture/2026-09-26-command-and-mcp-parity.md), [agent navigation](../../implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md), [bounded review seats](../../implemented/process/2026-09-17-bounded-review-seats.md), [DSH identity](../../implemented/architecture/2026-10-19-dsh-native-identity-channels.md) and [capability-first host adapter](../../implemented/architecture/2026-12-06-capability-first-host-adapter.md) records remain current. This proposal does not supersede them. Measurement and adoption follow the [model-calibrated maintenance proposal](../testing/2026-12-10-model-calibrated-harness-maintenance.md).

No existing proposed ADR is wholly superseded by this record. Their ownership is:

| Record | Retained ownership | Relationship to this ADR |
|---|---|---|
| `2026-12-06-zero-ceremony-intent-kernel.md` | Domain extraction, skill loading, risk-tiered review, resource signals and overall token target | Its §5 family-fold/tool-admission direction is covered here by the concrete one-family/one-tool, action-schema, 34-tool baseline and transport-exclusion rules. Those concrete rules are owned by this ADR. Its §4 risk-selected review policy remains the prerequisite for retiring `review.seats`. |
| [2026-12-09-direct-role-capability-packs.md](../../implemented/architecture/2026-12-09-direct-role-capability-packs.md) (implemented) | Direct-role identity, capability closure and startup loading | Complementary. This ADR governs command/transport surfaces, not which role skills load. |
| `2026-12-10-model-calibrated-harness-maintenance.md` | Experiment cohort, model identity, adoption and rollback evidence | This ADR points to it for efficacy proof; it does not claim token savings from static counts. |

Implementation planning and local issue tracking belong in `{HARNESS_DIR}/planboard.md`, not in this record. If implementation discovers a contradiction, update this ADR first; the latest accepted ADR governs the target.

## Proposal

### 1. Admit a model-visible command by the value it makes verifiable

Every model-visible command must serve at least one of these values:

| Value | Required answer | Typical evidence |
|---|---|---|
| **Input** | What exact structure, target, scope or constraint must the model supply? | A schema, scaffold, brief or diff input with deterministic validation |
| **Process** | What durable fact lets a stateless model know where work stands and what happens next? | A checkpoint, status projection, receipt or resumable operation |
| **Acceptance** | What machine-checkable result distinguishes complete, incomplete and failed work? | Exit code, violations, verdict or verified terminal receipt |

A command serving none of the three is removed from the default model surface. It is not automatically deleted from the codebase: an internal caller, host protocol or maintenance consumer may still require it.

A fourth class, **CLI-unique capability**, is admitted when a generic shell or file operation cannot preserve the required contract: a fixed external payload, an environment scaffold, a destructive-effect guard or a durable host protocol. It must still declare its input, result and recovery. Examples are `harness init`, `report`, `review submit` and guarded `worktree cleanup`.

This is a test of the user-facing capability, not of whether its current implementation is a separate process. Several capabilities may share one entry point. One capability may require several internal operations.

The same rule applies to input fields. An action publishes only the fields it actually consumes. Shared transport fields remain where authorization or idempotency requires them, such as `actor`, `operation-id` and `--expect`; unrelated filters or payload branches are removed rather than silently stripped. Each action's schema and help are generated from that action's contract.

### 2. Separate execution state from collaboration data

The boundary is authority, not the word `store` in a command name.

**Execution authority** is the disposable working set in `{HARNESS_DIR}/store.db`: workflows, plan rows, sessions, leases, frozen inputs and operation receipts. The engine derives and mutates these facts. Models should not copy CAS tokens, operation ids or session refs between commands merely to satisfy transport bookkeeping.

**Collaboration authority** is persistent business data in the collaboration lane or bound provider: issues, occurrences, relations, transitions, project identity, milestones, bindings, observations and outbox intents. Its commands remain model-visible because they express user decisions and data transformations that cannot be inferred from execution state.

Two additional state classes are not execution or collaboration authority. The `planboard.md` lane is a short-lived pointer queue; it has no lifecycle authority and is checked by `planboard check`. Host-local bindings, such as dsh `executionBinding` or omp model-handoff state, belong to their host adapter. They are neither copied into the execution store nor exposed as a second generic command family.

| Surface | Decision |
|---|---|
| Workflow/plan/session registration, binding, progress and phase writes | Automate behind execution intents; remove raw bookkeeping from the default model surface |
| Lint, schema validation, worktree checks, report validation | Keep deterministic acceptance and expose violations, not inferred success |
| Issue, milestone, project and issue-sync verbs | Keep model-visible; preserve each verb's distinct semantics |
| Store migration, backup, activation, retirement and remote outbox operations | Keep model-visible as data-lifecycle capabilities; improve grouping, schema help and state explanations |
| Retired commands with no live contract | Delete definitions, help, schema branches, skill references and stale recovery text |

`store backup` must state that it backs up collaboration data, not execution state. `store init` and `store upgrade` must not imply that execution history is imported or upgraded.

### 3. Name commands by object first and action second

The object prefix answers “what am I operating on?”; the action answers “what am I doing?”. This preserves the discoverability of the existing `plan`, `workflow`, `issue` and `store` families while reducing actions within each family.

Only genuinely cross-object capabilities are top-level: `status`, `lint`, `doctor` and `schema`. A flat `run`, `done` or `verify` is not the default taxonomy because it hides whether the target is a plan, task, workflow or review.

The proposed default entries are:

| Object | Entries | Value |
|---|---|---|
| Global | `status` | Process: cross-object summary and next step |
| Plan | `plan run`, `plan status`, `plan prepare`, `plan progress`, `plan done` | Input, process and acceptance |
| Task | `sdd task-brief`, `sdd workspace`, kept in the `sdd` family | Input and process; no task registry, no `task` object and no `mstar_task` tool |
| Workflow | `workflow resume`, `workflow close`, `workflow status`, `workflow evidence`, `workflow config`, `workflow note`, `workflow cleanup` | Process, correction and acceptance |
| Session | `session run` | Process: runs a command under the workflow's live coordinator binding and hands the verified identity to the child |
| Iteration | `iteration run`, `iteration status`, `iteration next`, `iteration push-check` | Input, process and acceptance |
| Review | `review run`, `review prepare`, `review size`, `review seat-prompt`, `review budget`, `review tally`, `review report-path` | Input and process support for the one-shot review flow |
| Review | `review submit`, `review merge-check`, `review verify` | Acceptance and CLI-unique external effect |
| Issue | Existing add/list/show/occurrence/triage/move/link/batch/close/waive/duplicate/supersede/reopen | Persistent collaboration functions; `export` and `status tech-debt` converge into `list` |
| Milestone | Existing add/update/assign/list/status | Persistent collaboration functions |
| Project | Existing register/update/bind/show | Persistent identity and provider scope |
| Issue sync | Existing pending/apply/ingest | Provider-tool planning, result recording and reconciliation |
| Store | Existing init/upgrade/migrate/backup/activate/retire and collaboration/remote operations | Data lifecycle, recovery and external-effect safety |
| Worktree | `worktree verify`, `worktree qc-alignment`, `worktree cleanup`, `worktree register` | Acceptance, dispatch-time seat alignment, guarded cleanup and ownership evidence |
| Harness | `harness init`, `harness paths` | Input scaffold and path contract |
| Host | `host detect`, `host skill-root` | Host input and resource resolution |
| Roles | `roles direct` | Input: resolves a direct request to its role, preset and capability closure |
| Planboard | `planboard check` | Process validation of the pointer lane |
| SDD | `sdd workspace`, `sdd task-brief`, `sdd review-package`, `sdd check-context`, `sdd exec` | Input, acceptance and the implementer's process channel |
| Dispatch | `dispatch validate` | Input and branch-protection acceptance |
| Persistence | `persist write/get/list/delete` | Validated artifact input and process storage |
| Audit | `audit report`, `audit scan` | Acceptance and report production |
| Global | `lint`, `doctor`, `schema`, `dashboard`, `report` | Acceptance, diagnosis, discovery and CLI-unique report production |

`review submit <pr>` posts a structured review; it does not publish a product. `review merge-check <pr>` checks review threads and waivers; it neither merges nor grants merge authorization.

### 4. Compose execution bookkeeping without inventing a resident runtime

Every CLI and MCP command is a **one-shot invocation**. No long-lived `plan run` or `review run` process waits for the model to return. A capability may be composed inside one engine operation, reused by a host adapter, or exposed as a separate model-visible command. It must not disappear merely because a future orchestration entry could call it internally.

This distinction is mandatory for classification:

- **Input capability**: returns a structure the model needs before or during work, such as a task brief, diff package, seat prompt, path or schema.
- **Process capability**: returns durable state or a progress fact the model must consult between invocations, such as status, budget, remaining work or recovery state.
- **Acceptance capability**: validates an artifact or outcome and returns a deterministic verdict.
- **Internal transport**: launches a child process or binds a host protocol and is not useful as a standalone model action.
- **Execution bookkeeping**: a low-level write that an execution intent can compose, while keeping an explicit diagnostic or recovery route.

`review size`, `review seat-prompt` and `review budget` are model-visible capabilities. `review run` is a one-shot entry, not their runtime owner.

A capability may be composed only when the same invocation consumes its result. If the model must query, supply or correct a fact between invocations, that capability keeps a model-visible entry. In particular, `plan prepare` and `plan progress` remain explicit operations; `plan run` may call them internally but does not replace them. `workflow evidence` remains a separate post-terminal repair operation. `dispatch validate`, `worktree qc-alignment` and `iteration push-check` are invoked at their actual decision points, not absorbed into an unrelated run command.

The following mappings are behavioral changes, not renames:

| Current capability | Target behavior |
|---|---|
| `workflow register` / `iteration register` | `plan run` / `iteration run` reads a linted plan or compass, derives identity and branch anchors, creates the execution transaction and returns status. Low-level registration remains callable internally. |
| `plan prepare` | `plan prepare` remains the explicit input-preparation and correction operation. `plan run` may call it, but cannot derive non-declared acceptance or cleanup policy. |
| `plan bind` / `session recover` | `workflow resume --recover` is the explicit one-shot recovery entry and accepts reason, operation id and optional attestation. The host supplies identity only where its transport can prove it. |
| `plan progress` | `plan progress` remains the explicit checkpoint operation. `plan run` may record an event through the same operation; there is one writer contract and one replay identity. |
| `workflow phase` / `workflow lifecycle` | `status` and `next` derive the current stage; valid transitions may be composed by an execution intent, while stop/abandon remains an explicit intent. |
| `workflow delivery-worktree` / `workflow checkout` | Worktree creation and release register ownership automatically so cleanup retains its evidence; explicit query and correction routes remain available through `worktree register`, which stays coordinator-only although it leaves the `workflow` family. |
| `plan complete` / `status workflow-close` | `plan done` and `workflow close` re-prove scope, acceptance and delivery evidence before recording their distinct terminal states. |
| `workflow evidence` | Remains a separate post-terminal repair operation for a missing delivery block; it is not absorbed into `plan done` or `workflow close`. |
| `workflow discard` | Remains an explicit coordinator operation after a valid terminal close and required promotion. It requires a reason, may derive the current revision inside the transaction, and deletes only execution rows. |

Automation must preserve:

- one transaction for registration, frozen inputs and the replay receipt;
- caller/owner checks and refusal of live foreign-holder takeover;
- CAS or equivalent conflict detection inside the authoritative transaction;
- re-validation of completion and delivery evidence;
- separation of plan `Done`, workflow closure and actual merge;
- explicit authorization for merge, publish, deletion and other destructive effects.

The model-facing result should omit transport tokens and expose stable ids, current state, evidence handles, violations and executable top-level `next[]`. The navigation invariants in `docs/specs/architecture/agent-navigation.md` remain normative: one CLI/MCP envelope, state-derived grammar-valid `next[]` on `ok` and `refused`, no empty navigation array, and preserved failure facts. Holder replay keeps its existing contract: a coordinator bind the calling identity already holds returns `ok` with `replayed: true` on either transport, which proves current ownership and not that this invocation acquired it, and it never bypasses ownership, suspension, CAS or authorization checks; other writes keep their existing idempotency and refusal contracts. New entries join the fixed navigation cohort and register any session selector in `SESSION_SELECTOR_VERBS`.

#### Ownership, seats and identity

The command layer remains the single seat-classification owner. A new entry declares whether it establishes a coordinator seat, acts through an existing binding, or is read-only. The current whole-`workflow` family guard becomes an explicit action list so `workflow status` is readable by a leaf while lifecycle and delivery writes remain coordinator-only. `plan done` is coordinator-only; leaf agents never write `Done`.

The default entries classify as follows. An entry not listed keeps its current reachability; the only seat change is that the whole-`workflow` family guard becomes this explicit list.

| Seat class | Entries |
|---|---|
| Establishes, recovers or writes a seat, lifecycle, delivery, ledger or lease state: coordinator-only | `plan run`, `plan done`, `iteration run`, `session run`, `workflow resume`, `workflow close`, `workflow evidence`, `workflow config`, `workflow note`, `workflow cleanup`, `worktree register` |
| Acts through an existing binding: leaf-reachable | `plan prepare`, `plan progress` |
| Read-only: leaf-reachable | `status`, `plan status`, `workflow status`, `iteration status`, `iteration next`, `worktree verify`, `worktree qc-alignment`, `review size`, `review seat-prompt`, `review budget`, `review tally`, `review report-path`, `review verify`, `harness paths`, `host detect`, `host skill-root`, `planboard check`, `schema` |

Identity is transport-specific:

| Transport | Identity rule |
|---|---|
| CLI | Uses the operator's configured identity channel; no invented session argument |
| omp | Uses the managed host identity injection |
| dsh | Uses `exec.agent.id` through native tools; the generic MCP bridge cannot forward identity |
| Generic stdio MCP | Publishes a caller selector only under `--trust-caller-session-id`; otherwise identity-dependent actions refuse and name the CLI or native route |
| Unpinned MCP root | Requires an explicit root selector; launch cwd never supplies an implicit workspace |

`mstar_plan_bind`, `mstar_execution_clear` and `mstar_audit_validate` remain the dsh routes that own plugin-local state. Their implementation must follow the renamed command ids, and plugin/CLI version skew must produce a named compatibility refusal with a supported upgrade or CLI recovery. A missing definition must not throw during native-tool registration.

Live foreign-holder takeover remains forbidden. Recovery requires operator authorization, a reason and the existing audited recovery/attestation route; automation cannot turn a holder conflict into success.

#### Combined entry contracts

`plan run <plan>` accepts a linted plan path or id. Before first execution it composes registration, preparation and initial checkpoint; on an existing plan it returns current state or records a supplied checkpoint without re-registering. It writes execution rows only, returns the plan/workflow ids, current stage, evidence handles and `next[]`, and replays only under the same operation identity. It never captures or closes issues, writes `Done`, merges or cleans up.

`review run <target>` accepts a review target and optional explicit tier. It prepares or consumes an already prepared diff, returns the review run directory and required next capability, and does not own a resident process. The model invokes `review size`, `review seat-prompt`, `review budget`, `review tally`, `review verify` and `review submit` at their respective decision points. Any automatic composition must consume the result in the same invocation.

`plan done` accepts the plan and completion evidence. It requires coordinator authority, re-proves the reviewed head and required acceptance records, records plan completion and reports whether delivery is complete. It does not infer or perform a merge.

`workflow close` accepts the workflow and delivery evidence. It requires coordinator authority, verifies every required plan row and delivery proof, records the terminal close and reports the actual delivery state.

### 5. Preserve collaboration semantics and make their contracts easier to use

No collaboration verb is replaced by a generic review or status operation.

- `issue link` keeps its two-form contract: an issue relation or a plan/iteration provenance target.
- `issue batch` keeps its 1–100 operation atomic boundary, positional references and batch-level replay.
- `issue export` converges into `issue list`; the current export route is a list alias with an optional single-id read, not a distinct export format.
- `status tech-debt` converges into `issue list`, which then also returns the open-issue rollup (`total_open`, `by_severity`, `by_project`) that command prints today; the rollup is an output of the list entry, not a separate status command.
- `milestone delivered` remains an explicit state change requiring zero open issues. The current engine also permits an empty milestone to be delivered; this proposal preserves that behavior. Adding a non-empty requirement would be a separate domain change with its own recovery and tests.
- `milestone assign` remains the only issue-to-milestone association mutation.
- `remote outbox` operations retain `enqueued`, `unconfirmed`, `confirmed`, `conflict` and `abandoned`; only `confirmed` proves an external effect.

Improvement comes from one authoritative schema, a concise object-level help page, and result text that explains what the receipt proves. The model should not have to read several skills to construct one valid payload.

### 6. Make acceptance explicit and proportional

Acceptance has two distinct levels:

1. **Implementation complete**: declared acceptance criteria pass in the reviewed scope, with no unmet required check.
2. **Delivery complete**: the implementation is merged or otherwise landed according to its declared route, and required evidence is recorded.

A green lint is evidence for the rule it implements. It is not a substitute for tests, behavioral review, delivery proof or owner authorization. `plan done` must report which level it establishes.

Fixed review-seat arithmetic is not an acceptance criterion. Independent review is selected for named risks such as concurrency, authorization, data migration, public contracts and expensive handoffs. Protected controls and the existing PM acceptance authority remain until their owning records are changed. The zero-ceremony proposal owns the replacement policy, now delivered as completion-scoped selection; `review seats` remains the live command until this record's surface is implemented, so this record does not delete it unilaterally.

### 7. Migrate discovery and skills with the commands

Command definitions remain the grammar authority. CLI help, MCP tool discovery, `schema`, runtime skills and host adapters consume the same catalogue. The migration must not create a second command registry or parallel aliases.

CLI and MCP share command semantics, input schemas, execution operations and refusals. Their discovery shapes differ: the CLI exposes command paths, while MCP publishes folded family tools over the same definitions. An existing transport-specific exclusion, such as a store-level command that cannot safely expose its whole payload on a shared MCP connection, remains an explicit adapter rule with a documented reason; it is not a second implementation or a hidden semantic fork. Any new exclusion requires the same justification and a reachable CLI route.

**MCP tool count must remain bounded by object families, not command actions.** One object family publishes one tool, such as `mstar_review` or `mstar_issue`; `size`, `seat-prompt`, `budget`, `submit` and `merge-check` are values of that tool's `action` parameter. The proposal must not turn every restored CLI capability into a separate MCP tool. The current catalogue has 132 definitions in 35 families; the current MCP adapter publishes 34 tools because the `store.` prefix is excluded. The target is at most 34 published tools, with any increase requiring a new object boundary and measured discovery-cost justification. `task` remains under the existing `sdd` family unless a later decision establishes a real task object with identity and state.

Each family schema publishes `action` and a bounded field union. Admission selects the action's own schema before execution and rejects fields belonging to another action; silently stripping them is forbidden. This preserves the existing `acceptedFields`/`undeclaredFields` behavior. Large action-specific payloads remain behind the existing schema/payload-discovery route rather than being duplicated into every family tool description. `tools/list` carries concise purpose, supported actions and the retrieval handle, not the full workflow manual.

The `store.` transport exclusion must be replaced by explicit per-command declarations with an owning-spec reason. Whole-store backup/export commands that expose bearer session rows may remain CLI-only. Remote outbox and other collaboration operations must publish a stable refusal action on MCP when the current transport cannot safely carry them; silence is forbidden. That refusal action is published on the `store` family tool, `mstar_store`: `store` is already one of the 35 catalogue families, so publishing it adds no object family and the published count stays at or below 34. A rename that changes the prefix must not silently change transport eligibility. Remote-mode write availability must be checked independently of local-mode `issue batch` refusal.

Default discovery shows the object-level entries and their required input. Rare maintenance capabilities may be grouped or loaded on demand only where the host supports filtering without hiding a permission or destructive-effect constraint. The existing MCP family fold remains the transport mechanism.

Every removed public command must disappear from CLI help, MCP discovery, schemas, skill instructions and stale refusal text in the same cutover. Internal implementation may remain, but no legacy alias preserves the old model contract.

## Alternatives considered

- **Keep all 132 commands and improve help prose.** Preserves every current route but leaves discovery and repeated derivation costs in model context. Rejected as the lead; better help remains part of the migration.
- **Flatten commands into generic `run`, `status`, `verify` and `done`.** Reduces visible verbs but hides the operated object and makes process state harder to locate. Rejected in favor of object-first grouping.
- **Delete every command that is not lint or a test.** Correctly identifies deterministic acceptance as valuable but discards input scaffolds, durable process state, external protocols and collaboration functions. Rejected.
- **Internalize issue, milestone and store collaboration commands as maintenance-only.** Appears to reduce surface cost but removes persistent business operations the model needs. Rejected; the audit's earlier classification is withdrawn.
- **Automate the entire execution state machine, including merge and cleanup authorization.** Removes ceremony but conflates reversible bookkeeping with consequential effects. Rejected; authorization and destructive-effect boundaries stay explicit.
- **Compile skills, CLI and MCP from one workflow specification.** Could eliminate drift but introduces a generator and generated-artifact authority before the semantic boundary is stable. Rejected for this change; reconsider only if measured drift justifies it.
- **Rename commands without changing behavior.** Lowest implementation risk but preserves token-heavy input derivation and does not satisfy the three-value admission rule. Rejected as insufficient.

## Acceptance criteria

- Every default model-visible entry declares its object, served value or unique-tool justification, input contract, result meaning and recovery.
- No input, process-query or acceptance capability is removed on the assumption that a one-shot orchestration command will call it later. Internal composition may reduce duplicate writes but may not erase a capability the model needs between invocations.
- The complete current command inventory has a recorded disposition: retained, grouped, automated, made internal, or deleted. No command is silently omitted.
- `issue link/batch`, all milestone verbs, project and issue-sync verbs, and collaboration migration/backup/remote operations remain discoverable. Existing domain behavior is preserved, including empty-milestone delivery and the current `issue export` alias until its callers migrate to `issue list`.
- A linted plan can reach execution through `plan run` without resupplying derivable identity, branch, root, session or operation fields.
- Missing non-derivable input is reported once with its exact source field; malformed input causes no execution-state write.
- A new session can reconstruct current stage, completed evidence, blockers and next action from `status` without copying tokens or replaying completed work.
- Registration, progress, completion and close retain atomicity, replay and owner-conflict protections.
- `plan done` distinguishes implementation completion from delivery completion and refuses when required evidence is absent.
- Crash tests interrupt `plan run` before and after registration, after worktree creation, and around checkpoints. Retry creates no second workflow, leaves no unregistered worktree and resumes only incomplete work.
- Concurrent coordinator tests cover two identities calling `plan run`, `plan done` and `workflow close`, plus a leaf calling a coordinator-only action. Every conflict returns a named refusal with zero unauthorized writes; a live but wedged holder uses the attested recovery route.
- Head-race tests advance the PR or delivery head after evidence reads and before `review submit`, `review merge-check` or `plan done` returns. Stale-head effects are refused or explicitly re-resolved.
- Duplicate-effect tests cover `review submit` 422 fallback, unknown network outcome and operation-id replay, plus `outbox-dispatch` replay. No second comment, send or permit is created.
- Retired commands are absent from CLI, MCP action enums, `schema`, help, skills and `next[]` recovery text, including old `mstar_review {action:"seats"}` spellings if that action is later retired. Discovery walkthroughs remain within three calls and every emitted recovery executes verbatim to `ok`.
- `review submit` preserves head alignment and duplicate/unknown-outcome handling; `review merge-check` performs no merge and grants no authorization.
- CLI and MCP invoke the same command definition, schema admission, engine operation and refusal mapping. Discovery tests cover both the CLI paths and MCP folded family members; every transport-specific exclusion has a documented safety or protocol reason and a reachable supported route.
- MCP publishes one tool per object family with an `action` discriminator, not one tool per command. The baseline is 34 published tools from 35 catalogue families; the implementation demonstrates a bounded family count and per-action field admission, with action-specific fields rejected rather than silently stripped.
- Restoring a model-visible capability such as `review budget` does not add an MCP tool. It adds an action to the existing folded family tool, and `tools/list` remains concise.
- Before/after evidence follows the [model-calibrated maintenance proposal](../testing/2026-12-10-model-calibrated-harness-maintenance.md): successful-task tokens, cached input, refusals, retries, repeated reads, cross-action field-rejection rate, success rate and latency. Static command or byte counts are leading indicators, not proof of efficiency.
- Hosts that cannot filter discovery retain a bounded folded surface with the same semantics and no second catalogue.

## Risks

- **Derivation may select the wrong target.** Resolve explicit input first, then trusted invocation association, then authoritative records. Ambiguity refuses; the engine never silently picks the most recent workflow.
- **Automation may hide a real conflict.** Derived success applies only when the caller already holds the target state. Foreign holders, stale revisions and unauthorized effects still refuse.
- **A status projection may become a second authority.** It reads the same execution transaction and carries no independent writable truth. Document state remains in Git; collaboration state remains in its own authority.
- **Grouping may hide a dangerous capability.** Permission and destructive-effect constraints appear before the action they govern. Maintenance filtering is optional host behavior, not a semantic removal.
- **Acceptance may be weakened into a green lint.** Each acceptance result names the criterion and evidence it proves. Tests, behavioral review, delivery proof and authorization remain separate obligations.
- **Collaboration commands may drift during cleanup.** Their payload schemas, atomicity, state distinctions and existing tests remain the migration gate; this proposal does not redefine their domain behavior.
- **Fewer commands may merely move work into prompts.** Measure refusals, retries and repeated reads alongside tokens. A smaller catalogue that causes more guessed sequences fails acceptance.
- **A cross-host cutover may leave stale discovery.** CLI, MCP, skills and host adapters migrate together, and installed-package checks verify the shipped surface rather than source imports alone.
- **Restored capabilities may explode MCP context.** Preserve one family tool with action-specific admission; never publish one MCP tool per CLI verb or duplicate every payload schema in `tools/list`.
- **Identity composition may create a privilege bypass.** Seat classification, host-proven identity and dsh native routes remain independent checks; a combined execution entry cannot widen any of them.
- **A combined entry may hide incompatible preconditions.** `plan run` and `review run` publish explicit input, required prior state, writes, result and replay contracts; they are not generic dispatchers.

## Appendix: baseline command disposition

This inventory is a proposal input, not a second registry. The implementing change must reconcile it against the command catalogue at implementation time. Counts describe the 2026-12-10 baseline of 132 definitions.

| Disposition | Count | Model-visible result |
|---|---:|---|
| Converge | 67 | Retained through the named target entry |
| Delete | 5 | Removed |
| Automate execution | 2 | Composed by `plan run` / `iteration run` in the same invocation; no resident runtime is assumed |
| Keep function | 53 | Object/verb retained |
| Unique tool | 5 | Retained through the named target entry |

### Converge

`status.validate`, `status.workflow-close`, `status.findings-cleanup`, `status.tech-debt`, `persist.write`, `persist.get`, `persist.list`, `persist.delete`, `iteration.gate`, `iteration.push-cadence`, `plan.bind`, `plan.show`, `plan.prepare`, `plan.progress`, `plan.issue-add`, `plan.issue-close`, `plan.complete`, `session.recover`, `workflow.evidence`, `workflow.delivery-anchors`, `workflow.compass-ref`, `workflow.adopt-terminal`, `workflow.reopen`, `workflow.discard`, `workflow.phase`, `workflow.lifecycle`, `workflow.delivery-worktree`, `workflow.checkout`, `issue.export`, `workflow-note.append`, `workflow-note.coverage`, `sdd.workspace`, `sdd.task-brief`, `sdd.review-package`, `sdd.check-context`, `audit.scaffold`, `audit.secret-scan`, `audit.supply-chain`, `dispatch.validate`, `worktree.check`, `worktree.qc-alignment`, `review.seats`, `lint`, `design-md.validate`, `compound.validate`, `skill.lint`, `roles.validate`, `roles.direct`, `qc.validate-report`, `pr-review.tally`, `pr-review.report-path`, `pr-review.validate-report`, `pr-review.worktree-cleanup`, `pr-review.size`, `pr-review.seat-prompt`, `pr-review.budget`, `pr-review.worktree-setup`, `doctor`, `plugin.validate`, `path.resolve`, `path.check`, `host.detect`, `host.skill-root`, `dashboard`, `schema`, `session.run`, `sdd.exec`.

### Delete

`status.archive-residuals`, `status.backlog-register`, `status.backlog-close`, `migrate`, `workflow.execution-policy`.

### Automate execution

`workflow.register`, `iteration.register`.

### Keep function

`issue.add`, `issue.list`, `issue.show`, `issue.occurrence`, `issue.triage`, `issue.close`, `issue.reopen`, `issue.move`, `issue.waive`, `issue.duplicate`, `issue.supersede`, `issue.link`, `issue.batch`, `milestone.add`, `milestone.update`, `milestone.assign`, `milestone.list`, `milestone.status`, `planboard.check`, `project.bind`, `project.register`, `project.update`, `project.show`, `issue-sync.pending`, `issue-sync.apply`, `issue-sync.ingest`, `store.init`, `store.upgrade`, `store.migrate`, `store.backup`, `store.activate`, `store.retire`, `store.composite-abandon`, `store.collaboration.plan`, `store.collaboration.apply`, `store.collaboration.activate`, `store.collaboration.restore`, `store.collaboration.adopt`, `store.collaboration.migrate-export`, `store.collaboration.remote.status`, `store.collaboration.remote.bind`, `store.collaboration.remote.observe`, `store.collaboration.remote.adopt-issue`, `store.collaboration.remote.migrate-admit`, `store.collaboration.remote.migrate-dispatch`, `store.collaboration.remote.migrate-receipt`, `store.collaboration.remote.outbox-pending`, `store.collaboration.remote.outbox-show`, `store.collaboration.remote.outbox-dispatch`, `store.collaboration.remote.outbox-receipt`, `store.collaboration.remote.outbox-reconcile`, `store.collaboration.remote.outbox-resolve`, `store.collaboration.remote.outbox-abandon`.

### Unique tool

`pr-review.post`, `pr.merge-gate`, `worktree.cleanup`, `harness.scaffold`, `report`.

### Corrections after architecture review

- `plan.issue-add` and `plan.issue-close` converge into `issue add` and `issue close`. The plan scope stays an explicit input of those two entries: the capture records the plan-scoped provenance the plan-scoped writer records today, and the closure keeps its evidence and revision checks. Nothing is captured or closed by an execution intent.
- `issue export` converges into `issue list` because it is currently an alias, not a separate export format.
- `milestone delivered` preserves the implemented zero-open-issue rule, including empty-milestone delivery.
- `review.seats` remains until the zero-ceremony proposal implements its risk-selected review policy.
- `path.resolve`, `host.detect`, `host.skill-root`, `session.recover`, review worktree setup/cleanup and all review input/process capabilities remain model-visible.
- `session.run` and `sdd.exec` remain model-visible: nothing composes them today, `session run` is the CLI route that refusal texts name for running a coordinator-only command under the workflow's live binding, and `sdd exec` is the SDD implementer's process channel, which the CLI/MCP parity record lists in MCP coverage.
- `roles.direct` keeps its current entry `roles direct`; this proposal only makes its object row explicit.

### Execution intent mappings

| Current commands | Proposed intent | Required preserved proof |
|---|---|---|
| `workflow register`, `iteration register` | `plan run`, `iteration run` | Atomic identity/input/receipt creation and idempotent replay; low-level registration remains available internally |
| `plan prepare`, `plan progress`, `plan bind`, `session recover` | Explicit `plan prepare`/`plan progress`; `workflow resume --recover` for recovery | One writer contract; non-derivable input remains explicit; live-owner protection and attested recovery |
| `workflow phase`, `workflow lifecycle` | `workflow status`/`next` plus explicit transition | Durable state-machine-valid transitions; stop remains an explicit intent |
| `workflow delivery-worktree`, `workflow checkout` | `worktree register` (coordinator-only) | Recorded ownership, detached delivery HEAD and cleanup evidence |
| `plan complete`, `status workflow-close` | `plan done`, `workflow close` | Re-read acceptance/delivery evidence; separate implementation and delivery terminal states |
| `workflow evidence` | `workflow evidence` | Separate post-terminal repair; never absorbed into completion |
| `workflow adopt-terminal`, `workflow reopen`, `workflow discard` | `workflow resume`, explicit `workflow cleanup` | No completed reopen, no live-owner takeover, reason and promotion before discard |
| `pr-review worktree-setup` | `review prepare` | Worktree, sidecar, base and diff file are ready before seat dispatch |
| `session run` | `session run` | Coordinator-only launch under the live coordinator binding; it writes no session row or lease, so a leaf never inherits the caller's binding |
| `sdd exec` | `sdd exec` | Admitted literal argv in the SDD feature worktree |

The full per-command transformation and verification matrix produced by the audit is retained in the local review artifact; this appendix carries the durable classification needed to evaluate the decision. Implementation must publish the final command-level mapping in its plan or spec rather than treating this proposal inventory as executable configuration.

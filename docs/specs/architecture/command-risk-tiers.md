# Architecture: command risk tiers and gate registry

## Scope

This page describes the current operational-risk classification for canonical commands: the three declared tiers, the read-tier ceremony-free contract, reversible-local-write receipt surfaces, destructive-or-privileged gate metadata, selector proof obligations, and checker behavior. It includes the `view.serve` service classification. Engine authorization guards, CAS and transaction boundaries remain the enforcement authority and are not restated here; review-seat selection and general envelope navigation are separate contracts in [agent-navigation.md](agent-navigation.md).

## Current state

### Declared tiers and fail-closed catalogue validation

`OPERATION_RISKS` in `packages/engine/src/kernel/gate-registry.ts` defines three tiers:

| Tier | Meaning | Obligations |
| --- | --- | --- |
| `read` | No state write and no external service. A read may run a read-only Git or process probe. | Ceremony-free: no required `--expect`, no published execution-token requirement, and no `write` or `service` effect. |
| `reversible-local-write` | A local write that commits once under one operation id and replays without a second audit row. | Names the operation-receipt table that audits it (`collaboration_operations` today; the kernel still admits the legacy `execution_operations` surface name, but no live command uses it). |
| `destructive-or-privileged` | An irreversible, external, privileged, publishing, merging, or file-only write effect. | Complete elevated metadata plus a registered recovery id and an executable test selector. |

The tier is **declared per command**, not inferred from `effects`: an effect list says what a handler touches, not what the operator risks by admitting it. Effects still constrain admissibility: the read validator refuses a `read` definition that declares a `write` or `service` effect, so the declared tier and declared effects must agree. `GateRecord` is the discriminated shape (`id` plus the tier fields). `GateCommandShape` is the structural slice the kernel validator reads from a live command definition: `id`, optional `effects`, CLI options, and requirements.

`packages/commands/src/gate-registry.ts` is the data table. `ELEVATED` lists destructive-or-privileged commands with their gate facts; `REVERSIBLE_WRITES` lists reversible commands with their receipt surface; `READS` lists ceremony-free reads; `FILE_WRITERS` lists commands whose only durable effect is a file or directory tree and therefore cannot claim the reversible receipt tier. `GATE_RECORD_LIST` preserves duplicate records so catalogue construction can refuse them before `GATE_RECORDS` builds the lookup map. `packages/commands/src/definitions.ts` calls `validateGateRegistry(canonicalDefinitions, GATE_RECORD_LIST)` when the canonical catalogue is constructed, so a missing, duplicate, unknown, or stale classification fails closed at load.

`riskForDefinition(definition, records)` returns the declared tier or throws `GateRegistryError` naming an unclassified command; it never defaults an unknown command to `read`. The kernel module classifies only. It authorizes nothing: engine guards, CAS and suspension checks, and transaction boundaries stay the enforcement authority and keep their own refusal codes.

### Read-tier ceremony and service classification

`validateGateRegistry` enforces the read contract on each live read definition:

- A required CLI `expect` option is refused with `GateRegistryError`.
- A published requirement with a `tokenKind` other than `none` is refused.
- An optional `expect` with no token kind or `tokenKind: "none"` is allowed.
- A read that declares a `write` or `service` effect is refused; `process` is deliberately allowed because a read-only spawn such as a secret scan is still a read.

The `view.serve` command is the explicit service case. `packages/commands/src/families/view.ts` declares `effects: ["service"]` and starts a workbench listener whose lifetime is the host connection, exposing packet review, owner-decision append and read-only collaboration routes. That combination is not a read. Writing `run` actions (`run.init`, `run.track`, `run.land`, `run.archive`), writing `planboard` actions (`planboard.add`, `planboard.done`, `planboard.prune`) and writing `verify` actions (`verify.init`, `verify.packet`, `verify.record`, `verify.resolve-memo`, `verify.lock-tests`, `verify.unlock-tests`, `verify.bootstrap`, `verify.journey`) write file-native ledgers and evidence, so they are classified `destructive-or-privileged` rather than claiming a SQLite receipt; `run.status`, `planboard.show`, `verify.status` and `verify.doctor` are `READS`. In `packages/commands/src/gate-registry.ts` the `view.serve` record is classified `destructive-or-privileged` (in `ELEVATED`, because it is a service listener rather than a file writer) with owner `ops-engineer`, a trigger naming the listener and owner-decision append route, a protected risk naming the long-lived local service that appends owner decisions after the operator believed the workbench was read-only or narrowed to another target, recovery registration `view.harness-unavailable` (the shared guard specified in [refusal-recovery.md](refusal-recovery.md)), and a test selector in `packages/commands/test/view.test.ts` whose test proves the refusal happens before any effect starts. The kernel read validator rejects any future read declaring a `write` or `service` effect, so a service surface cannot be silently reclassified as read by adding a token or by omitting `effects`.

### Receipt tier and elevated gate metadata

A `reversible-local-write` record names its receipt from `GATE_RECEIPT_SURFACES`: `execution_operations` or `collaboration_operations`. The collaboration receipt table is the live surface (`issue.*`, `milestone.*`, `issue-sync.pending`); the effect is committed once under one operation id and replays without a second audit row. A plain file write is not an audit record; commands whose only durable proof is a file they wrote or truncated are classified `destructive-or-privileged`. `FILE_WRITERS` holds `store.backup`, the writing `verify.*` actions, `design-md.init-skill`, `audit.report`, `audit.decision-eval`, `harness.init`, `harness.sync-agents`, `harness.config`, `view.decide`, `artifact.pack`, `artifact.unpack`, `skill-draft.generate`, `skill-draft.promote`, `run.init`, `run.track`, `run.land`, `run.archive`, `planboard.add`, `planboard.done` and `planboard.prune` — all declared `destructive-or-privileged` because their durable proof is a file write rather than an operation receipt. `ELEVATED` holds `pr.review.post`, `pr.merge-gate`, `issue-sync.apply`, `issue-sync.ingest`, the non-read `store.*` gates (`store.upgrade`, `store.collaboration.restore`, `store.collaboration.adopt`, `store.collaboration.bind`, `store.collaboration.withdraw`, `store.collaboration.remote.bind`, `store.collaboration.remote.observe`), `review.run`, `review.prepare`, `review.cleanup` and `view.serve`. `validateGateRegistry` refuses a reversible record naming any other receipt surface, including a filesystem, file, directory or stdout surface.

A `destructive-or-privileged` record must carry all of the following non-blank fields:

| Field | Obligation |
| --- | --- |
| `owner` | The accountable role for the gate. |
| `trigger` | The action that activates the risk. |
| `protectedRisk` | The concrete protected failure or protected effect. |
| `recovery.registrationId` | The refusal code a covered gate refusal reports; the registry stores this id and never copies recovery argv. |
| `testSelector` | `<test-file>::<test name>` naming the committed test that proves this gate. |

`missingElevatedFields` reports absent or blank fields in declaration order; `validateGateRegistry` refuses the record with the command id and missing field names.

### Selector proof obligations and checker behavior

`scripts/lint-gate-registry.ts` is the checker over the registry's joins to the rest of the tree. Its finding type is `GateFinding` (`commandId`, `field: "recovery.registrationId" | "testSelector"`, `found`, `correction`). `elevatedRecords()` returns elevated records sorted by command id for stable findings.

For each elevated record, `gateFindings` proves two joins:

1. **Recovery join.** `record.recovery.registrationId` must be a code the live refusal-recovery registry (`REFUSAL_RECOVERIES`) registers. A dangling id fails rather than inventing a fallback registration.
2. **Selector proof.** `testSelector` must split into exactly two non-blank parts, `<test-file>::<test name>`. The named file must exist. `testDeclarations(source)` is the shared declaration locator: it masks comments but not string literals and matches real `test("…", …)` or `it("…", …)` declarations from a statement boundary, so a declaration split across lines or following a block-comment close is still recognized. `declaredTestNames` is the name set from those declarations, and `declaredTestBody` slices the bounded callback body of the matching declaration by balanced-brace matching over lexically masked source, so a nested unrelated test's body is not counted. `test.skip`/`test.todo` wrappers and longer-name prefixes are not declarations. `testBodyAssertsCode(source, body, code)` requires the bounded body to contain the gate's recovery code as a string literal (`"…"`, `'…'`, or a template literal); a same-file constant identifier is not accepted, and comments are masked out and never proof. All failures report the command id, field, found value and correction.

`recoveryShapeFindings()` runs over the refusal-recovery registry before the gate join: every registered step must resolve through `recoveryArgvForStep` or `recoveryActionForStep` — judged per step, not by a code-wide lookup — to executable argv or a typed action; only `mstar`, `git`, `chmod`, and `cp` programs are allowed; every published `mstar` argv must pass `argvFailure` against the grammar `extractCliGrammar` derives. A prose-only step or grammar-invalid argv fails the checker.

`bun run lint:gate-registry` is the CI entry. It first runs `validateRefusalRecoveryRegistry()` so a malformed recovery registry is reported before the join, then `recoveryShapeFindings()`, then `checkGateRegistry()`. `--missing` prints distinct recovery ids named by elevated gates that the registry does not register, grouped by id with the commands naming them. The load-time validator covers registry shape and read ceremony; the script covers the cross-module recovery and selector joins. `scripts/lint-gate-registry.test.ts`, `packages/engine/src/kernel/gate-registry.test.ts`, and the catalogue tests prove the live registry over every canonical command, each tier's obligations, and the checker's refusal of missing files, unproved tests, and dangling recovery ids.

Full-surface outcome classification in `packages/commands/src/navigation-coverage.ts` is a separate catalogue-load gate; it does not replace the risk-tier registry. Every canonical command still needs exactly one risk record, and elevated gates still join the recovery registry and selector proof.

## Invariants

- Every live canonical command has exactly one declared risk record; no record names a command the catalogue no longer publishes; an unclassified command is refused rather than defaulted to read.
- Risk is declared per command rather than inferred from `effects`; effects constrain admissibility, so a `write` or `service` effect is never admissible as read; the kernel validator classifies and authorizes nothing.
- A read requires no `--expect`, publishes no execution token, and declares no `write` or `service` effect; a read-only `process` probe remains a read.
- A reversible local write names one of the two engine operation-receipt surfaces; a file write is never accepted as a receipt.
- A destructive-or-privileged gate carries non-blank owner, trigger, protected risk, recovery registration id, and test selector.
- An elevated gate's recovery id is registered in the refusal-recovery registry and carries no second copy of argv.
- A selected test must exist, be declared under that exact name, and assert the gate's recovery code in its own bounded body; comments and unrelated tests never prove a gate.
- Every recovery step is judged per step and must resolve to argv or a typed action; published argv uses only the allowed programs and passes the live CLI grammar.
- A service or writing surface — including the `view.serve` workbench listener and its owner-decision append route — is never classified as read.
- Missing, blank, duplicate or unknown fields fail at catalogue construction; broken recovery joins and selector proofs fail the checker in CI.

## Where it lives

| Concern | Location |
| --- | --- |
| Tier vocabulary, record shapes, kernel validation, risk lookup | `packages/engine/src/kernel/gate-registry.ts` |
| Canonical command risk data | `packages/commands/src/gate-registry.ts` |
| Catalogue-load validation | `packages/commands/src/definitions.ts` |
| Service declaration and refusal test | `packages/commands/src/families/view.ts`, `packages/commands/test/view.test.ts` |
| Gate-registry checker and recovery shape check | `scripts/lint-gate-registry.ts` |
| Recovery registry joined by elevated gates | `packages/engine/src/kernel/refusal-recovery.ts`, `packages/commands/src/refusal-recovery.ts` |
| Kernel and live-registry tests | `packages/engine/src/kernel/gate-registry.test.ts`, `scripts/lint-gate-registry.test.ts` |
| Decision rationale for keeping unreceipted writers elevated | `docs/adr/implemented/architecture/2026-12-21-keep-unreceipted-writers-elevated.md` |
| CI entry point | `.github/workflows/ci.yml`, `package.json` `lint:gate-registry` |

## Change obligations

- Adding, removing or renaming a canonical command adds, removes or updates its one record in `packages/commands/src/gate-registry.ts` in the same change; catalogue load refuses an unclassified command or stale record.
- Changing a command's effects, `--expect` requirement, or token requirements updates its risk record and the read/ceremony invariant in the same change; a new `service` or `write` effect cannot be classified read.
- Adding a reversible write requires an engine operation-receipt surface; a command whose only proof is a file belongs in the destructive tier.
- Changing an elevated gate's owner, trigger, protected risk, recovery id or test selector updates the record and the named test in the same change; a new recovery id also needs its registration in the refusal-recovery registry.
- Renaming or moving a selected test updates its `testSelector`; deleting the recovery-code assertion from the test breaks the gate.
- Adding a receipt surface or risk tier updates the kernel vocabulary and validator, the command registry, the checker, the tests and this page together.
- A changed recovery step's argv, action or program set updates the command renderer and the checker's shape proof in the same change.

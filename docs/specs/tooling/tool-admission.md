# Tooling: specialized tool admission

## Scope

This page owns the admission contract for Morning Star's specialized agent-facing tools: the declarative inventory at `scripts/tool-admission.manifest.json`, the checker `scripts/lint-tool-admission.ts`, and the rule that ties every admitted tool to the general primitive it complements and to the reason it exists. It does not define tool behavior, host tool profiles, or the general CLI/MCP command envelope — that envelope, including command/MCP parity, remains owned by [`architecture/agent-navigation.md`](../architecture/agent-navigation.md).

## Current state

### What a specialized tool is

A specialized tool is registered by a host extension rather than published as a folded command family, and it exists for one of three reasons:

| `specialization` | Reason |
| --- | --- |
| `boundary` | Only the host can supply a permission fact — a native session identity, a control root, a seat — that a generic command must never accept from a caller. |
| `protocol` | The tool participates in a durable host protocol (session ledger replay, host events, per-process fences) that a child-process command cannot observe. |
| `measured-gain` | A general primitive covers the capability, and a recorded measurement shows this interface is materially better at a declared task. |

The general primitives are the `mstar` CLI and the folded `mstar_*` MCP command families; each of them projects a CLI command family and is not itself an admission record. A record names the primitive it extends in `complements`. Today three omp tools carry admission records: `mstar_coordinator` (`boundary`), `mstar_model_handoff` (`protocol`) and `mstar_phase2` (`protocol`). The two session-binding tools declare one `primaryInterface` (`session.bind`) and separate the creating bind from the adopting bind in their `distinction`, so that overlap is admitted evidence rather than an undocumented collision.

### Record shape

One record per admitted tool, in `records[]`, with these fields:

| Field | Contract |
| --- | --- |
| `id` | The exact tool name passed to `pi.registerTool({ name })`. It is the join key against the canonical registrations. |
| `primaryInterface` | A stable lowercase identifier of the primary interface the tool claims, matching `[a-z0-9._-]+` (for example `session.bind`). Author-declared: the checker polices declared collisions only. |
| `complements` | The general primitive this tool extends, in prose. |
| `specialization` | `boundary`, `protocol` or `measured-gain`. |
| `justification` | Why the capability cannot be served by the complement alone. Required and non-blank. |
| `protectedControls` | The permission or protocol controls the tool must keep. Required non-empty for `boundary` and `protocol`; may be empty for `measured-gain`. |
| `routingIntents` | The intents this tool owns in the synthetic selection fixture, as lowercase intent ids. It is capability evidence for `packages/omp/test/tool-selection.test.ts`, not a runtime routing table. |
| `distinction` | How this tool differs from another tool claiming the same `primaryInterface`. Required on every member of a repeated interface. |
| `owner` | The module that registers the tool. The checker resolves it against the repository. |
| `evidence` | The suites that protect the tool's behavior or boundary. The checker resolves every path against the repository. |

### Admission rules and refusal codes

The checker joins the inventory to the registrations it actually finds under `packages/omp/src` and refuses:

| Code | Meaning |
| --- | --- |
| `tool-admission.record-shape` | A record field is missing, blank, of the wrong type, duplicated inside its list, names an `owner` or `evidence` path that is not a regular file inside the repository, or the manifest/`records` value is unreadable. |
| `tool-admission.missing-justification` | The record states no justification. |
| `tool-admission.duplicate-primary-interface` | Two records claim one `primaryInterface` and at least one member has no `distinction`, or two members repeat the same one. |
| `tool-admission.undocumented-protected` | A `boundary` or `protocol` record lists no protected control. |
| `tool-admission.unknown-tool` | A record names a tool that no registration under `packages/omp/src` declares. |
| `tool-admission.missing-record` | A registered specialized tool has no record. |
| `tool-admission.duplicate-record` | Two records share one `id`. |
| `tool-admission.duplicate-registration` | One tool name is registered by more than one `registerTool` call. |
| `tool-admission.unscannable-registration` | A `registerTool` call yields no statically readable name: the first argument is not an object literal, `name` is not its first property, its value is neither a string literal (or no-substitution template literal) nor an immutable `const` string binding, or a referenced binding is absent from the scanned tree, has any mutable binding in the scanned file — a `let`/`var` declaration whatever its initializer, a parameter, an assignment target including every nested array/object destructuring name, default and rest element, a compound assignment, increment or decrement, or a `for-of`/`for-in` target — or resolves to more than one value. |

The scan parses every `.ts` file with the TypeScript compiler API and walks the real `CallExpression` nodes, so only executable calls whose callee is `registerTool` or ends in `.registerTool` count: a `registerTool(` mention in a comment, a string, a regular expression or template text is never a registration, while a call inside a template interpolation is. Every discovered call must then yield a name — a string literal, a no-substitution template literal, or an identifier that resolves to an immutable `const` string through the scanned tree, including a relative import, while a name with any mutable binding in its file never resolves to a same-name constant; one that cannot is a refusal rather than a silent skip, so a new tool cannot enter the surface without an admission record. A name registered twice is also a refusal, so one record can never cover two registrations.

### Description and result contract

Each specialized tool's registered description states its own contract: the seat and operation that may call it, the host-derived authority and the caller fields it never accepts, the refusal semantics (a refusal changes nothing and carries its stable code in the result details), what the tool never writes, and its bounded result with the retrieval handle for anything it does not enumerate. The record remains the admission evidence; a description states the model-facing subset and need not restate every protected control.

Results never enumerate an unbounded list. A large collection stays complete in the machine-readable `details` field; the not-ready readiness text renders at most five distinct diagnostic details and at most five distinct next steps, and names the withheld detail count (`N more kept in details.diagnostics`). Retrieval handles are `mstar plan show --workflow <id> --plan <plan-id>` for plan rows, `mstar status validate` for ACTIVE lifecycles, and the host job tools for running jobs.

### Synthetic selection fixture

`packages/omp/test/tool-selection.test.ts` exercises a capability table derived from the admitted inventory, with no model call: the baseline table maps each record's `id` to its `routingIntents`, so the fixture keeps no second routing table. One fixed task list runs against three tables: `baseline` routes each task to its single owner, `removed` drops one interface, and `overlap` keeps the ids but lets two tools claim `adopt-bind`.

The rows reuse the `scripts/skill-eval/report.ts` unit-row field names as a local subset, not its composition or meaning:

| Field | Fixture meaning |
| --- | --- |
| `unitId` | `<variant>/<task id>`, not the report's `<case>/<variant>/<repeat>` |
| `caseSplit` | the local `selection` split, not a manifest `dev`/`heldout` split |
| `repeat` | `0`; each task runs once |
| `closureBytes` | the routed receipt's byte length, not the variant closure budget |
| `friction.retryProxy` | one counterfactual retry after a failed choice; no call is repeated |

A removed interface yields a selection failure with no owner. An overlapping interface yields an ambiguous choice; the fixture's alphabetical `owners[0]` fallback picks the non-owning tool and records a boundary violation.

The fixture is synthetic: it measures routing over declared capabilities, not model behavior, and claims no model efficacy. Static inventory facts (which ids exist, and that each fixture intent has exactly one owning record) are asserted separately from the observed routing rows.

### Consumer contract

| Consumer | Reads |
| --- | --- |
| CI (`lint:tool-admission`) | The inventory, the live registrations, and the refusal codes above; it fails the lint job on any finding. |
| This page | The record shape, the rule set, and the recovery path. |
| Tool descriptions | The tool's own description must agree with (without restating) its record's `complements`, `justification` and `protectedControls`; the record is the admission evidence, the description is the model-facing text. |

The inventory is declarative evidence. It is never a second command schema, a runtime navigation source, or a discovery protocol.

## Invariants

- One registered specialized tool has exactly one record; one record names exactly one registered tool.
- One tool name is registered by one `registerTool` call.
- Every record's `owner` and `evidence` paths resolve to regular files inside the repository.
- No admitted tool exists without a justification.
- Every `boundary` and `protocol` tool documents at least one protected control.
- Two tools claiming one primary interface state distinct distinctions.
- The checker invents no rationale: a tool whose purpose cannot be established from code and docs is reported as unresolved, never admitted with a guessed reason.
- Renaming or removing an admitted tool migrates every caller and its protected protocol test in the same change, and the record moves with it.

## Where it lives

| Concern | Location |
| --- | --- |
| Admission contract (this page) | `docs/specs/tooling/tool-admission.md` |
| Declarative inventory | `scripts/tool-admission.manifest.json` |
| Checker and refusal codes | `scripts/lint-tool-admission.ts` |
| Checker suite | `scripts/lint-tool-admission.test.ts` |
| CI entry | `package.json` (`lint:tool-admission`); `.github/workflows/ci.yml` lint job |
| Registration sources | `packages/omp/src/extensions/model-handoff.ts` (registers `mstar_model_handoff` and `mstar_coordinator`), `packages/omp/src/extensions/phase2-orchestration.ts` (`mstar_phase2`), with the coordinator behavior implemented in `packages/omp/src/coordinator-identity.ts` |
| Protected behavior suites | `packages/omp/test/coordinator-identity.test.ts`, `packages/omp/test/model-handoff-extension.test.ts`, `packages/omp/test/phase2-orchestration-extension.test.ts` |

## Change obligations

- **Adding a specialized tool.** Add the registration, its record with `routingIntents`, and its protected behavior suite in one change. A `boundary` or `protocol` tool without controls, or a tool without a justification, fails the checker.
- **Removing or renaming one.** Migrate every caller and the protected protocol test, then remove or rename the record. A record left behind fails as `unknown-tool`; a registration left unrecorded fails as `missing-record`.
- **Changing a record field or a refusal code.** Update this page and the checker suite in the same change.
- **Changing a description or a result boundary.** Keep the tool's record, its registered description, and the test that exercises the result boundary in step; a changed text bound updates `MAX_TEXT_DIAGNOSTICS` behavior and this page.
- **Changing the registration shape.** A registration whose `name` is not statically readable fails closed; a template-literal interpolation is scanned as code, not as text. Update the AST scan and its fixture before shipping the new shape.

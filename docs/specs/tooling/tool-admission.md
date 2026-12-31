# Tooling: specialized tool admission

## Scope

This page owns the admission contract for Morning Star's specialized agent-facing tools: the declarative inventory at `scripts/tool-admission.manifest.json`, the checker `scripts/lint-tool-admission.ts`, and the rule that ties every admitted tool to the general primitive it complements and to the reason it exists. It does not define tool behavior, host tool profiles, or the general CLI/MCP command envelope — that envelope, including command/MCP parity, remains owned by [`architecture/agent-navigation.md`](../architecture/agent-navigation.md).

## Current state

### What a specialized tool is

A specialized tool is registered by a host extension rather than published as a folded command family, and it exists for one of four reasons:

| `specialization` | Reason |
| --- | --- |
| `boundary` | Only the host can supply a permission fact — a native session identity, a control root, a seat — that a generic command must never accept from a caller. |
| `protocol` | The tool participates in a durable host protocol (session ledger replay, host events, per-process fences) that a child-process command cannot observe. |
| `measured-gain` | A general primitive covers the capability, and a recorded measurement shows this interface is materially better at a declared task. |
| `pending-retirement` | A tracked capability gap — the MCP surface publishes no equivalent today, and no boundary, protocol or measurement justifies the tool; it stays recorded only until `retirement.target` lands. |

The general primitives are the `mstar` CLI and the folded `mstar_*` MCP command families; each of them projects a CLI command family and is not itself an admission record. A record names the primitive it extends in `complements`.

| Host package | Dedicated host tool surface |
| --- | --- |
| `packages/omp` | No dedicated host tools. Its extensions are `goal-verification` (an opt-in `before_subagent_spawn` verifier family note and `prepareSlow` handoff), `mcp-identity` (injects the host session id into eligible opted-in MCP calls), and `skill-tier` (`packages/omp/src/extensions/skill-tier.ts`, resolves `full` vs `core` from the `skillTier` plugin setting or `MSTAR_SKILL_LEVEL=core` fallback and calls `ctx.hideSkill` on non-core skills under `core`); none registers a host tool. |
| `packages/dsh` | No dedicated host tools. Gates and host state are implemented through the engine and file-native state under `{HARNESS_DIR}/evidence/dsh-state.json` and `{RUNS_DIR}/<run-id>/agent-flow.jsonl`. |
| `packages/opencode-v2` | No dedicated host tools: it integrates only through MCP and hooks. |

### Empty inventory

`scripts/tool-admission.manifest.json` currently declares `{"records": []}`: after the execution-store retirement removed the former omp coordinator tool and the dsh native execution tools, no host package registers a specialized tool. The checker therefore reports zero admitted records, zero findings, and no `pending-retirement` disclosure line.

The record shape, admission rules, refusal codes and AST scan below remain the standing contract for the next specialized tool; adding one without its record fails closed.

### Record shape

One record per admitted tool, in `records[]`, with these fields:

| Field | Contract |
| --- | --- |
| `id` | The exact tool name passed to `pi.registerTool({ name })` (omp) or `defineTool({ name })` (dsh) as an inline string literal at the registration site. It is the join key against the canonical registrations. |
| `primaryInterface` | A stable lowercase identifier of the primary interface the tool claims, matching `[a-z0-9._-]+` (for example `session.bind`). Author-declared: the checker polices declared collisions only. |
| `complements` | The general primitive this tool extends, in prose. |
| `specialization` | `boundary`, `protocol`, `measured-gain` or `pending-retirement`. |
| `justification` | Why the capability cannot be served by the complement alone. Required and non-blank. A `pending-retirement` record states the capability gap pending migration honestly; it does not invent a boundary or protocol rationale. |
| `protectedControls` | The permission or protocol controls the tool must keep. Required non-empty for `boundary` and `protocol`; may be empty for `measured-gain` and `pending-retirement`. |
| `retirement` | Required for `pending-retirement`: an object with non-blank `followUp` (the local follow-up issue id) and `target` (the shared command or route that replaces the tool). The checker validates only that both ids are non-blank; it reads no issue store or issue status. |
| `routingIntents` | The intents this tool owns, as a non-empty, duplicate-free list of lowercase intent ids. It is validated record evidence for capability ownership, not a runtime routing table. |
| `distinction` | How this tool differs from another tool claiming the same `primaryInterface`. Required on every member of a repeated interface. |
| `owner` | The module that registers the tool. The checker resolves it against the repository through its realpath and requires a regular file inside the repository. |
| `evidence` | The suites that protect the tool's behavior or boundary. The checker resolves every path against the repository through its realpath and requires regular files inside the repository. |

### Admission rules and refusal codes

The checker joins the inventory to the registrations it actually finds under `packages/omp/src` and `packages/dsh/src` and refuses:

| Code | Meaning |
| --- | --- |
| `tool-admission.record-shape` | A record field is missing, blank, of the wrong type, duplicated inside its list, names an `owner` or `evidence` path that is not a regular file inside the repository, or the manifest/`records` value is unreadable. |
| `tool-admission.missing-justification` | The record states no justification. |
| `tool-admission.retirement-missing` | A `pending-retirement` record omits `retirement.followUp` or `retirement.target`, or either field is blank or not a string. |
| `tool-admission.duplicate-primary-interface` | Two records claim one `primaryInterface` and at least one member has no `distinction`, or two members repeat the same one. |
| `tool-admission.undocumented-protected` | A `boundary` or `protocol` record lists no protected control. A `measured-gain` or `pending-retirement` record may leave `protectedControls` empty. |
| `tool-admission.unknown-tool` | A record names a tool that no registration under `packages/omp/src` or `packages/dsh/src` declares. |
| `tool-admission.missing-record` | A registered specialized tool has no record. |
| `tool-admission.duplicate-record` | Two records share one `id`. |
| `tool-admission.duplicate-registration` | One tool id is declared by more than one registration call. Repeated `defineTool` descriptors of the same id in one module are fallback variants of one tool and resolve to one id; the same id in another module or any repeated `registerTool` call is refused. |
| `tool-admission.unscannable-registration` | A `registerTool` or `defineTool` call yields no statically readable name: the first argument is not an object literal, `name` is not its first property, or its value is not an inline string literal (`"..."` or `'...'`) written at the registration site. An identifier, constant, import, type assertion, template literal, ternary, or any other expression is refused. For `registerTool`, an element-access callee on the registration object `pi` whose key is not the inline string literal `registerTool` is refused the same way; an element-access call on any other object, such as `table[key]()`, is not a registration and is ignored. |

The scan parses every `.ts` file under `packages/omp/src` and `packages/dsh/src` with the TypeScript compiler API and walks the real `CallExpression` nodes, so only executable calls whose callee is `registerTool`, ends in `.registerTool`, is `defineTool`, ends in `.defineTool`, or is an element access on the registration object `pi` (the inline string key `registerTool` reads as a registration, and any other key on `pi` fails closed) count: a `registerTool(` or `defineTool(` mention in a comment, a string, a regular expression or template text is never a registration, while a call inside a template interpolation is. Every discovered call must then carry its tool id as an inline string literal in the first `name` property; the checker performs no constant folding.

A valid `pending-retirement` record passes lint (exit 0) and prints one disclosure line, `pending-retirement: <id> → <followUp>`. The current manifest carries no `pending-retirement` record, so the lint output prints no such line. The checker reads no issue store and checks no issue status; it validates only that `retirement.followUp` and `retirement.target` are non-blank strings.

### Description and result contract

Each specialized tool's registered description states its own contract: the seat and operation that may call it, the host-derived authority and the caller fields it never accepts, the refusal semantics (a refusal changes nothing and carries its stable code in the result details), what the tool never writes, and its bounded result with the retrieval handle for anything it does not enumerate. The record remains the admission evidence; a description states the model-facing subset and need not restate every protected control.

Results never enumerate an unbounded list. A large collection stays complete in the machine-readable `details` field; bounded refusal details carry their stable code and structured fields. A paginated read-only tool instead returns one bounded page, full pre-truncation counts, and a retrieval handle: the shared `mstar audit validate <report>` command (folded `mstar_audit` MCP action `validate`) returns `counts.violations` and `counts.secrets` totals, `violations` and `secrets` page rows, and `page.nextOffset` (null only at the end), fetched again with the same `report` argument plus `list` and `offset = page.nextOffset` (or with `list` omitted to page both lists together). Its `secrets` rows carry only `line` and `type` and never reproduce secret values.

### Selection intent validation

While the inventory is empty, no committed selection-evidence test fixture is maintained. For a non-empty inventory, `scripts/lint-tool-admission.ts` validates that each record's `routingIntents` is a non-empty, duplicate-free list of lowercase intent ids; it does not run a model call, a local routing simulator, or a cross-record intent-coverage fixture, and claims no model efficacy or observed routing behavior.

### Consumer contract

| Consumer | Reads |
| --- | --- |
| CI (`lint:tool-admission`) | The inventory, the live registrations, and the refusal codes above; it fails the lint job on any finding. |
| This page | The record shape, the rule set, and the recovery path. |
| Tool descriptions | The tool's own description must agree with (without restating) its record's `complements`, `justification` and `protectedControls`; the record is the admission evidence, the description is the model-facing text. |

The inventory is declarative evidence. It is never a second command schema, a runtime navigation source, or a discovery protocol.

## Invariants

- One registered specialized tool has exactly one record; one record names exactly one registered tool.
- One tool id resolves to one specialized tool: repeated `registerTool` calls and cross-module `defineTool` declarations of one id are refused, while same-module `defineTool` fallback descriptors of one id resolve to one id.
- Every record's `owner` and `evidence` paths resolve to regular files inside the repository through their realpath.
- No admitted tool exists without a justification; a `pending-retirement` justification states the capability gap pending migration, never a fabricated boundary or protocol rationale.
- Every `boundary` and `protocol` tool documents at least one protected control.
- Every `pending-retirement` tool records `retirement.followUp` and `retirement.target`.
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
| Registration sources scanned | `packages/omp/src/` (no host tools registered), `packages/dsh/src/` (no host tools registered); `packages/opencode-v2` registers no dedicated host tools |
| Host extension sources | `packages/omp/src/extensions/goal-verification.ts`, `packages/omp/src/extensions/mcp-identity.ts`, `packages/omp/src/extensions/skill-tier.ts` (covered by `packages/omp/test/skill-tier-extension.test.ts`) |

## Change obligations

- **Adding a specialized tool.** Add the registration, its record with `routingIntents`, and its protected behavior suite in one change. A `boundary` or `protocol` tool without controls, a tool without a justification, or a `pending-retirement` tool without `retirement.followUp` and `retirement.target` fails the checker.
- **Removing or renaming one.** Migrate every caller and the protected protocol test, then remove or rename the record. A record left behind fails as `unknown-tool`; a registration left unrecorded fails as `missing-record`.
- **Retiring a `pending-retirement` tool.** When `retirement.target` lands, remove the registration and its record in the same change; a record without its registration fails as `unknown-tool` and a registration without its record fails as `missing-record`.
- **Changing a record field or a refusal code.** Update this page and the checker suite in the same change; `pending-retirement` and `tool-admission.retirement-missing` are part of this contract.
- **Changing a description or a result boundary.** Keep the tool's record, its registered description, and the test that exercises the result boundary in step; a changed audit-validate page size or refusal code updates the `audit.validate` parity tests (`packages/commands/test/audit.test.ts`) and this page.
- **Changing the registration shape.** The registration name is an inline string literal in the first `name` property of the descriptor. omp registers with `pi.registerTool`, the inline string key `pi["registerTool"]`, or a `registerTool` identifier; dsh registers with `defineTool` (bare or as `.defineTool`). An indirect name fails closed as `tool-admission.unscannable-registration` with no ID, so the inventory join reports `unknown-tool` and `missing-record`. A template-literal interpolation is scanned as code, not as text. Update the AST scan and its fixture before shipping the new shape.

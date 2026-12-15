/**
 * The dsh-native tool surface — the mstar commands that cannot be MCP actions.
 *
 * A command is registered here ONLY when it satisfies one of two rules:
 *
 * 1. it is the PRODUCER of a dsh-local durable record the MCP route cannot
 *    write — `mstar_plan_bind` writes the `executionBinding` slot and the
 *    in-process adoption receipt that the ledger's attribution resolver and
 *    `mstar_execution_clear` read. The MCP `mstar_plan` action `bind` binds the
 *    engine row only; it cannot reach the dsh plugin's own store slot;
 * 2. it is a capability the MCP surface does not publish at all —
 *    `mstar_audit_validate` (the review-report credential scan behind
 *    `mstar audit report`; the `mstar_audit` family publishes the `report` /
 *    `scan` actions, neither of which validates an existing report file) and
 *    `mstar_execution_clear` (there is no shared `execution.clear` command).
 *
 * Everything else is the MCP surface (`mcp__mstar__<family>` with an `action`),
 * carried over the ONE shared `mstar-mcp` connection the bundle mounts for the
 * whole host. The fourteen 1:1 duplicates that used to shadow those MCP tools
 * here are gone: two identical model-facing surfaces cost ~10k characters of
 * fixed context per request and forced the model to choose between them.
 *
 * Identity: the shared MCP connection carries a per-call `sessionId` — the
 * bundle launches it with `mstar mcp --trust-caller-session-id`, which
 * publishes the selector and treats its value as a BEARER identity
 * (`executionContextFor` → `context.caller`, the caller's own coordinator
 * binding; ADR `dsh-native-identity-channels`). Without the flag the selector
 * stays unpublished and a call that sends one is refused. This native surface
 * remains the HOST-PROVEN route, and the only one that reaches plugin-local
 * state: `mstar_plan_bind` calls the shared `@mstar-harness/commands`
 * implementation through its programmatic entry (`executeCommand` — the same
 * admission + execution path the CLI uses) and injects `sessionId` from
 * `exec.agent.id` (ADR `dsh-native-identity-channels` constraints 1–2:
 * `Agent.id` IS the session id). A session id in the tool arguments is
 * STRIPPED before admission — identity is never model-choosable on this
 * surface. `mstar_execution_clear` takes no parameters at all.
 *
 * No shell anywhere in the path: `executeCommand` runs in-process, and the
 * injected `effects` carry no process/browser/dashboard implementation, so an
 * effect-taking command can only refuse.
 *
 * Engine refusal envelopes surface verbatim: the bind tool validates nothing
 * beyond the platform's own parameter schema (mechanically mirrored from the
 * command's published JSON Schema, with the session selector removed) and
 * returns the `CommandEnvelope` it received as the canonical value — no
 * second validation layer, no paraphrase.
 *
 * Module boundary: self-contained for the bind adoption, the report validator
 * and the clear — the only imports are the cordis context type, the dsh-tools
 * seam, `@mstar-harness/commands`, the engine's execution-session primitives,
 * the seam validator (`seams.ts`) plus the shared violation view, the
 * execution-session clear internals, the shared leaf-seat predicate
 * (`leaf-seat.ts`), the adoption-root receipt (`execution-binding-roots.ts`),
 * and the shared cwd reader / workflow-selection resolvers.
 *
 * Leaf guard: the coordinator-seat-capable tools (`mstar_plan_bind`,
 * `mstar_execution_clear`) refuse a known leaf seat FAIL-CLOSED before any
 * admission or store read — the named guard the removed execution-session
 * command enforced. The same session-header predicate also ATTESTED the fact on
 * the §3.1 identity this file hands the engine (`leafSeat`), so the engine's
 * `validateExecutionIdentity` refuses `coordination.leaf-seat` behind it: the
 * see docs/adr/implemented/architecture/2026-10-19-dsh-native-identity-channels.md
 * engine holds no second leaf rule, only the adapter-attested fact.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { resolveProcessHarnessDir } from '@mstar-harness/engine/kernel'
import {
  decodeExecutionSessionRef,
  encodeExecutionSessionRef,
  executionContextFor,
  readDshSessionBinding,
  resumeExecutionSession,
} from '@mstar-harness/engine/workflow'
import type { ExecutionSessionRef } from '@mstar-harness/engine/workflow'
import { executeCommand, getCommandDefinitions, getCommandSchemas, refusalEnvelope } from '@mstar-harness/commands'
import type {
  CommandDefinition,
  CommandEffects,
  CommandEnvelope,
  CommandRequirement,
  CommandSchemaDescriptor,
  InvocationContext,
} from '@mstar-harness/commands'
import { iterationViolationView, sessionCwdOf } from './_shared.ts'
import { validateAuditDoc } from './seams.ts'
import { coordinatorIdentityFor, isLeafSeatHeader } from './leaf-seat.ts'
import { adoptExecutionBinding, refusalOf } from './workflow-selection.ts'
import { clearExecutionSessionBinding } from './execution-session.ts'
import { clearExecutionBindingRoot, executionBindingRootOf, recordExecutionBindingRoot } from './execution-binding-roots.ts'

const NATIVE_COMMAND_ID = 'workflow.resume'
let resolvedNativeCommandId = NATIVE_COMMAND_ID

/**
 * The caller identity of one tool execution: `exec.agent.id` (ADR constraint
 * 1 — a dsh agent's identity and its session identity are the same value).
 */
function callerSessionIdOf(exec: ToolExecution): string {
  const id = (exec.agent as { id?: unknown } | null | undefined)?.id
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error('the native mstar command tools require a calling agent identity (exec.agent.id); none is present on this execution')
  }
  return id
}

/**
 * The session header the leaf-seat contract reads — the agent shape the host
 * exposes on every tool execution (`agent.session.header`), never a
 * model-supplied argument.
 */
function sessionHeaderOf(exec: ToolExecution): unknown {
  return (exec.agent as { session?: { header?: unknown } } | null | undefined)?.session?.header
}

/**
 * The fail-closed leaf-seat refusal (the shared `leaf-seat.ts` contract): a
 * known leaf seat can never own a coordinator seat or an execution binding —
 * the named guard the removed execution-session command enforced, restored on
 * this surface before any admission or engine round-trip. The recovery names
 * the actual cause and the supported way out (run it as the coordinating
 * session; a leaf seat never needs a binding).
 */
function leafSeatRefusal(command: string): CommandEnvelope<never> {
  return refusalEnvelope({
    command,
    status: 'refused',
    code: `${command}.leaf-seat`,
    exitCode: 1,
    message: 'known leaf sessions cannot adopt, clear, or run on any operation',
    recovery:
      'This seat is a leaf (session header origin "subagent" or a delegationDepth > 0); coordinator seats and execution bindings belong to non-leaf sessions — run the operation as the coordinating session itself, or continue without an execution binding.',
  })
}

/**
 * Effects for the native surface: none. The shared implementation owns every
 * process/dashboard/browser effect; this surface provides refusing stubs so
 * an effect-taking command refuses by construction instead of reaching a
 * shell (the no-shell guarantee is the absence of the capability, not a rule
 * about it).
 */
const NATIVE_EFFECTS: CommandEffects = {
  readInput: () => {
    throw new Error('the stdin effect is not available on the dsh native command surface (no shell, no child process)')
  },
  spawn: () => {
    throw new Error('the process effect is not available on the dsh native command surface (no shell, no child process)')
  },
  startDashboard: () => {
    throw new Error('the dashboard effect is not available on the dsh native command surface')
  },
  openBrowser: () => {
    throw new Error('the browser effect is not available on the dsh native command surface')
  },
}

/**
 * The invocation context for one admitted command call: the session's
 * workspace cwd, the resolver's harness dir as the control root, and the
 * caller identity from `exec.agent.id` — never from the arguments.
 */
function invocationContextOf(exec: ToolExecution, resolver: { forAgent(agent: unknown): string | null }): InvocationContext {
  const cwd = sessionCwdOf(exec.agent)
  if (cwd === undefined) {
    throw new Error('the native mstar command tools require a session workspace (session.header.cwd); none is present on this execution')
  }
  return {
    cwd,
    controlRoot: resolver.forAgent(exec.agent),
    host: 'dsh',
    sessionId: callerSessionIdOf(exec),
    versions: { engine: null, cli: null, plugin: null, host: 'dsh', platform: 'dsh' },
    signal: exec.signal,
    effects: NATIVE_EFFECTS,
  }
}

/**
 * The description length cap for one mechanically derived payload summary
 * (the model face stays bounded even for wide payloads like `issue.add`).
 */
const PAYLOAD_SUMMARY_CAP = 1000

/**
 * The scalar/structural type label of one published JSON Schema node,
 * mechanically read from the node itself (never hand-written per command).
 * A `$ref` is not resolved — the label stays at the node's own shape.
 */
function payloadTypeOf(node: unknown, depth: number): string {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return 'json'
  const record = node as Record<string, unknown>
  if (Array.isArray(record.oneOf)) {
    return `(${record.oneOf.map((branch) => payloadTypeOf(branch, depth)).join(' | ')})`
  }
  const type = typeof record.type === 'string' ? record.type : undefined
  if (type === 'object' && depth < 2) return compactPayloadSummary(record, depth + 1) ?? 'object'
  if (type === 'array') return `${payloadTypeOf(record.items, depth + 1)}[]`
  return type ?? 'json'
}

function compactPayloadSummary(node: unknown, depth = 0): string | undefined {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return undefined
  const record = node as Record<string, unknown>
  if (Array.isArray(record.oneOf)) {
    const branches = record.oneOf
      .map((branch) => compactPayloadSummary(branch, depth + 1) ?? payloadTypeOf(branch, depth + 1))
      .filter((branch): branch is string => branch !== undefined)
    if (branches.length === 0) return undefined
    return capPayloadSummary(`one of: ${branches.join(' | ')}`)
  }
  const properties = record.properties
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) return undefined
  const required = Array.isArray(record.required)
    ? record.required.filter((entry): entry is string => typeof entry === 'string')
    : []
  const members = Object.entries(properties as Record<string, unknown>).map(([name, child]) =>
    `${name}: ${payloadTypeOf(child, depth)}${required.includes(name) ? '' : '?'}`,
  )
  if (members.length === 0) return undefined
  return capPayloadSummary(`object { ${members.join(', ')} }`)
}

/** Truncate an overlong summary on the member boundary the cap leaves. */
function capPayloadSummary(summary: string): string {
  if (summary.length <= PAYLOAD_SUMMARY_CAP) return summary
  return `${summary.slice(0, PAYLOAD_SUMMARY_CAP)}…`
}

/**
 * The object branches of a published root schema's `anyOf` union, or
 * `undefined` when the schema is not a union of objects. Read mechanically
 * from the published JSON Schema — the same source every transport serves.
 */
function unionObjectBranches(jsonSchema: Record<string, unknown> | null | undefined): Array<Record<string, unknown>> | undefined {
  if (jsonSchema === null || typeof jsonSchema !== "object") return undefined;
  const branches = jsonSchema.anyOf;
  if (!Array.isArray(branches) || branches.length === 0) return undefined;
  const objects = branches.filter((branch): branch is Record<string, unknown> =>
    branch !== null && typeof branch === "object" && !Array.isArray(branch) &&
    branch.properties !== null && typeof branch.properties === "object",
  );
  return objects.length === branches.length ? objects : undefined;
}

/**
 * The fields every object branch of a root union declares, typed from the
 * first branch's own nodes (the mechanical projection of a union schema
 * into one callable parameter table — `issue.close`'s terminal dispositions
 * share one field set and differ only in which fields each branch
 * requires).
 */
function unionPropertiesOf(branches: Array<Record<string, unknown>>): Record<string, Record<string, unknown>> {
  if (branches.length === 0) return {};
  const first = branches[0]!.properties as Record<string, Record<string, unknown>>;
  let common = Object.keys(first);
  for (const branch of branches.slice(1)) {
    const keys = Object.keys(branch.properties as Record<string, unknown>);
    common = common.filter((key) => keys.includes(key));
  }
  return Object.fromEntries(common.map((key) => [key, first[key]!]));
}

/** The branch labels of a union: the const-valued property naming the branch (`disposition=resolved`), else `default`. */
function unionBranchLabel(branch: Record<string, unknown>): string {
  for (const property of Object.values(branch.properties as Record<string, unknown>)) {
    if (property !== null && typeof property === "object" && !Array.isArray(property)) {
      const value = (property as Record<string, unknown>).const;
      if (typeof value === "string") return value;
    }
  }
  return "default";
}

/** The branch-required names of one union object branch. */
function unionBranchRequired(branch: Record<string, unknown>): string[] {
  return Array.isArray(branch.required)
    ? branch.required.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * The branch-varying requirement text for one projected union field: the
 * branches that require it (labeled by their const value) versus the
 * branches that leave it optional. A field every branch requires — or none —
 * is already covered by the top-level required table and gains no text, so
 * the description stays help-first and the union text only fills the
 * per-branch gap a flat table cannot express.
 */
function unionFieldRequirement(branches: Array<Record<string, unknown>>, field: string): string | undefined {
  const requiring = branches.filter((branch) => unionBranchRequired(branch).includes(field));
  if (requiring.length === 0 || requiring.length === branches.length) return undefined;
  const rest = branches.filter((branch) => !requiring.includes(branch));
  const labels = (list: Array<Record<string, unknown>>): string => [...new Set(list.map(unionBranchLabel))].join("|");
  return `required on ${labels(requiring)}; optional on ${labels(rest)}`;
}

/**
 * The dsh parameter spec for one command, mirrored MECHANICALLY from the
 * command's own published JSON Schema (the single source both transports
 * already serve) with the `sessionId` context selector removed. Scalars keep
 * their type so the model face is typed; every object/union payload stays the
 * annotation-only `json` node — the semantic validation is the shared
 * admission's, never duplicated here. A `json` node whose published schema is
 * an object with members (or a oneOf) gains a mechanically derived
 * `description` naming those members and their types, so a caller can
 * construct a valid payload without guessing at the flattened shape. A root
 * schema that is a UNION of objects (`issue.close`'s terminal dispositions —
 * no top-level `properties`) projects the fields every branch declares into
 * the same table, with each branch's own required set carried as description
 * text instead of a second validation layer.
 */
function parameterSpecOf(descriptor: CommandSchemaDescriptor): Record<string, import('@deepseek-ai/dsh-tools').ParameterPropertySpec> {
  const jsonSchema = descriptor.input as Record<string, unknown> | null | undefined;
  const branches = unionObjectBranches(jsonSchema);
  const rootProperties = jsonSchema !== null && typeof jsonSchema === "object" &&
      jsonSchema.properties !== null && typeof jsonSchema.properties === "object"
    ? jsonSchema.properties as Record<string, Record<string, unknown>>
    : unionPropertiesOf(branches ?? []);
  // The Map generics are anchored on the imported `CommandRequirement` (the
  // real export), not inferred through the constructor: an unparameterized
  // `new Map(...)` falls back to `{}` when the entry-tuple inference fails,
  // which untypes `.help` below.
  const helpByName = new Map<string, CommandRequirement>(
    descriptor.requirements
      .filter((entry) => entry.ownership === 'caller')
      .map((entry): [string, CommandRequirement] => [entry.name, entry]),
  )
  const spec: Record<string, import('@deepseek-ai/dsh-tools').ParameterPropertySpec> = {}
  for (const [field, node] of Object.entries(rootProperties)) {
    // The session selector is transport-resolved (exec.agent.id here), never
    // a published tool parameter (ADR constraints 1–3).
    if (field === 'sessionId') continue
    const nodeType = typeof node.type === "string" ? node.type : undefined;
    const scalar = nodeType === 'string' ? { type: 'string' as const }
      : nodeType === 'integer' ? { type: 'integer' as const }
      : nodeType === 'number' ? { type: 'number' as const }
      : nodeType === 'boolean' ? { type: 'boolean' as const }
      : { type: 'json' as const }
    const help = helpByName.get(field)?.help
    const summary = scalar.type === 'json'
      ? compactPayloadSummary(Object.hasOwn(descriptor.payloadSchemas, field) ? descriptor.payloadSchemas[field] : node)
      : undefined
    const branchText = branches === undefined ? undefined : unionFieldRequirement(branches, field)
    const description = [help, branchText, summary === undefined ? undefined : `Payload: ${summary}.`]
      .filter((part): part is string => part !== undefined)
      .join(' — ')
    spec[field] = {
      ...scalar,
      ...(description === '' ? {} : { description }),
      ...(descriptor.required.includes(field) ? { required: true as const } : {}),
    }
  }
  return spec
}

/** One-line summary of a command envelope for the model-facing render. */
function envelopeSummary(commandId: string, envelope: CommandEnvelope): string {
  if (envelope.status === 'ok') return `${commandId}: ok (exit ${envelope.exitCode})`
  return `${commandId}: ${envelope.status} ${envelope.code} (exit ${envelope.exitCode}) — ${envelope.message}`
}

/**
 * The lossless-JSON value domain the dsh-tools seam accepts as a canonical
 * value (the `json` output node's value domain).
 */
type JsonValue = import('@deepseek-ai/dsh-util-values').JsonValue

/**
 * Project an envelope onto the tool's canonical value: the dsh-tools seam
 * requires lossless JSON, and a shared envelope may carry `undefined` members
 * (e.g. a refusal `details.actual` that is absent). The JSON round-trip is the
 * SAME projection every other transport applies when it serializes the
 * envelope (the CLI writes it, MCP returns it as structured content) — the
 * content is untouched, only the lossy-for-JSON members go.
 */
function toCanonicalValue(envelope: CommandEnvelope): JsonValue {
  return JSON.parse(JSON.stringify(envelope)) as JsonValue
}

function bindReceiptRefOf(envelope: CommandEnvelope): ExecutionSessionRef | undefined {
  if (envelope.status !== 'ok') return undefined
  const receipt = (envelope as { data?: unknown }).data
  const record = typeof receipt === 'object' && receipt !== null ? (receipt as Record<string, unknown>) : undefined
  const nested = record !== undefined && typeof record.steps === 'object' && record.steps !== null
    ? (record.steps as Record<string, unknown>).bind
    : undefined
  const candidate = (
    typeof nested === 'object' && nested !== null ? (nested as Record<string, unknown>).data : record?.data
  ) as ExecutionSessionRef | undefined
  if (typeof candidate !== 'object' || candidate === null) return undefined
  // The engine's own canonical-value validation (the same acceptance the wire
  // transport applies) — a drifted receipt is never adopted.
  try {
    encodeExecutionSessionRef(candidate)
  } catch {
    return undefined
  }
  return candidate
}

function bindWorkflowIdOf(input: Record<string, unknown>): string | undefined {
  if (typeof input.workflow === 'string' && input.workflow.trim() !== '') return input.workflow
  if (typeof input.resumeRef !== 'string') return undefined
  try {
    return decodeExecutionSessionRef(input.resumeRef).workflowId
  } catch {
    return undefined
  }
}

/**
 * The workspace the session's durable records are keyed to, when the store
 * answered `cwd-mismatch` — one extra engine read on the adoption's FAILURE
 * path only (the successful path never pays it). The recorded fact is what
 * makes "run the resume re-bind from the workspace the durable selection is
 * recorded under" a fact the caller can act on instead of a condition it
 * cannot see.
 */
function recordedCwdOf(harnessDir: string, sessionId: string, cwd: string): string | undefined {
  const read = readDshSessionBinding({ harnessDir }, sessionId, cwd)
  return read.kind === 'unavailable' && read.reason === 'cwd-mismatch' ? read.recordedCwd : undefined
}

/**
 * The stage of the POST-COMMIT adoption that refused. Both run only after the
 * shared `workflow resume` returned `ok`, so the engine seat is bound either way —
 * but the two failures have DIFFERENT recoveries and must never be conflated:
 * a refused resume rejects the very reference the resume re-bind would carry,
 * while a refused slot write leaves a resumable seat behind.
 */
export type AdoptionFailureStage = 'resume' | 'durable-slot'

/**
 * The facts a POST-COMMIT adoption refusal carries under `data`, so the
 * recovery it names is performable without the durable slot it could not
 * write. Every member is optional because each refusal knows a different
 * subset: the minted reference is absent when the bind envelope itself was
 * unreadable, and the control root is absent when the adoption could not
 * resolve one (a defensive branch no committed bind reaches).
 */
type AdoptionRefusalFacts = Readonly<{
  /** The engine-minted session reference, in the wire shape the bind accepts back as `resumeRef`. */
  ref?: ExecutionSessionRef
  workflowId?: string
  harness?: string
  /** The workspace the session's durable records are keyed to, when the store answered `cwd-mismatch`. */
  recordedCwd?: string
}>

/**
 * The dsh-side adoption refusal: the engine coordinator seat the bind
 * committed stays bound, the durable slot is NOT written, and the text names
 * the actual cause plus the recovery for the stage that failed (see
 * {@link adoptionRecoveryText}). A refusal built AFTER the commit additionally
 * states that the seat is bound (`committed`) and carries
 * {@link AdoptionRefusalFacts} under `data`, so the recovery it names is
 * performable without the slot it could not write. The extra members sit
 * beside the shared refusal shape — the shared `CommandEnvelope` contract and
 * every other command's refusals are untouched.
 */
function adoptionRefusal(
  code: string,
  message: string,
  recovery: string,
  facts?: AdoptionRefusalFacts,
): CommandEnvelope<never> {
  const refusal = refusalEnvelope({ command: resolvedNativeCommandId, status: 'refused', code, exitCode: 1, message, recovery })
  if (facts === undefined) return refusal
  const data = {
    ...(facts.ref === undefined ? {} : { resumeRef: encodeExecutionSessionRef(facts.ref) }),
    ...(facts.workflowId === undefined ? {} : { workflowId: facts.workflowId }),
    ...(facts.harness === undefined ? {} : { harness: facts.harness }),
    ...(facts.recordedCwd === undefined ? {} : { recordedCwd: facts.recordedCwd }),
  }
  return Object.assign(
    refusal as CommandEnvelope<never> & { committed?: true; data?: unknown },
    { committed: true as const, ...(Object.keys(data).length === 0 ? {} : { data }) },
  )
}

/**
 * The recovery of a POST-COMMIT adoption refusal, selected by the stage that
 * failed. Pure and exported for the stage regression: the two arms must not
 * advertise the same route.
 *
 * - `resume`: the engine refused its own minted reference (or the resumed
 *   reference did not match the caller). Re-running the same resume re-bind
 *   presents exactly that refused value, so it loops — the engine's own
 *   coordinator recovery (`mstar workflow resume --recover`, which replaces a recorded
 *   stopped/stale holder after operator attestation) is the way out.
 * - `durable-slot`: the engine resume succeeded and only the dsh slot write
 *   failed, so the resume re-bind re-adopts. When the store reported
 *   `cwd-mismatch`, the recovery names the RECORDED workspace (the durable key
 *   is the session id AND the workspace), as carried in `data.recordedCwd`.
 */
export function adoptionRecoveryText(
  stage: AdoptionFailureStage,
  causeCode: string,
  recordedCwd?: string,
): string {
  if (stage === 'resume') {
    return 'The engine coordinator seat from the bind stays BOUND, but the durable execution binding slot was NOT written: ' +
      `the engine refused to resume this session reference (${causeCode}), so the resume re-bind that re-adopts is not available. ` +
      'Recover the seat through the engine\'s own coordinator recovery: from a DISTINCT replacement coordinator session (never the ' +
      '--prior-session caller, whose self-recovery is refused) run `mstar workflow resume --recover --workflow <workflow-id> ' +
      '--prior-session <session-id> --reason <text> --attestation <path> --operation <id> --harness <path>` ' +
      '(both ids are carried in this refusal\'s `data.resumeRef`; use `--unowned=true` instead of `--prior-session` when the ' +
      'workflow records no coordinator row), then re-run the bind.'
  }
  const workspace = recordedCwd === undefined
    ? 'run from the session workspace the durable selection is recorded under'
    : `run from the RECORDED workspace carried in \`data.recordedCwd\` (${recordedCwd}) — the workspace this session's durable records are keyed to`
  return 'The engine coordinator seat from the bind stays BOUND and a plain re-execution bind is refused (a live ACTIVE holder is never replaced). ' +
    'Recovery: re-run the native bind as a resume carrying this refusal\'s `data.resumeRef` as `resumeRef`, with the SAME `harness` selection ' +
    `(\`data.harness\` names the control root the engine bound in) — ${workspace}. The resume re-adopts the binding slot.`
}

/**
 * The facts a PRE-SLOT post-commit refusal answers with: each arm is reached
 * only after the engine bind committed and before the durable slot write, so
 * every arm leaves the seat BOUND and must carry the facts its own recovery
 * names.
 */
export type PostCommitAdoptionFailure =
  | { kind: 'receipt-unrecognizable'; sessionId: string; workflowId?: string }
  | { kind: 'no-harness'; ref: ExecutionSessionRef }
  | { kind: 'foreign-reference'; ref: ExecutionSessionRef; sessionId: string }

/**
 * The three refusals of a committed bind that never reached the durable slot
 * write. Pure and exported for the refusal regression: a real engine mints a
 * readable reference naming the carrying session, so no fixture can produce
 * these arms — the selection itself is what the contract is pinned on.
 */
export function postCommitAdoptionRefusal(failure: PostCommitAdoptionFailure): CommandEnvelope<never> {
  if (failure.kind === 'receipt-unrecognizable') {
    const workflow = failure.workflowId ?? '<workflow-id>'
    return adoptionRefusal(
      'binding.receipt-unrecognizable',
      'the workflow resume envelope carried no recognizable execution session reference — the execution binding was NOT adopted',
      'The engine coordinator seat from the bind stays BOUND (a live ACTIVE holder is never replaced by a bind), but the durable execution binding slot was NOT written: ' +
        'this build could not read the minted reference back out of the bind receipt. ' +
        `Recover the seat through the engine's own coordinator recovery: from a DISTINCT replacement coordinator session (never the ` +
        `--prior-session caller, whose self-recovery is refused) run \`mstar workflow resume --recover --workflow ${workflow} ` +
        `--prior-session ${failure.sessionId} --reason <text> --attestation <path> --operation <id> --harness <path>\` ` +
        '(use `--unowned=true` instead of `--prior-session` when the workflow records no coordinator row), then re-run the bind.',
      { ...(failure.workflowId === undefined ? {} : { workflowId: failure.workflowId }) },
    )
  }
  if (failure.kind === 'no-harness') {
    // DEFENSIVE, not part of the normal contract: the shared admission refuses
    // a null root before committing, so a committed bind reaches this arm only
    // when the root facts changed between the bind and the adoption (the
    // variable removed, a `.mstar`/`.mstarc` declaration created or removed,
    // or the git worktree changed). It therefore must not tell the caller to
    // "re-run the bind" — that bind is refused — so it carries the minted
    // reference and names the engine's coordinator recovery instead.
    return adoptionRefusal(
      'binding.no-harness',
      'the carrying session has no resolved control root or workspace — the execution binding was NOT adopted',
      'The engine coordinator seat from the bind stays BOUND, but the durable execution binding slot was NOT written: this adoption could not resolve the control root the shared bind committed in. ' +
        `Recover the seat through the engine's own coordinator recovery: from a DISTINCT replacement coordinator session (never the ` +
        `--prior-session caller, whose self-recovery is refused) run \`mstar workflow resume --recover --workflow ${failure.ref.workflowId} ` +
        `--prior-session ${failure.ref.sessionId} --reason <text> --attestation <path> --operation <id> --harness <path>\` ` +
        '(use `--unowned=true` instead of `--prior-session` when the workflow records no coordinator row), then re-run the bind.',
      { ref: failure.ref, workflowId: failure.ref.workflowId },
    )
  }
  // The reference names a session other than the caller: adopting it would
  // bind another session's seat, and no re-bind can make it adoptable. It is
  // still a POST-COMMIT refusal — the engine bind committed — so it states
  // that fact with no `data`: nothing read here would make a recovery
  // performable.
  return adoptionRefusal(
    'binding.foreign-reference',
    `the bound session reference names ${failure.ref.sessionId}, not the carrying session ${failure.sessionId} — the execution binding was NOT adopted`,
    'Run the bind as the carrying session itself; a reference to another session is never adoptable.',
    {},
  )
}

/**
 * Task 3 (#527): persist the durable `executionBinding` slot after a native
 * `workflow resume` succeeds — the adoption the removed slash command performed,
 * kept on the native path. The binding order's durable-selection
 * rung and the workflow ledger's explicit route
 * (`resolveExecutionLedgerTarget`) read exactly this slot, so ledger
 * attribution works with no slash command.
 *
 * The validation set is the slash command's, unchanged:
 * the reference must name the carrying session, the ENGINE resume must
 * succeed BEFORE the slot write (a foreign, copied, stale-epoch or
 * scope-mismatched reference is refused and never adopted), and the write
 * goes through `adoptExecutionBinding` — the session's user selection is
 * preserved and the exclusion floor merges by max. The adoption target is the
 * root the SHARED ADMISSION bound in — `resolveProcessHarnessDir(cwd,
 * callHarness)`, the one resolution both `workflow resume` arms perform before
 * committing (the explicit per-call `harness` when non-blank, the
 * git-top-level/workspace probe otherwise) — never the plugin's own
 * workspace-only probe: the two answers can differ (a session whose cwd is a
 * subdirectory of the repository declaring the harness, or a linked worktree),
 * and the adoption must resume and persist its slot in the store the engine
 * actually wrote. An adoption failure returns a refused envelope carrying the
 * engine's own code/message verbatim plus the recovery for the stage that
 * see packages/dsh/src/gates/workflow-ledger.ts (resolveExecutionLedgerTarget)
 * failed; the command itself already committed engine-side.
 */
async function adoptNativeExecutionBinding(
  envelope: CommandEnvelope,
  input: Record<string, unknown>,
  exec: ToolExecution,
): Promise<CommandEnvelope> {
  // A refused (or usage) bind IS the engine's verdict — a stale epoch, a
  // foreign store, a scope mismatch, a missing coordinator seat — and the
  // "engine refusals surface verbatim" contract covers it: return the
  // incoming envelope unchanged BEFORE the bind-arm narrowing, so a refused
  // bind is never rewritten as a dsh-side adoption refusal.
  if (envelope.status !== 'ok') return envelope
  // Every `workflow resume` arm adopts: the short form mints the ref, the resume arm
  // echoes the caller's reference. The bind is identified by its own command
  // id, never by an input flag, so every lawful spelling adopts.
  // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
  if (envelope.command !== resolvedNativeCommandId) return envelope
  const mode = envelope.data !== null && typeof envelope.data === "object" ? (envelope.data as Record<string, unknown>).mode : undefined
  // recover/adopt are workflow.resume outcomes, not bind receipts: no slot is
  // adopted and the token-free envelope surfaces unchanged.
  // see packages/commands/src/families/execution-entries.ts
  if (mode === "recover" || mode === "adopt") return envelope
  // see packages/commands/src/families/execution-entries.ts (replayedTransition) — a retry replays the committed transition.
  const replay = replayedTransitionOf(envelope)
  if (replay !== undefined) return adoptReplayedBinding(envelope, input, exec)
  // `exec.agent.id` is guaranteed by `invocationContextOf` (it throws before
  // any admission without one); every refusal below names the holder it is
  // actually leaving bound.
  const sessionId = callerSessionIdOf(exec)
  const ref = bindReceiptRefOf(envelope)
  if (ref === undefined) {
    // POST-COMMIT: the workflow is still derivable from the bind input.
    return postCommitAdoptionRefusal({
      kind: 'receipt-unrecognizable',
      sessionId,
      workflowId: bindWorkflowIdOf(input),
    })
  }
  const cwd = sessionCwdOf(exec.agent)
  const callHarness = typeof input.harness === 'string' && input.harness.trim() !== '' ? input.harness : undefined
  let harnessDir: string | null = null
  try {
    harnessDir = cwd === undefined ? null : resolveProcessHarnessDir(cwd, callHarness)
  } catch {
    // The same resolution that could throw here (the linked-checkout Git
    // verdict) would have thrown in the shared admission instead of committing,
    // so reaching this is the defensive case below — answer the refusal that
    // carries the minted reference rather than escaping as a tool error.
    harnessDir = null
  }
  if (harnessDir === null || cwd === undefined) {
    return postCommitAdoptionRefusal({ kind: 'no-harness', ref })
  }
  // The reference names the carrying session — the same first check the slash
  // adoption made, before any engine round-trip.
  if (ref.sessionId !== sessionId) {
    return postCommitAdoptionRefusal({ kind: 'foreign-reference', ref, sessionId })
  }
  // Which post-commit step failed decides the recovery: the engine resume
  // rejecting the reference cannot be recovered by presenting that same
  // reference again.
  let stage: AdoptionFailureStage = 'resume'
  try {
    // The engine resume succeeds BEFORE the slot write: a copied store id, a
    // stale epoch or a scope mismatch refuses here and NOTHING is adopted.
    // The identity is built by the shared leaf module, which ATTESTS the leaf
    // fact from the same predicate the pre-admission check above reads — the
    // engine's `coordination.leaf-seat` receiver stays defense-in-depth.
    const resumed = await resumeExecutionSession(
      executionContextFor({ harnessDir }, coordinatorIdentityFor(sessionHeaderOf(exec), sessionId, ref.workflowId)),
      ref,
    )
    if (resumed.data.sessionId !== sessionId || resumed.data.workflowId !== ref.workflowId) {
      throw new Error('the resumed execution session did not match the carrying session')
    }
    stage = 'durable-slot'
    const adopted = adoptExecutionBinding(
      harnessDir,
      sessionId,
      cwd,
      { version: 1, harnessRoot: harnessDir, session: ref },
      { storeId: resumed.storeId, epoch: resumed.epoch },
    )
    if (!adopted) throw new Error('the execution binding store refused the adoption write')
    // The adoption receipt: the consumers (ledger attribution, the native
    // clear) resolve THIS root for the session instead of re-deriving the
    // workspace harness — the durable slot lives here, and nothing is ever
    // copied into the workspace root. Only a successful adoption records.
    // Awaited so `ok` means the receipt is durable, not only in memory; the
    // returned promise never rejects (the seam logs the cause), so a refused
    // durable write stays non-fatal and cannot fail the committed bind.
    await recordExecutionBindingRoot(sessionId, cwd, harnessDir)
  } catch (error) {
    // The engine's own refusal code/message surface verbatim. The seat the
    // bind committed stays bound and the durable slot is exactly what this
    // path failed to write, so the refusal must carry the minted reference —
    // otherwise its own recovery is unperformable. The recovery itself depends
    // on the stage (see `adoptionRecoveryText`).
    const { code, message } = refusalOf(error)
    // One extra engine read, on this failure path only, to learn the workspace
    // the durable records are keyed to when the store refused the pair: the
    // refusal's recovery can then name it instead of describing a condition
    // the caller cannot see.
    const recordedCwd = stage === 'durable-slot' ? recordedCwdOf(harnessDir, sessionId, cwd) : undefined
    return adoptionRefusal(code, message, adoptionRecoveryText(stage, code, recordedCwd), {
      ref,
      workflowId: ref.workflowId,
      harness: harnessDir,
      ...(recordedCwd === undefined ? {} : { recordedCwd }),
    })
  }
  return envelope
}

function replayedTransitionOf(envelope: CommandEnvelope): Record<string, unknown> | undefined {
  if (envelope.status !== 'ok') return undefined
  const data = (envelope as { data?: unknown }).data
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined
  const steps = record !== undefined && typeof record.steps === 'object' && record.steps !== null
    ? (record.steps as Record<string, unknown>)
    : undefined
  const replayed = steps?.replayedTransition
  return typeof replayed === 'object' && replayed !== null ? (replayed as Record<string, unknown>) : undefined
}

/**
 * A REPLAYED resume already bound the caller: the engine replayed a committed
 * transition instead of minting a second bind receipt, so success requires the
 * durable slot to already name this workflow and caller. A missing slot is not
 * a failure of this replay — retrying the same native bind WITHOUT `--reason`
 * reaches the ordinary bind-replay arm, which carries the real engine receipt
 * and adopts it.
 *
 * see packages/commands/src/families/execution-entries.ts (replayedTransition)
 */
async function adoptReplayedBinding(
  envelope: CommandEnvelope,
  input: Record<string, unknown>,
  exec: ToolExecution,
): Promise<CommandEnvelope> {
  const sessionId = callerSessionIdOf(exec)
  const cwd = sessionCwdOf(exec.agent)
  const callHarness = typeof input.harness === 'string' && input.harness.trim() !== '' ? input.harness : undefined
  let harnessDir: string | null = null
  try {
    harnessDir = cwd === undefined ? null : resolveProcessHarnessDir(cwd, callHarness)
  } catch {
    harnessDir = null
  }
  if (harnessDir === null || cwd === undefined) {
    return adoptionRefusal(
      'binding.replay-unresolved',
      'the resumed transition replayed, but this adoption could not resolve the control root — the execution binding was NOT adopted',
      'Retry the same native bind for this workflow WITHOUT --reason; the engine replays the bind receipt and the adoption writes the slot.',
      {},
    )
  }
  const existing = readDshSessionBinding({ harnessDir }, sessionId, cwd)
  if (existing.kind === 'unavailable') {
    return adoptionRefusal(
      'binding.replay-unresolved',
      'the resumed transition replayed, but the durable selection is recorded under another workspace — the execution binding was NOT adopted',
      `Retry the same native bind WITHOUT --reason from the RECORDED workspace \`data.recordedCwd\` (${existing.recordedCwd ?? '<recorded-workspace>'}); the engine replays the bind receipt and the adoption writes the slot.`,
      existing.recordedCwd === undefined ? {} : { recordedCwd: existing.recordedCwd },
    )
  }
  const expected = bindWorkflowIdOf(input) ?? replayedWorkflowIdOf(envelope)
  const slot = decodeStoredBinding(existing.binding?.executionBinding)
  if (slot !== undefined) {
    return expected !== undefined && slot.session.sessionId === sessionId && slot.session.workflowId === expected
      ? envelope
      : adoptionRefusal(
        'binding.replay-workflow-mismatch',
        `the replayed transition names ${expected ?? '<unresolved-workflow>'}, but the durable execution binding records ${slot.session.workflowId} for this session — the replay is not this binding`,
        'Retry the same native bind for the workflow this session adopted, or clear the durable binding first with mstar_execution_clear.',
        { ref: slot.session, ...(expected === undefined ? {} : { workflowId: expected }), harness: harnessDir },
      )
  }
  const workflow = expected ?? '<workflow-id>'
  return adoptionRefusal(
    'binding.replay-slot-absent',
    'the resumed transition replayed, but no durable execution binding is recorded for this session — the execution binding was NOT adopted',
    `Retry the same native bind for ${workflow} WITHOUT --reason: the engine replays the bind receipt, and that ordinary adoption writes the slot.`,
    { workflowId: workflow, harness: harnessDir },
  )
}

function replayedWorkflowIdOf(envelope: CommandEnvelope): string | undefined {
  const data = (envelope as { data?: unknown }).data
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined
  const candidate = record?.workflowId
  return typeof candidate === 'string' && candidate !== '' ? candidate : undefined
}

function decodeStoredBinding(raw: string | null | undefined): { session: ExecutionSessionRef } | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  try {
    const parsed = JSON.parse(raw) as { session?: ExecutionSessionRef }
    return parsed.session === undefined ? undefined : { session: parsed.session }
  } catch {
    return undefined
  }
}

/** Build the native tool for one shared command definition. */
function nativeCommandTool(
  definition: CommandDefinition,
  resolver: { forAgent(agent: unknown): string | null },
) {
  const descriptor = getCommandSchemas([definition])[0]!
  const commandId = definition.id
  const required = descriptor.required.length === 0 ? '' : ` Required inputs: ${descriptor.required.join(', ')}.`
  return defineTool({
    name: 'mstar_plan_bind',
    description:
      `${definition.description} Command id: ${commandId}.${required} ` +
      'Coordinator seat only: a known leaf seat is refused fail-closed before admission with the named leaf-seat refusal. ' +
      'The session id is host-derived from the calling agent identity (exec.agent.id); a model-supplied sessionId argument is ignored and identity is never model-choosable. ' +
      'Success means the engine coordinator row is bound AND this plugin\'s dsh-local executionBinding slot and in-process adoption receipt are written; a bind refused before admission rewrites neither record, while a post-commit adoption refusal (after the shared workflow.resume committed) leaves the committed engine coordinator row bound and names the bound holder, and engine refusals surface verbatim in the returned envelope (status refused/usage + message + recovery). ' +
      'Writes only the dsh-local executionBinding slot and adoption receipt (never the user\'s workflow selection, exclusion floor, or any file outside that store) and runs no shell. ' +
      'Result is one bounded command envelope (no lists, no pagination handle); confirm the bound coordinator with `mstar plan status --workflow <id> --plan <plan-id>`.',
    parameters: parameterSpecOf(descriptor),
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: envelopeSummary(commandId, value as CommandEnvelope) }],
    },
    presentCall: args => ({
      card: 'generic',
      title: `Command ${commandId}`,
      kind: 'other',
      rawInput: JSON.stringify(args)?.slice(0, 160) ?? '',
    }),
    // Every command here mutates the execution authority — exclusive (never
    // parallel with siblings), matching the read-only tools' registry default.
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (isLeafSeatHeader(sessionHeaderOf(exec))) {
        return toCanonicalValue(leafSeatRefusal(commandId))
      }
      const input = args as Record<string, unknown>
      // Identity is never model-supplied: strip the session selector before
      // admission so the shared admission resolves it from the injected
      // context (exec.agent.id) instead of an argument value.
      const { sessionId: _ignored, ...commandInput } = input
      const envelope = await executeCommand(commandId, commandInput, invocationContextOf(exec, resolver))
      // The durable adoption runs on every successful bind; a refused bind is
      // never rewritten.
      // see packages/dsh/src/gates/native-commands.ts (adoptNativeExecutionBinding)
      return toCanonicalValue(await adoptNativeExecutionBinding(envelope, commandInput, exec))
    },
  })
}

/**
 * The logical command id the native clear reports in its envelope. There is
 * no shared `execution.clear` command to map through a command tool — the
 * clear is a dsh-native tool wrapping the dsh-side binding internals, so its
 * envelope is assembled here with the same shape the shared commands answer.
 */
const EXECUTION_CLEAR_COMMAND = 'execution.clear'

/** The ok envelope of a completed clear (the shared commands' ok shape). */
function executionClearOk(): CommandEnvelope {
  return { version: 1, command: EXECUTION_CLEAR_COMMAND, status: 'ok', code: 'execution.clear.ok', exitCode: 0, data: null }
}

/**
 * The named no-harness refusal of the clear: the remaining case is a session
 * with no workspace at all, or one whose workspace declares no harness and
 * whose plugin config names none. The recovery names both routes that exist in
 * this build — a workspace that declares the control harness, and the plugin's
 * own `harnessDir` config (which wins over workspace probing).
 */
function executionClearNoHarness(): CommandEnvelope<never> {
  return refusalEnvelope({
    command: EXECUTION_CLEAR_COMMAND,
    status: 'refused',
    code: 'execution.clear.no-harness',
    exitCode: 1,
    message: 'the carrying session has no resolved harness dir or workspace — the execution binding could not be read for the clear',
    recovery: 'Open the session in the workspace that declares the control harness (.mstar/ or .mstarc), or point the plugin\'s `harnessDir` config at the control root that holds this session\'s binding, then re-run the clear.',
  })
}

/**
 * The named no-binding refusal of the clear. It is TRUE for both reachable
 * cases, which is why it names neither "nothing exists" nor a nonexistent
 * action:
 *
 * - the resolved root genuinely holds no clearable binding for this session;
 * - the session's binding was adopted into ANOTHER control root, which the
 *   workspace probe cannot reach (the durable key is the session id AND the
 *   session workspace, and the root is whatever the bind selected).
 *
 * The recovery names the route that exists for the second case: the plugin's
 * `harnessDir` config resolves the control root directly and therefore reaches
 * a store the workspace probe answers `null` for — while the session keeps the
 * workspace the durable row is keyed to. A session that never adopted a
 * cross-root binding is the no-action case the recovery also states.
 */
function executionClearNoBinding(): CommandEnvelope<never> {
  return refusalEnvelope({
    command: EXECUTION_CLEAR_COMMAND,
    status: 'refused',
    code: 'execution.clear.no-binding',
    exitCode: 1,
    message: 'no clearable execution binding is reachable from the control root resolved here',
    recovery: 'This clear resolves the control root of the carrying session\'s workspace (or the configured root), and a binding recorded in a DIFFERENT control root is not reachable from it by workspace resolution. ' +
      'Point the plugin\'s `harnessDir` config at that control root — the durable key is the session id AND the session workspace, which this session keeps — then re-run the clear. ' +
      'If no cross-root binding was ever adopted, there is nothing to clear and no action is needed.',
  })
}

/**
 * The native `mstar_execution_clear` tool: the reachability for
 * `clearExecutionBinding` after the removal of the slash command whose `clear`
 * arm was its only caller. It wraps `clearExecutionSessionBinding` (the readable
 * record guard, the nothing-to-clear guard, and the observed-generation
 * `selectedGeneration` read) with the identity from `exec.agent.id` — the
 * parameter face is EMPTY, so identity is never model-choosable. The resolved
 * root is the session's SELECTED harness (the bind adoption's receipt) when one
 * exists, the workspace harness otherwise.
 */
function executionClearTool(
  resolver: { forAgent(agent: unknown): string | null },
) {
  return defineTool({
    name: 'mstar_execution_clear',
    description:
      "Clear the calling session's own durable mstar execution binding — the `executionBinding` slot a successful workflow resume recorded in this session's control-root store. " +
      'Coordinator seat only: a known leaf seat is refused fail-closed before any store read with the named leaf-seat refusal. ' +
      'The session id comes from the calling agent identity (exec.agent.id) — there are no parameters and identity is never model-choosable. ' +
      'Success returns the single envelope execution.clear.ok with data null. ' +
      "Refusals are structured envelopes with codes execution.clear.no-harness, execution.clear.no-binding, and execution.clear.store-refused (the last carrying data.recordedCwd on a workspace mismatch); an unreadable or refused binding record is never a silent no-op. " +
      "Clears only the calling session's own executionBinding slot and drops its adoption receipt; the user's workflow selection and exclusion floor are preserved, and it never writes anywhere else. " +
      'The result is one bounded command envelope (no lists, no pagination handle).',
    parameters: {},
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: envelopeSummary(EXECUTION_CLEAR_COMMAND, value as CommandEnvelope) }],
    },
    presentCall: args => ({
      card: 'generic',
      title: `Command ${EXECUTION_CLEAR_COMMAND}`,
      kind: 'other',
      rawInput: JSON.stringify(args)?.slice(0, 160) ?? '',
    }),
    // Mutates the execution authority's binding slot — exclusive.
    isConcurrencySafe: () => false,
    async execute(_args, exec) {
      // The fail-closed leaf guard: a leaf seat holds no execution binding and
      // can never hold one — refuse before reading the store. `_args` is never
      // read: the only identity this tool acts on is `exec.agent.id`, so a
      // model-supplied `sessionId` (or any other argument) has no effect.
      if (isLeafSeatHeader(sessionHeaderOf(exec))) {
        return toCanonicalValue(leafSeatRefusal(EXECUTION_CLEAR_COMMAND))
      }
      const cwd = sessionCwdOf(exec.agent)
      if (cwd === undefined) {
        return toCanonicalValue(executionClearNoHarness())
      }
      // The clear resolves the session's SELECTED harness (the root the bind
      // adoption recorded) BEFORE any workspace probe: a bind naming another
      // control root recorded that root for this session, and clearing it must
      // act on THAT root. Probing the workspace first refuses `no-harness` for a
      // session that validly bound from a workspace declaring no harness — and
      // no other clear route reaches that slot. The workspace harness only backs
      // a session that never selected an explicit root.
      const sessionId = callerSessionIdOf(exec)
      const harnessDir = executionBindingRootOf(sessionId, cwd) ?? resolver.forAgent(exec.agent)
      if (harnessDir === null) {
        return toCanonicalValue(executionClearNoHarness())
      }
      const outcome = await clearExecutionSessionBinding(harnessDir, sessionId, cwd)
      if (outcome.kind === 'cleared') {
        // Drop the adoption receipt: the slot is gone, so a later clear resolves
        // the workspace root instead of re-resolving a cleared slot — it answers
        // `no-binding` when the workspace declares a harness there, and the
        // named no-harness refusal otherwise.
        clearExecutionBindingRoot(sessionId, cwd)
        return toCanonicalValue(executionClearOk())
      }
      if (outcome.kind === 'no-binding') return toCanonicalValue(executionClearNoBinding())
      // The store refused the durable record. When the cause is a workspace
      // mismatch the read already knows the RECORDED workspace, so this
      // failure path spends one extra engine read to carry it: "the record must
      // be readable for this session and its exact cwd" was a key the caller
      // could not see. Every other store refusal keeps its unchanged text.
      const recordedCwd = outcome.reason === 'cwd-mismatch' ? recordedCwdOf(harnessDir, sessionId, cwd) : undefined
      const refused = refusalEnvelope({
        command: EXECUTION_CLEAR_COMMAND,
        status: 'refused',
        code: 'execution.clear.store-refused',
        exitCode: 1,
        message: `no clearable execution binding (${outcome.reason})`,
        recovery: recordedCwd === undefined
          ? 'Resolve the store refusal named in the message (the durable binding record must be readable and writable for this session and its exact cwd), then re-run the clear.'
          : `This session's durable records are keyed to the workspace carried in \`data.recordedCwd\` (${recordedCwd}), not the workspace this clear runs from — the durable key is the session id AND the session workspace. Run the clear from that workspace (reopen the session there), or from a session whose workspace is that one, then re-run the clear.`,
      })
      return toCanonicalValue(recordedCwd === undefined
        ? refused
        : Object.assign(refused as CommandEnvelope<never> & { data?: unknown }, { data: { recordedCwd } }))
    },
  })
}

/** Max rows per list per call; `page.nextOffset` is the retrieval handle. see docs/specs/tooling/tool-admission.md */
export const AUDIT_VALIDATE_PAGE_SIZE = 25

/** One violation row of `auditValidateTool`'s output schema — its only consumer, and not a public surface. */
const AUDIT_VALIDATE_VIOLATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    severity: { type: 'string', required: true, enum: ['critical', 'high', 'medium', 'low', 'nit'] },
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
    fix: { type: 'string' },
  },
} as const

const AUDIT_VALIDATE_REFUSED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
    recovery: { type: 'string', required: true },
  },
} as const

/** Build one audit validate refusal result. see packages/dsh/src/gates/native-commands.ts (auditValidateTool) */
function auditValidateRefusal(code: string, message: string, recovery: string) {
  return {
    ok: false,
    violations: [],
    secrets: [],
    counts: { violations: 0, secrets: 0 },
    page: { list: null, offset: 0, nextOffset: null },
    refused: { code, message, recovery },
  }
}

function auditValidateTool() {
  return defineTool({
    name: 'mstar_audit_validate',
    description:
      'Validate a review report at a review report file path (typically under `{REVIEW_DIR}`; path containment is not enforced by this tool): the credential scan of mstar-audit Hard ' +
      'Rule 4 (redactSecrets) — no CLI equivalent, the validator behind `mstar audit report`; the mstar_audit MCP family publishes no report validator. ' +
      'Read-only: available to any calling seat and never writes files, stores, or control-root state; it takes no session identity. ' +
      `Result: ok, full counts {violations, secrets} before truncation, and bounded pages of up to ${AUDIT_VALIDATE_PAGE_SIZE} rows per list per call; ` +
      'omit list for the first page of both lists, or pass list: "violations" | "secrets" with offset to page one list independently. ' +
      'page.nextOffset is the retrieval handle: call again with the same report_path and list (or omit list to continue both) with offset = page.nextOffset until page.nextOffset is null. ' +
      'secrets rows carry only {line, type} and secret values are never reproduced. ' +
      'Refusal: a missing report returns ok false with refused.code audit.validate.report-missing, an unreadable report returns refused.code audit.validate.report-unreadable (each with message and recovery), never a thrown error.',
    parameters: {
      report_path: {
        type: 'string',
        required: true,
        description: 'Path to one review report file (typically under `{REVIEW_DIR}`; containment is not enforced by this tool).',
      },
      list: {
        type: 'string',
        enum: ['violations', 'secrets'],
        description: 'Which list to page; omit to return the first page of both lists.',
      },
      offset: {
        type: 'integer',
        description: 'Zero-based row offset for the requested list (default 0); pass page.nextOffset to fetch the next page.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          violations: { type: 'array', required: true, items: AUDIT_VALIDATE_VIOLATION_SCHEMA },
          secrets: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                line: { type: 'integer', required: true },
                type: { type: 'string', required: true },
              },
            },
          },
          counts: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              violations: { type: 'integer', required: true },
              secrets: { type: 'integer', required: true },
            },
          },
          page: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              list: {
                required: true,
                oneOf: [{ type: 'string', enum: ['violations', 'secrets'] }, { type: 'null' }],
              },
              offset: { type: 'integer', required: true },
              nextOffset: {
                required: true,
                oneOf: [{ type: 'integer' }, { type: 'null' }],
              },
            },
          },
          refused: {
            required: true,
            oneOf: [AUDIT_VALIDATE_REFUSED_SCHEMA, { type: 'null' }],
          },
        },
      },
      render: (_args, value) => {
        if (value.refused !== null) {
          return [{ type: 'text', text: `audit validate: REFUSED ${value.refused.code}` }]
        }
        const findings = value.counts.secrets
        return [{
          type: 'text',
          text: `audit validate: ${value.ok ? 'PASS' : 'FAIL'} (${findings} secret finding${findings === 1 ? '' : 's'}; page ${value.page.offset}.., nextOffset ${value.page.nextOffset ?? 'null'})`,
        }]
      },
    },
    presentCall: args => ({ card: 'generic', title: 'Validate review report', kind: 'other', rawInput: args.report_path }),
    // Read-only evaluation — exclusive anyway (registry default).
    isConcurrencySafe: () => false,
    async execute(args) {
      const abs = resolve(args.report_path)
      if (!existsSync(abs)) {
        return auditValidateRefusal(
          'audit.validate.report-missing',
          `report file not found: ${abs}`,
          'Confirm report_path is an absolute path to an existing review report; resolve {REVIEW_DIR} with `mstar harness paths`.',
        )
      }
      let text: string
      try {
        text = readFileSync(abs, 'utf8')
      } catch (error) {
        const reason = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : 'read failed')
        return auditValidateRefusal(
          'audit.validate.report-unreadable',
          `report file unreadable (${reason}): ${abs}`,
          'Confirm report_path names a readable regular file, not a directory or permission-denied path; resolve {REVIEW_DIR} with `mstar harness paths`.',
        )
      }
      // Shared gate validator; secret findings carry line + type only. see packages/dsh/src/gates/seams.ts (validateAuditDoc)
      const result = validateAuditDoc(text, abs)
      const violations = result.violations.map(iterationViolationView)
      const secrets = result.findings
      const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) && args.offset > 0 ? Math.floor(args.offset) : 0
      const pageOf = <T>(rows: readonly T[]) => {
        const end = offset + AUDIT_VALIDATE_PAGE_SIZE
        return { rows: rows.slice(offset, end), nextOffset: end < rows.length ? end : null }
      }
      const requested = args.list ?? null
      const violationsPage = requested === 'secrets' ? { rows: [], nextOffset: null } : pageOf(violations)
      const secretsPage = requested === 'violations' ? { rows: [], nextOffset: null } : pageOf(secrets)
      const nextOffset = requested === 'violations'
        ? violationsPage.nextOffset
        : requested === 'secrets'
          ? secretsPage.nextOffset
          : violationsPage.nextOffset ?? secretsPage.nextOffset
      return {
        ok: result.ok,
        violations: violationsPage.rows,
        secrets: secretsPage.rows,
        counts: { violations: violations.length, secrets: secrets.length },
        page: { list: requested, offset, nextOffset },
        refused: null,
      }
    },
  })
}

/**
 * Register the native tool surface. The registrations are deferred with
 * `ctx.inject(['tools'], …)` (the optional-unit pattern, as in every tool
 * module) and each registration's disposer is returned as the inject teardown,
 * so an HMR reload of the plugin fiber unregisters the tools cleanly (a
 * post-dispose lookup finds none).
 *
 * The surface is exactly three tools (see the module header for the rule):
 * `mstar_plan_bind` (the durable-slot producer), `mstar_audit_validate` (no MCP
 * twin) and `mstar_execution_clear` (no shared command).
 * @param ctx - registrant context carrying the tool registry.
 * @param resolver - the per-workspace `{HARNESS_DIR}` resolver (the control
 * root resolves per the calling session's workspace — never the process cwd).
 */
/** The slot prefers its successor; a missing definition publishes this named refusal. see packages/commands/src/families/execution-entries.ts */
export function nativeMissingDefinitionRefusal(): CommandEnvelope<never> {
  return refusalEnvelope({
    command: 'mstar_plan_bind',
    status: 'refused',
    code: 'native.definition-missing',
    exitCode: 1,
    message: `the native mstar_plan_bind slot found no ${NATIVE_COMMAND_ID} definition in this build`,
    recovery: 'Upgrade the dsh plugin with its CLI so the published native command definition is present, then retry the bind.',
  })
}

export function resolveNativeCommandDefinition(definitions: readonly CommandDefinition[]): CommandDefinition {
  const definition = definitions.find((candidate: CommandDefinition) => candidate.id === NATIVE_COMMAND_ID)
  if (definition !== undefined) return definition
  throw new Error(
    `no shared command definition for the native mstar_plan_bind slot: expected ${NATIVE_COMMAND_ID}; ` +
      'restore the published definition or upgrade the dsh plugin with its CLI.',
  )
}

export function registerNativeCommandTools(ctx: Context, resolver: { forAgent(agent: unknown): string | null }): void {
  ctx.inject(['tools'], (toolsCtx) => {
    let definition: CommandDefinition | undefined
    try {
      definition = resolveNativeCommandDefinition(getCommandDefinitions())
      resolvedNativeCommandId = definition.id
    } catch {
      // A missing native definition keeps the tool present as a NAMED refusal;
      // the other native tools still register.
      // see packages/commands/src/coordinator-seat.ts
      definition = undefined
    }
    const disposers: Array<() => void> = [
      ...(definition === undefined
        ? [toolsCtx.tools.register(defineTool({
            name: 'mstar_plan_bind',
            description: 'The native mstar_plan_bind slot has no published command definition in this build; every call returns the named native.definition-missing refusal.',
            parameters: {},
            output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: envelopeSummary('mstar_plan_bind', value as CommandEnvelope) }] },
            presentCall: () => ({ card: 'generic', title: 'Command mstar_plan_bind', kind: 'other', rawInput: '{}' }),
            isConcurrencySafe: () => false,
            async execute() { return toCanonicalValue(nativeMissingDefinitionRefusal()) },
          }))]
        : [toolsCtx.tools.register(nativeCommandTool(definition, resolver))]),
      toolsCtx.tools.register(auditValidateTool()),
      toolsCtx.tools.register(executionClearTool(resolver)),
    ]
    return () => {
      for (const dispose of disposers.splice(0)) dispose()
    }
  })
}

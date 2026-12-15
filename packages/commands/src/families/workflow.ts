import { z } from "zod";
import { PLAN_PARALLELISM_VALUES, WORKFLOW_COMPOUND_OUTCOMES, WORKFLOW_DELIVERY_KINDS, WORKFLOW_OPERATION_CHECKOUT_PURPOSES, WORKFLOW_OPERATION_CHECKOUT_STATES } from "@mstar-harness/engine/kernel";
import type { WorkflowCompoundOutcome, WorkflowDeliveryEvidence } from "@mstar-harness/engine/kernel";
import { activationAttestationDocumentConstraints } from "../activation-attestation.js";
import { commandEnvelopeSchema } from "../envelope.js";
import { SESSION_REF_SUPPLIES, TOKEN_SUPPLIES } from "../identity-supplies.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";

export const transitions = [
  { id: "iteration.next.phase", name: "phase", effect: "write" as const },
  { id: "workflow.lifecycle.transition", name: "lifecycle", effect: "write" as const },
  { id: "worktree.register.delivery", name: "delivery-worktree", effect: "write" as const },
  { id: "worktree.register.checkout", name: "checkout", effect: "write" as const },
];

/**
 * The recorded coordinator row a reopen left unusable: adoption revokes the
 * former holder WITHOUT deleting its row, and neither the ordinary bind nor the
 * creator fence can install a later caller — only the recovery naming it can.
 * see packages/engine/src/domains/workflow/execution-store.ts (bindExecutionSession, adoptTerminalWorkflow)
 */

// see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation): the step is the one the resulting lifecycle reaches

export const IDENTITY_RECOVERY =
  "launch `mstar session run --workflow <id> --role coordinator -- <argv>` for a minted identity, or pass an explicit acquired `--session-id`; a launch does not bind, so first establish the binding with `mstar workflow resume --workflow <id>`";
export const attestationRules = activationAttestationDocumentConstraints
  .map(({ path: rulePath, rule }) => `${rulePath}: ${rule}`)
  .join(" ");




export const workflowExecutionPolicySchema = z.object({
  plan_parallelism: z.enum(PLAN_PARALLELISM_VALUES).optional().describe("Concurrency contract: serial or parallel. Any other value is refused."),
  worktree_mode: z.unknown().optional().describe("Accepted-but-opaque worktree mode value; copied into the policy block unchanged."),
  push_policy: z.unknown().optional().describe("Accepted-but-opaque push policy value; copied into the policy block unchanged."),
}).passthrough();

export function schema() {
  return z.object({
    workflow: z.string().min(1).optional(), harness: z.string().optional(), planId: z.string().min(1).optional(),
    planTitle: z.string().min(1).optional(), planFile: z.string().min(1).optional(), deliveryKind: z.enum(WORKFLOW_DELIVERY_KINDS).optional(),
    project: z.union([z.string().min(1), z.array(z.string().min(1))]).optional(), branchWork: z.string().min(1).optional(), branchSource: z.string().min(1).optional(), branchTarget: z.string().min(1).optional(),
    completionPolicy: z.string().min(1).optional(), startedAt: z.string().min(1).optional(), expect: z.string().min(1).optional(),
    operation: z.string().min(1).optional(), file: z.string().min(1).optional(),
    sessionRef: z.string().min(1).optional(), sessionId: z.string().min(1).optional(), priorSession: z.string().min(1).optional(),
    reason: z.string().min(1).optional(), stopped: z.array(z.string()).optional(), attestation: z.string().min(1).optional(),
    operationId: z.string().min(1).optional(), authorizationRef: z.string().min(1).optional(), input: z.unknown().optional(),
    phase: z.string().min(1).optional(), status: z.string().min(1).optional(), path: z.string().min(1).optional(),
    purpose: z.enum(WORKFLOW_OPERATION_CHECKOUT_PURPOSES).optional(),
    compass: z.string().min(1).optional(), policy: z.unknown().optional(), json: z.boolean().optional(),
    row: z.array(z.unknown()).optional(), branchBase: z.string().min(1).optional(),
    headRef: z.string().min(1).optional(), headSha: z.string().min(1).optional(), acceptRewritten: z.boolean().optional(),
    branchTargetIteration: z.string().min(1).optional(), compassRef: z.string().min(1).optional(),
  });
}

export function makeDefinition(
  id: string,
  description: string,
  effect: "read" | "write",
  keys: readonly string[],
  execute: (input: z.infer<ReturnType<typeof schema>>, context: InvocationContext) => Promise<CommandEnvelope<unknown>>,
  contextOptions: readonly { key: string; context: "sessionId" }[] = [],
  optionHelp: Readonly<Record<string, string>> = {},
  payloadOverride: Readonly<Record<string, z.ZodType>> = {},
): CommandDefinition {
  const input = schema().pick(Object.fromEntries(keys.map((key) => [key, true])) as never);
  const optionNames = [...keys, ...contextOptions.map(({ key }) => key)];
  return {
    id,
    ...(id === "plan.run.register" ? {
      requirements: [
        { name: "workflow", ownership: "caller" as const, route: "cli" as const, required: true },
        { name: "planId", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must equal the plan_id declared in the selected plan document front matter (canonical form: plan_id: <id> inside the front matter fence)" },
        { name: "planTitle", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must equal the selected plan document's H1 title" },
        { name: "planFile", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must identify the selected plan document under the canonical plans directory" },
        { name: "deliveryKind", ownership: "caller" as const, route: "cli" as const, required: true, constraint: `must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` },
        { name: "expect", ownership: "caller" as const, route: "cli" as const, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route: "cli" as const, required: false, constraint: "optional pinned replay id" },
        { name: "workflow", ownership: "caller" as const, route: "mcp" as const, required: true },
        { name: "planId", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must equal the plan_id declared in the selected plan document front matter (canonical form: plan_id: <id> inside the front matter fence)" },
        { name: "planTitle", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must equal the selected plan document's H1 title" },
        { name: "planFile", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must identify the selected plan document under the canonical plans directory" },
        { name: "deliveryKind", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: `must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` },
        { name: "expect", ownership: "caller" as const, route: "mcp" as const, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route: "mcp" as const, required: false, constraint: "optional pinned replay id" },
      ],
    } : {}),
    ...(id === "iteration.run.register" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "expect", ownership: "caller" as const, route, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned replay id" },
      ]),
    } : {}),
    ...(id === "workflow.evidence" ? {
      requirements: [
        { name: "workflow", ownership: "caller" as const, route: "cli" as const, required: true },
        { name: "file", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "absolute path to UTF-8 JSON file containing delivery evidence" },
        { name: "workflow", ownership: "caller" as const, route: "mcp" as const, required: true },
        { name: "file", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "absolute path to UTF-8 JSON file containing delivery evidence" },
        ...(["cli", "mcp"] as const).flatMap((route) => [
          { name: "sessionRef", ownership: "caller" as const, route, required: false, tokenKind: "workflow" as const, constraint: "when supplied, exec-session-v1 coordinator reference for this workflow; ACTIVE writes always require the acquired current operator identity" },
          { name: "expect", ownership: "caller" as const, route, required: false, constraint: "optional CAS: the ACTIVE workflow token on the running route; a positive header revision on the terminal delivery repair (`--reason`). Omit it to let the engine derive the locked revision" },
          { name: "operation", ownership: "caller" as const, route, required: false, constraint: "ACTIVE write replay id; omitted creates one fresh id for this invocation; explicit values are preserved" },
          { name: "reason", ownership: "caller" as const, route, required: false, constraint: "required to repair a completed terminal workflow's missing development delivery block; selects that narrow route and records the operator decision. Omitted for the ordinary ACTIVE evidence route" },
        ]),
      ],
    } : {}),
    ...(id === "workflow.resume.adopt" ? {
      requirements: [
        ...(["expect", "operation"] as const).flatMap((name) => [
          {
            name,
            ownership: "caller" as const,
            route: "cli" as const,
            required: false,
            // The explicit entry overrides the route-derived `expect` hint, so
            // it is also the entry that must publish the CAS token kind.
            ...(name === "expect" ? { tokenKind: "revision" as const } : {}),
            constraint: name === "expect"
              ? "optional positive header revision CAS; when omitted, the current addressed revision is derived inside the adoption transaction"
              : "optional replay identifier; when omitted, one operation id is generated for this invocation",
          },
          {
            name,
            ownership: "caller" as const,
            route: "mcp" as const,
            required: false,
            ...(name === "expect" ? { tokenKind: "revision" as const } : {}),
            constraint: name === "expect"
              ? "optional positive header revision CAS; when omitted, the current addressed revision is derived inside the adoption transaction"
              : "optional replay identifier; when omitted, one operation id is generated for this invocation",
          },
        ]),
        {
          name: "attestation",
          ownership: "caller" as const,
          route: "cli" as const,
          required: false,
          constraint: `optional explicit override: when omitted the engine generates the settlement document from the addressed ACTIVE holder rows and records it. A supplied document is an absolute JSON file path whose stoppedSessions must name every exact target as stopped/reloaded. The engine refuses undeclared/credential-bearing fields and self-settlement. ${attestationRules}`,
        },
        {
          name: "attestation",
          ownership: "caller" as const,
          route: "mcp" as const,
          required: false,
          constraint: `optional explicit override: the same absolute JSON path string (same-host paths remain usable), replacing the generated document 1:1. The structure is adoptionAttestation in the command schema, and engine-semantic constraints are: ${attestationRules}`,
        },
      ],
    } : {}),
    ...(id === "workflow.resume.reopen" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        {
          name: "expect",
          ownership: "caller" as const,
          route,
          required: false,
          tokenKind: "workflow" as const,
          constraint:
            "checked CAS on the closed header's current terminal token; `mstar status validate` publishes that header as an identity row " +
            "(id, status, revision) only, and when omitted this verb reads the token itself and passes it explicitly, so the transition " +
            "is always CAS-guarded",
        },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional replay id; omitted creates one fresh id for this invocation" },
        { name: "reason", ownership: "caller" as const, route, required: true, constraint: "recorded with the transition: the operator-facing justification, never generated from the request" },
        {
          name: "attestation",
          ownership: "caller" as const,
          route,
          required: false,
          constraint:
            "optional explicit override: an absolute JSON path to the operator's recovery-scope document (version, attestedAt, " +
            "operator.actor, operator.authorizationRef and a stoppedSessions array, possibly empty; consumers is optional and ignored). " +
            "When omitted the reopen generates the document from its own recorded facts (operator = the calling session, " +
            "authorizationRef = the replay id, empty stops because nothing is revoked). A supplied document is SELF-REPORTED " +
            "operator authorization — structure is validated, host liveness is not",
        },
      ]),
    } : {}),
    ...(id === "worktree.register.checkout" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "workflow", ownership: "caller" as const, route, required: true },
        {
          name: "path",
          ownership: "caller" as const,
          route,
          required: true,
          constraint: "absolute path of one linked checkout of this repository; the verb reads its HEAD and branch itself",
        },
        {
          name: "purpose",
          ownership: "caller" as const,
          route,
          required: false,
          constraint: `required for a first record at that path and derived from the recorded purpose afterwards; one of ${WORKFLOW_OPERATION_CHECKOUT_PURPOSES.join(" | ")}`,
        },
        {
          name: "status",
          ownership: "caller" as const,
          route,
          required: false,
          constraint: `optional disposition: one of ${WORKFLOW_OPERATION_CHECKOUT_STATES.join(" | ")}; absent means active. \`released\` requires an existing record at that path`,
        },
        {
          name: "reason",
          ownership: "caller" as const,
          route,
          required: true,
          constraint: "the coordinator-facing justification of the record, refresh or release; never generated from the request",
        },
        {
          name: "expect",
          ownership: "caller" as const,
          route,
          required: false,
          tokenKind: "workflow" as const,
          constraint: "optional checked CAS constraint on the current workflow token",
        },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned replay id" },
      ]),
    } : {}),
    ...(id === "workflow.cleanup.discard" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        {
          name: "expect",
          ownership: "caller" as const,
          route,
          required: false,
          tokenKind: "revision" as const,
          constraint:
            "optional positive terminal header revision CAS; `mstar status validate` lists that closed header as an identity row " +
            "(id, status, revision), and when omitted the engine derives the current addressed revision inside the discard transaction",
        },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional replay identifier; when omitted, one operation id is generated for this invocation" },
        { name: "reason", ownership: "caller" as const, route, required: true, constraint: "recorded with the discard: the operator-facing justification for the irreversible delete, never generated from the request" },
      ]),
    } : {}),
    cli: {
      path: id.split("."),
      aliases: [],
      arguments: [],
      options: optionNames.map((key) => {
        const field = input.shape[key as keyof typeof input.shape];
        const variadic = key === "stopped" || field instanceof z.ZodArray || (field instanceof z.ZodOptional && field.unwrap() instanceof z.ZodArray) ||
          // Only `iteration.register` takes a repeatable `--project` (C4); the
          // plan registration keeps its single-value flag.
          (id === "iteration.run.register" && key === "project");
        const boolean = field instanceof z.ZodBoolean || (field instanceof z.ZodOptional && field.unwrap() instanceof z.ZodBoolean);
        const flag = `--${key.replace(/[A-Z]/g, (x) => `-${x.toLowerCase()}`)}`;
        return {
          key,
          flags: boolean ? flag : `${flag} <value${variadic ? "..." : ""}>`,
          required: false,
          ...(variadic ? { variadic: true } : {}),
          ...(optionHelp[key] === undefined ? {} : { help: optionHelp[key] }),
          ...(contextOptions.find((option) => option.key === key) ?? {}),
        };
      }),
    },
    input,
    payloads: Object.fromEntries([
      ...keys.flatMap((key): [string, { schema: z.ZodType }][] => {
        if (key === "row") return [[key, { schema: z.array(z.unknown()) }]];
        const override = payloadOverride[key];
        return override === undefined ? [] : [[key, { schema: override }]];
      }),
      // An independent payload key whose option counterpart is a path (the
      // adapter reads the document), never an inline JSON field.
      ...Object.entries(payloadOverride)
        .filter(([key]) => !keys.includes(key))
        .map(([key, schema]): [string, { schema: z.ZodType }] => [key, { schema }]),
    ]),
    output: commandEnvelopeSchema,
    effects: [effect],
    description,
    execute,
  };
}

/**
 * Structural discovery shape for the engine-owned WorkflowDeliveryEvidence.
 * `mutateExecutionWorkflow` validates delivery evidence; the
 * `WorkflowDeliveryEvidence` type and deliveryEvidenceViolations are the
 * contract authorities for members, partial updates, lifecycle kind and the
 * merge/fulfilment invariants.
 */
export const nonBlankEvidenceText = z.string().regex(/\S/, "must be non-empty");
export const nonSkippedCompoundOutcomes = WORKFLOW_COMPOUND_OUTCOMES.filter(
  (outcome): outcome is Exclude<WorkflowCompoundOutcome, "skipped"> => outcome !== "skipped",
) as [Exclude<WorkflowCompoundOutcome, "skipped">, ...Exclude<WorkflowCompoundOutcome, "skipped">[]];
export const compoundEvidenceSchema = z.union([
  z.object({ outcome: z.literal("skipped"), reason: nonBlankEvidenceText }).strict(),
  z.object({ outcome: z.enum(nonSkippedCompoundOutcomes), reason: nonBlankEvidenceText.optional() }).strict(),
]);
export const mergeEvidenceSchema = z.union([
  z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/) }).strict(),
  z.object({ commits: z.array(z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)).min(1) }).strict(),
]);
export const deliveryEvidenceFields = {
  compound: compoundEvidenceSchema.optional(),
  merge: mergeEvidenceSchema.optional(),
};
export const deliveryCloseSchema = z.object({
  base_sha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
  result_sha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
  layer_ref: z.string().regex(/\S/),
}).strict();
export const deliveryEvidenceSchema: z.ZodType<WorkflowDeliveryEvidence> = z.union([
  z.object({ ...deliveryEvidenceFields, compound: compoundEvidenceSchema }).strict(),
  z.object({ ...deliveryEvidenceFields, merge: mergeEvidenceSchema }).strict(),
  z.object({ delivery_close: deliveryCloseSchema }).strict(),
]);

/**
 * Non-blocking advisory for a `development` registration whose anchors cannot
 * describe a delivery: `work === target` names no delivery PR, and
 * `base === work` makes the delivery branch the source of its own change. The
 * registration still succeeds - the warning rides in the ok envelope's
 * `data.warnings` and never refuses.
 *
 * Both conditions are symmetric while the repair is not: either anchor may be
 * the mis-recorded one, and `delivery-anchors` accepts a re-recorded anchor
 * that is already correct. Each arm therefore names both corrections, so no
 * accepted repair leaves the collision in place.
 *
 * One triple can trip both arms (`base === work === target`), and each match is
 * its own sentence: reporting only the first would leave the second collision
 * unmentioned on the registration that recorded both.
 */

export type WorkflowInput = z.infer<ReturnType<typeof schema>>;

/** see docs/specs/architecture/agent-navigation.md — Delegates one verb to the execution half; the catalog itself stays engine-free. */
function run(id: string) {
  return (input: WorkflowInput, context: InvocationContext): Promise<CommandEnvelope> =>
    import("./workflow.impl.js").then((module) => module.executeWorkflow(id, input, context));
}

export function getWorkflowCommandDefinitions(): readonly CommandDefinition[] {
  const defs: CommandDefinition[] = [
    makeDefinition("workflow.evidence", "Record delivery evidence through the ACTIVE coordinator operation. `--file` is a pathname (never inline JSON): it must be absolute and name a UTF-8 JSON file containing a non-empty object with at least one member. For `development`, members are any subset of compound {outcome: created|updated|skipped, reason?: non-empty string; reason is required for skipped} and merge, either {commit: full lowercase 40- or 64-hex provider merge/squash commit} for one landing or {commits: [same, ...]} in landing order for several (a squash, then a fix-forward squash on the same delivery branch). The merge member is OPTIONAL, but a supplied one must record its commit(s): omit it when the delivery's commits are already patch-equivalent upstream, because the close proves the merge from local Git. A `verification/report-only` workflow records no delivery evidence: its registered completion_policy is a registration-time declaration, so any member is refused. Omit untouched members; supplied members are complete blocks, not sub-field patches. The PR identity is the registered branch.work/branch.target pair and is never recorded here; a `completed` close proves the merge by local Git association in the plan worktree (delivery tip contained in the target, every delivery commit patch-equivalent upstream, the recorded commit carrying the delivery's own diff, or with several recorded commits the last one carrying every path the delivery changed) and refuses an unmerged delivery with the fetch/record recovery. The registered delivery kind selects permitted members. An iteration advances its delivery line with ONE `delivery_close: {base_sha, result_sha, layer_ref}` member instead (accepted only after every plan is Done): base_sha is the delivery line's CURRENT tip — the accepted head ref's current commit, which may sit above the last accepted floor `delivery.head_sha` by later compound commits — result_sha is a forward commit on that tip, and layer_ref is the workflow's owned local layer ref (`iteration-stack/<workflow-id>/sNN`) that already publishes result_sha. A close delta publishes on a SUCCESSOR ref: keep the accepted head ref at its current pre-close tip and name a new workflow-owned layer ref above it; never advance the accepted head ref onto the result. `--expect` and `--operation` optionally constrain this ACTIVE write.", "write", ["workflow", "file", "sessionRef", "expect", "operation", "reason", "harness"], run("workflow.evidence"), [{ key: "sessionId", context: "sessionId" }], {
      expect: `Optional CAS expectation: ${TOKEN_SUPPLIES.workflow}; on the terminal delivery repair (\`--reason\`) a positive header revision instead.`,
      sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
      file: "Path-only wire: absolute path to a UTF-8 JSON file; inline JSON text is not accepted.",
      reason: "Required only to repair a completed terminal workflow's missing development delivery block: selects that narrow route, records the operator decision, and may fill only `compound` (plus the optional `merge`). Never reopens the workflow or touches a plan row.",
    }, { delivery: deliveryEvidenceSchema }),
    makeDefinition("workflow.delivery-anchors", "Repair a RUNNING workflow's delivery anchors (`branch.base` / `branch.work` / `branch.target`) under the workflow CAS token. Name the anchor(s) to record with `--branch-base`, `--branch-work` and/or `--branch-target`: an anchor you do not name keeps the value the workflow already registers, and the named values are written in one transaction. Each anchor you do name must be a non-empty branch name. `--reason` is required, and the correction is revisable and repeatable for as long as the workflow keeps running. A closed lifecycle is refused by the pre-existing workflow-wide amend guard.", "write", ["workflow", "branchBase", "branchWork", "branchSource", "branchTarget", "reason", "sessionRef", "expect", "operation", "harness"], run("workflow.delivery-anchors"), [{ key: "sessionId", context: "sessionId" }], {
      branchWork: "The delivery branch to record, as branch.work: the branch the delivery PR comes from, normally the plan's own feature branch. Omit it to keep the registered branch.work.",
      branchBase: "The creation/merge anchor to record, as branch.base: the branch the workflow was created from. Omit it to keep the registered branch.base.",
      branchSource: "Deprecated alias of --branch-work: it records the same delivery branch (branch.work).",
      branchTarget: "The delivery target anchor to record, as branch.target: the branch the delivery merges into. Omit it to keep the registered branch.target.",
      reason: "Required. Why the registered delivery anchors are being corrected; recorded with the operation so the repair is auditable.",
      expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
      sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
      harness: "Control harness root whose store owns the addressed workflow.",
    }),
    makeDefinition(
      "workflow.delivery-snapshot",
      "Replace a RUNNING iteration workflow's recorded accepted close snapshot (`delivery.accepted_floor`) under the workflow CAS token, after the reviewed delivery line advanced past that snapshot. `--head-ref` names the replacement workflow-owned layer ref (iteration-stack/<workflow-id>/sNN) and `--head-sha` its commit; `--reason` is required. By default the engine proves, in the recorded delivery checkout, that the replacement is a commit of that checkout, strictly descends from the recorded accepted snapshot, and is already contained in both the current delivery line (`delivery.head_sha`) and the resolved delivery target; a stale, foreign, unmerged or non-descendant replacement is refused with the recorded state untouched. With `--accept-rewritten` (boolean, no value), the replacement must resolve from `--head-ref` to `--head-sha` in the recorded checkout, strictly descend from the recorded `delivery.base_sha` pin when present, and prove the shared landed-delivery proof against the resolved delivery target; the previous accepted snapshot may be floor-present or floorless and is no longer required to exist or be an ancestor, and the transaction records the landed layer as the delivery head and accepted floor with rewrite provenance. ONLY the delivery record changes: the branch anchors and every plan row stay exactly as recorded, and every plan must already be Done. Revisable and repeatable for as long as the iteration keeps running; a closed lifecycle is refused by the pre-existing amend guard.",
      "write",
      ["workflow", "headRef", "headSha", "acceptRewritten", "reason", "sessionRef", "expect", "operation", "harness"],
      run("workflow.delivery-snapshot"),
      [{ key: "sessionId", context: "sessionId" }],
      {
        workflow: "The RUNNING iteration workflow whose accepted snapshot is replaced.",
        headRef: "The replacement layer ref to record: this workflow's own iteration-stack/<workflow-id>/sNN (optionally refs/heads/-prefixed). Any other ref is refused.",
        headSha: "The replacement commit to record: a full lowercase 40- or 64-hex Git object id. The strict route requires it to descend from the accepted snapshot and be contained in the delivery line and target; --accept-rewritten requires it to resolve from --head-ref and prove the landed delivery.",
        acceptRewritten: "Explicit rewrite opt-in (no value): accept a landed layer that rewrote the previously accepted snapshot instead of strictly descending from it; requires a non-empty --reason and the coordinator identity.",
        reason: "Required. Why the recorded accepted snapshot is being replaced; recorded with the operation so the repair is auditable.",
        expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
        sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
        operation: "Optional replay identity; when omitted one operation id is generated for this invocation.",
        harness: "Control harness root whose store owns the addressed workflow.",
      },
    ),
    makeDefinition(
      "workflow.compass-ref",
      "Repair a RUNNING iteration workflow's registered reviewed-compass pointer (`compass_ref`) under the workflow CAS token. `--compass` names the reviewed delivery compass as an absolute path inside the harness root or as a harness-relative pointer; it must exist, be a non-empty valid compass frontmatter for THIS iteration, and the stored value is its canonical harness-relative form. `--reason` is required and recorded with the operation. The correction preserves the workflow/session/plan identities and their rows and is revisable and repeatable for as long as the workflow keeps running; a closed lifecycle is refused by the pre-existing amend guard.",
      "write",
      ["workflow", "compass", "reason", "sessionRef", "expect", "operation", "harness"],
      run("workflow.compass-ref"),
      [{ key: "sessionId", context: "sessionId" }],
      {
        compass: "The reviewed delivery compass to record: an absolute path inside the harness root, or its harness-relative pointer (e.g. iterations/<iteration-id>/delivery-compass.md). A repository-relative `.mstar/...` pointer is not a compass_ref — it is joined under the harness root and would name `.mstar/.mstar/...`.",
        reason: "Required. Why the registered compass pointer is being corrected; recorded with the operation so the repair is auditable.",
        expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
        sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
        harness: "Control harness root whose store owns the addressed workflow.",
      },
    ),
  ];
  // The object-first worktree entry composes the existing delivery-worktree and
  // checkout registration seams: one action, two declared modes, no alias for
  // either superseded id.
  // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
  const worktreeRegisterInput = z.object({
    workflow: z.string().min(1),
    path: z.string().min(1),
    reason: z.string().min(1),
    delivery: z.boolean().optional(),
    purpose: z.enum(WORKFLOW_OPERATION_CHECKOUT_PURPOSES).optional(),
    status: z.enum(WORKFLOW_OPERATION_CHECKOUT_STATES).optional(),
    harness: z.string().optional(),
    operation: z.string().min(1).optional(),
  }).strict();
  const modeRequirement = (route: "cli" | "mcp"): CommandRequirement => ({
    name: "delivery" as const, ownership: "caller" as const, route, required: false as const,
    alternatives: { cardinality: "exactly-one" as const, members: [{ name: "delivery", whenTrue: true }, { name: "purpose" }] },
    constraint: "--delivery records the dedicated detached delivery checkout; --purpose records an operation checkout. Select exactly one, and --status belongs only to the operation-checkout mode",
  });
  defs.push({
    id: "worktree.register",
    cli: {
      path: ["worktree", "register"], aliases: [], arguments: [],
      options: [
        { key: "workflow", flags: "--workflow <id>", required: true, help: "the workflow that owns the checkout" },
        { key: "path", flags: "--path <path>", required: true, help: "the linked checkout of this repository" },
        { key: "reason", flags: "--reason <text>", required: true, help: "the justification recorded with the operation" },
        { key: "delivery", flags: "--delivery", required: false, help: "record the dedicated detached delivery checkout" },
        { key: "purpose", flags: "--purpose <purpose>", required: false, help: "review | review-fix | propagation | validation" },
        { key: "status", flags: "--status <status>", required: false, help: "active | released" },
        { key: "harness", flags: "--harness <path>", required: false },
        { key: "operation", flags: "--operation <id>", required: false },
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
      ],
    },
    input: worktreeRegisterInput,
    output: commandEnvelopeSchema,
    effects: ["write"],
    requirements: [
      ...(["workflow", "path", "reason"] as const).flatMap((name) => [
        { name, ownership: "caller" as const, route: "cli" as const, required: true,
          help: name === "path" ? "the linked checkout of this repository" : name === "reason" ? "the justification recorded with the operation" : "the workflow that owns the checkout" },
        { name, ownership: "caller" as const, route: "mcp" as const, required: true },
      ]),
      modeRequirement("cli"),
      modeRequirement("mcp"),
      ...(["cli", "mcp"] as const).flatMap((route) => [
        { name: "purpose" as const, ownership: "caller" as const, route, required: false as const, allowedValues: WORKFLOW_OPERATION_CHECKOUT_PURPOSES, help: "review | review-fix | propagation | validation" },
        { name: "status" as const, ownership: "caller" as const, route, required: false as const, allowedValues: WORKFLOW_OPERATION_CHECKOUT_STATES, help: "active | released" },
        { name: "operation" as const, ownership: "caller" as const, route, required: false as const, constraint: "optional replay identity; when omitted the transition generates one and the same path target is refreshed, never duplicated" },
      ]),
    ],
    description:
      "Register ONE existing linked checkout this workflow uses: either its dedicated detached delivery checkout (--delivery) or an operation checkout (--purpose, with optional --status). The Git facts are read from the named checkout, never supplied; this verb records ownership and never runs `git worktree add` or deletes a worktree. The reason is recorded with the operation; release an operation checkout through the same entry with --status released and a reason.",
    execute: (input, context) =>
      import("./workflow.impl.js").then((module) => module.executeWorktreeRegister(input as never, context)),
  });
  return defs;
}

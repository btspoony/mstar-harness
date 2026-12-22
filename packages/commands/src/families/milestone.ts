import { randomUUID } from "node:crypto";
import { engineErrorFacts } from "./family-refusal.js";
import { refusalEnvelope } from "../envelope.js";
import { withStoreRead, type ReadEnvelope } from "@mstar-harness/engine/application";
import { addMilestone, assignIssueMilestone, queryMilestones, updateMilestone } from "@mstar-harness/engine/application/issue";
import { classifyUnexpectedCommandError, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { MilestonePatch, MutationContext, StoreContext } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

/**
 * The home of the bounded issue rollup `milestone list` and `milestone status`
 * publish: at most this many deduplicated issue rows, so a milestone carrying a
 * long historical resolved set never dumps an unbounded issue list. The
 * milestone DTO counts remain the complete totals.
 */
export const MILESTONE_ISSUE_ROLLUP_LIMIT = 100;

const schema = z.object({ id: z.string().optional(), name: z.string().optional(), ordinal: z.number().int().nonnegative().optional(), effortSessions: z.number().int().min(1).optional(), clearEffortSessions: z.boolean().optional(), status: z.enum(["planned", "active", "delivered", "dropped"]).optional(), issue: z.string().optional(), reason: z.string().optional(), expectIssue: z.number().int().nonnegative().optional(), expectStore: z.number().int().nonnegative().optional(), operation: z.string().optional(), actor: z.string().optional(), harness: z.string().optional(), clear: z.boolean().optional() });
type Input = z.infer<typeof schema>;
const verbs = ["add", "update", "assign", "list", "status"] as const;
const flags: Record<keyof Input, string> = { id:"--id <id>",name:"--name <name>",ordinal:"--ordinal <n>",effortSessions:"--effort-sessions <n>",clearEffortSessions:"--clear-effort-sessions",status:"--status <status>",issue:"--issue <id>",reason:"--reason <text>",expectIssue:"--expect-issue <n>",expectStore:"--expect-store <n>",operation:"--operation <id>",actor:"--actor <role>",harness:"--harness <root>",clear:"--clear" };
const options: Record<(typeof verbs)[number], (keyof Input)[]> = { add:["name","ordinal","effortSessions","expectStore","operation","harness"], update:["id","name","ordinal","effortSessions","clearEffortSessions","status","expectStore","operation","harness"], assign:["issue","id","clear","reason","expectIssue","expectStore","operation","actor","harness"], list:["harness"], status:["id","harness"] };
const OPERATION_HELP = "Replay id; if omitted, this command generates one fresh id for this invocation. Explicit values are preserved and blank values are not defaulted.";
const EXPECT_STORE_HELP = "Optional CAS store revision. When omitted, the current store revision is derived before writing; explicit values are enforced strictly.";
const required: Record<(typeof verbs)[number], (keyof Input)[]> = { add:["name","ordinal"], update:["id"], assign:["issue","reason","expectIssue","actor"], list:[], status:["id"] };
class UsageError extends Error {}
function requireValue(value: string | undefined, flag: string): string { if (value === undefined || !value.trim()) throw new UsageError(`${flag} is required`); return value.trim(); }
function context(input: Input, invocation: InvocationContext): StoreContext { const root = resolveProcessHarnessDir(invocation.cwd, input.harness); return { harnessDir: root ?? input.harness ?? invocation.controlRoot ?? invocation.cwd }; }
function envelope(id: string, data: unknown): CommandEnvelope { return { version:1, command:id, status:"ok", code:`${id}.ok`, exitCode:0, data }; }
export function failure(id: string, error: unknown): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  const { code, details } = engineErrorFacts(error);
  const invalidInputRecovery = "Pass --effort-sessions <n>, a count of standard sessions of at least 1, or --clear-effort-sessions to mark the milestone unestimated. Run mstar milestone update --id milestone-id --effort-sessions <n> --expect-store 0 --operation retry-id.";
  const fallbackRecovery = id === "milestone.add"
    ? "Set a unique milestone name and repository ordinal. Run mstar milestone add --name milestone-name --ordinal 1 --expect-store 0 --operation retry-id."
    : id === "milestone.update"
      ? "Read the current milestone and store revision, then retain only the intended patch. Run mstar milestone update --id milestone-id --expect-store 0 --operation retry-id."
      : id === "milestone.assign"
      ? "Verify the issue and milestone ids and the issue/store revisions the request was planned against, then retry as an authorized lead seat (project-manager, mgr, or orche). Run mstar milestone assign --issue issue-id --id milestone-id --reason reason --expect-issue 0 --expect-store 0 --operation retry-id --actor project-manager, or pass --clear instead of --id to unassign."
        : "List the repository milestones with mstar milestone list, then retry the requested read.";
  if (error instanceof UsageError) return refusalEnvelope({ command: id, status: "usage", code: "usage", exitCode: 2, message, details: { operation: id }, recovery: fallbackRecovery });
  if (code === undefined) {
    return {
      version: 1, command: id, status: "error", code: `${id}.internal-error`, exitCode: 1, message,
      details: { operation: id, ...details },
      ...classifyUnexpectedCommandError({ command: id, error }),
    };
  }
  const state = typeof details?.state === "string" && details.state !== "" ? details.state : undefined;
  const recovery = code === "remote.effect-pending"
    ? state === "conflict"
      ? "The write is blocked by a conflicted remote outbox intent: inspect it with `mstar store collaboration remote outbox-show --harness <abs> --operation <id>`, record a reviewed replacement with `mstar store collaboration remote outbox-resolve --harness <abs> --operation <id> --input <file|->`, then reissue the same command with the same --operation once the replacement confirms."
      : state === "unconfirmed"
        ? "The write is durably pending in the remote outbox and its send is uncertain: reconcile the attempt with `mstar store collaboration remote outbox-reconcile --harness <abs> --input <file|->`, then reissue the same command with the same --operation once it confirms."
        : "The write is durably pending in the remote outbox: inspect it with `mstar store collaboration remote outbox-show --harness <abs> --operation <id>`, dispatch it with `mstar store collaboration remote outbox-dispatch --harness <abs> --operation <id>`, then record the provider answer with `mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->`; reissue the same command with the same --operation once it is settled."
    : code === "milestone.invalid-input" ? invalidInputRecovery
    : code === "store.busy" ? "Wait for the competing store writer to finish, then retry the original milestone command; inspect the store with mstar milestone list."
    : code === "store.not-initialized" ? "Create the collaboration store with mstar harness init then mstar store init, then retry the original milestone command; inspect existing milestones with mstar milestone list."
    : code === "collaboration.upgrade-required" ? "The collaboration store schema is behind this release. Run mstar store upgrade --operator <name> (with --harness <abs> when selecting a non-default control harness), then retry the original milestone command."
    : code === "collaboration.not-initialized" ? "This checkout has no collaboration authority yet: run mstar store init --harness <abs> (with mstar harness init first when no harness root exists) for a fresh scope, or complete the reviewed mstar store collaboration remote bind or mstar store collaboration restore --backup <abs-manifest> flow, then retry the original milestone command."
    : code === "store.not-active" ? "Complete a staged file-era collaboration lane on the 5.x release line described in docs/migration-6.0.md, or initialize a fresh lane with mstar store init, then retry the original milestone command."
    : code === "store.operation-conflict" ? "Replay the original milestone request with the same --operation unchanged to receive its recorded receipt, or rerun it with a fresh --operation; inspect existing milestones with mstar milestone list."
    : code === "coordination.scope-mismatch" ? "Retry the original milestone command against the recorded harness and repository scope; inspect existing milestones with mstar milestone list --harness <root>, then retry with the matching harness."
    : code === "coordination.invalid-input" ? "Correct the milestone flags and values named by the refusal, then retry the original milestone command; inspect existing milestones with mstar milestone list."
    : code === "milestone.not-found" ? "List existing milestones with mstar milestone list, then retry the original milestone command with an observed milestone id."
    : code === "milestone.terminal" ? "Inspect the milestone state with mstar milestone status --id <milestone-id>, then set the required status with mstar milestone update --id <milestone-id> --status active --expect-store <store-revision> --operation <operation-id>."
    : code === "milestone.revision-conflict" ? id === "milestone.add"
      ? "Read the current store revision with mstar milestone list, then rerun the add with mstar milestone add --name <name> --ordinal <n> --expect-store <store-revision> --operation <operation-id>."
      : "Read the current milestone and store revision with mstar milestone status --id <milestone-id>, then rerun the original milestone command with the current store revision."
    : code === "milestone.open-issues" ? "Close or unassign the milestone's open issues with mstar issue list and mstar milestone assign --issue <issue-id> --clear --reason <reason> --expect-issue <issue-revision> --expect-store <store-revision> --operation <operation-id> --actor <project-manager|mgr|orche>, then retry the status update."
    : code === "milestone.invalid-transition" ? "Inspect the milestone state with mstar milestone status --id <milestone-id>, then move it to active first with mstar milestone update --id <milestone-id> --status active --expect-store <store-revision> --operation <operation-id>, then retry the requested transition."
    : code === "issue.scope-refused" ? "Retry the original milestone command as an authorized lead seat (--actor project-manager, --actor mgr, or --actor orche); inspect existing milestones with mstar milestone list."
    : code === "issue.not-found" ? "List repository issues with mstar issue list, then retry the original milestone command with an observed issue id."
    : fallbackRecovery;
  return refusalEnvelope({ command: id, status: "refused", code: code ?? `${id}.internal-error`, exitCode: 1, message, details: { operation: id, ...details }, recovery });
}
function boundedMilestoneRead(read: ReadEnvelope<{ milestones: readonly unknown[]; issues: readonly { id: string }[]; unassignedIssues: number }>): Record<string, unknown> {
  const seen = new Set<string>();
  const unique = read.data.issues.filter((issue) => {
    if (seen.has(issue.id)) return false;
    seen.add(issue.id);
    return true;
  });
  const issues = unique.slice(0, MILESTONE_ISSUE_ROLLUP_LIMIT);
  return {
    milestones: read.data.milestones,
    issues,
    resolvedIssuesTruncated: unique.length > issues.length,
    issueRollupLimit: MILESTONE_ISSUE_ROLLUP_LIMIT,
    unassignedIssues: read.data.unassignedIssues,
    projection: read.projection,
    storeRevision: read.storeRevision,
    ...(read.documentToken === undefined ? {} : { documentToken: read.documentToken }),
    collaboration: read.collaboration,
    execution: read.execution,
  };
}

async function resolveExpectedStoreRevision(store: StoreContext, explicit: number | undefined): Promise<number> {
  if (explicit !== undefined) return explicit;
  const read = await withStoreRead(store, queryMilestones());
  if (typeof read.storeRevision !== "number" || !Number.isSafeInteger(read.storeRevision) || read.storeRevision < 0) {
    throw new UsageError("unable to derive current store revision; initialize the store or pass --expect-store <n>");
  }
  return read.storeRevision;
}

async function run(id: string, input: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
 try {
  const verb = id.slice("milestone.".length) as typeof verbs[number]; const store = context(input,invocation);
  if (verb === "list" || verb === "status") return envelope(id, boundedMilestoneRead(await withStoreRead(store, queryMilestones(verb === "status" ? requireValue(input.id,"--id") : undefined))));
  const operationId = input.operation === undefined ? randomUUID() : requireValue(input.operation, "--operation");
  const expectedStoreRevision = await resolveExpectedStoreRevision(store, input.expectStore);
  if (verb === "add") {
   if (input.name === undefined || input.ordinal === undefined) throw new UsageError("--name and --ordinal are required");
   const receipt = await addMilestone(store,{name:input.name,ordinal:input.ordinal,effortSessions:input.effortSessions ?? null},{operationId,expectedStoreRevision});
   return envelope(id,{...(receipt as Record<string, unknown>),operationId});
  }
  if (verb === "update") {
   if (input.effortSessions !== undefined && input.clearEffortSessions) throw new UsageError("--effort-sessions and --clear-effort-sessions are exclusive");
   const patch: MilestonePatch = { ...(input.name === undefined ? {} : {name:input.name}), ...(input.ordinal === undefined ? {} : {ordinal:input.ordinal}), ...(input.status === undefined ? {} : {status:input.status}), ...(input.effortSessions === undefined && !input.clearEffortSessions ? {} : {effortSessions:input.clearEffortSessions ? null : input.effortSessions!}) };
   if (!Object.keys(patch).length) throw new UsageError("update requires at least one patch field");
   const receipt = await updateMilestone(store,requireValue(input.id,"--id"),patch,{operationId,expectedStoreRevision});
   return envelope(id,{...(receipt as Record<string, unknown>),operationId});
  }
  if ((input.id !== undefined) === (input.clear === true)) throw new UsageError("exactly one of --id or --clear is required");
  if (input.expectIssue === undefined) throw new UsageError("--expect-issue is required");
  const mutation: MutationContext & {expectedStoreRevision:number} = {operationId,actor:requireValue(input.actor,"--actor"),expectedRevision:input.expectIssue,expectedStoreRevision};
  const receipt = await assignIssueMilestone(store,requireValue(input.issue,"--issue"),{milestoneId:input.clear ? null : requireValue(input.id,"--id"),reason:requireValue(input.reason,"--reason")},mutation);
  return envelope(id,{...(receipt as Record<string, unknown>),operationId});
 } catch(error) { return failure(id, error); }
}
export function getMilestoneCommandDefinitions(): readonly CommandDefinition[] {
  const descriptions: Record<(typeof verbs)[number], string> = {
    add: "Add a milestone record to the repository store; its name, effort sessions and ordinal are authoritative. --operation and --expect-store are optional (auto-generated UUID / derived current store revision when omitted).",
    update: "Update stored milestone fields; --expect-store is derived when omitted and enforced strictly when supplied. --operation is generated when omitted.",
    assign: "Assign or unassign an issue from a stored milestone with expected issue revision and a reason. --operation and --expect-store are optional.",
    list: "List the repository's stored milestones and linked-issue rollups.",
    status: "Show one milestone and linked issue rollup.",
  };
  return verbs.map((verb) => {
    const id = `milestone.${verb}`;
    const opts = options[verb];
    const isWrite = verb === "add" || verb === "update" || verb === "assign";
    const requirements = (["cli", "mcp"] as const).flatMap((route) => [
      ...required[verb].map((name) => ({
        name,
        ownership: "caller" as const,
        route,
        required: true,
        ...(name === "expectIssue" ? { tokenKind: "revision" as const } : {}),
        ...(verb === "assign" && name === "actor" ? { constraint: "accepted actor vocabulary is project-manager, mgr, or orche" } : {}),
      })),
      ...(isWrite ? [
        { name: "expectStore", ownership: "caller" as const, route, required: false, tokenKind: "revision" as const, constraint: EXPECT_STORE_HELP },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: OPERATION_HELP },
      ] : []),
      ...(verb === "assign" ? [
        { name: "id", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "exactly-one" as const, members: [{ name: "id" }, { name: "clear", whenTrue: true }] }, constraint: "exactly one of id or clear=true is required" },
        { name: "clear", ownership: "caller" as const, route, required: false, constraint: "only true selects unassignment; false does not select this alternative" },
      ] : []),
      ...(verb === "update" ? [
        { name: "name", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "at-least-one" as const, members: [{ name: "name" }, { name: "ordinal" }, { name: "status" }, { name: "effortSessions" }, { name: "clearEffortSessions", whenTrue: true }] }, constraint: "at least one patch value is required; effortSessions is optional and clearEffortSessions selects only when true" },
        { name: "ordinal", ownership: "caller" as const, route, required: false },
        { name: "status", ownership: "caller" as const, route, required: false },
        { name: "effortSessions", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "at-most-one" as const, members: [{ name: "effortSessions" }, { name: "clearEffortSessions", whenTrue: true }] }, constraint: "optional patch; supplying effortSessions and clearEffortSessions=true is refused" },
        { name: "clearEffortSessions", ownership: "caller" as const, route, required: false, constraint: "only true selects clear; false does not select a patch" },
      ] : []),
    ]);
    return {
      id,
      cli: {
        path: ["milestone", verb], arguments: [],
        options: [
          ...opts.map((key) => ({
            key, flags: flags[key], required: required[verb].includes(key),
            ...(isWrite && key === "operation" ? { help: OPERATION_HELP } : {}),
            ...(isWrite && key === "expectStore" ? { help: EXPECT_STORE_HELP } : {}),
            ...(key === "name" ? { help: verb === "update" ? "Optional new milestone name (at least one patch field required)." : "Milestone name." } : {}),
            ...(key === "ordinal" ? { help: "Numeric sort order for the milestone." } : {}),
            ...(key === "effortSessions" && verb !== "update" ? { help: "Estimated effort in standard sessions (at least 1)." } : {}),
            ...(key === "status" ? { help: "Target milestone status." } : {}),
            ...(key === "issue" ? { help: "Issue id to assign or unassign." } : {}),
            ...(key === "id" ? { help: verb === "assign" ? "Milestone id to assign the issue to (mutually exclusive with --clear)." : "Milestone id." } : {}),
            ...(key === "clear" ? { help: "When true, unassign the issue from its milestone (mutually exclusive with --id)." } : {}),
            ...(key === "reason" ? { help: "Reason recorded with the milestone assignment change." } : {}),
            ...(key === "expectIssue" ? { help: "Expected current issue revision for optimistic concurrency." } : {}),
            ...(key === "actor" ? { help: "Actor role performing the assignment (project-manager | mgr | orche)." } : {}),
            ...(key === "harness" ? { help: "Control harness root directory containing store.db." } : {}),
            ...(verb === "update" && key === "clearEffortSessions" ? { help: "Optional: only true clears effort sessions, and it cannot be combined with --effort-sessions. False does not select a patch." } : {}),
            ...(verb === "update" && key === "effortSessions" ? { help: "Optional effort patch as a count of standard sessions of at least 1; mutually exclusive with --clear-effort-sessions=true." } : {}),
          })),
        ],
      },
      input: schema.pick(Object.fromEntries(opts.map((key) => [key, true])) as never).strict(),
      output: commandEnvelopeSchema,
      effects: verb === "list" || verb === "status" ? ["read"] : ["write"],
      description: descriptions[verb],
      requirements,
      execute: (input: Input, invocation: InvocationContext) => run(id, input, invocation),
    };
  });
}

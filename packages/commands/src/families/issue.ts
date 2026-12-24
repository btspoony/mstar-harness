import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appendOccurrence, assertIssueWriteSeat, batchIssues, captureIssue, closeIssue, discardAcrossAuthorities, getIssue, moveAcrossByDocument, moveDocumentOf, showIssue, linkIssue, listIssues, moveIssue, reopenIssue, triageIssue } from "@mstar-harness/engine/application/issue";
import type { ExchangeReceipt } from "@mstar-harness/engine/application/issue";
import { moveHandoffDocumentSchema } from "@mstar-harness/engine/kernel";
import { ISSUE_ACTION_NAMES, ISSUE_ACTIONS, ISSUE_BATCH_JSON_SCHEMA, ISSUE_BATCH_LIMIT, ISSUE_BATCH_SCHEMA, issuePayloadSchema, parseIssuePayload, ISSUE_DISPOSITIONS, ISSUE_PAYLOAD_SCHEMAS, TERMINAL_DISPOSITIONS, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { CaptureInput, ClosureEvidence, IssueAction, IssueActionSpec, IssueFilter, IssueLink, IssueMove, IssuePayloadName, IssueReopen, IssueTriage, MutationContext, OccurrenceInput, StoreContext, TerminalDisposition } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { commandEnvelopeSchema } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";

const inputSchema = z.object({
  id: z.string().optional(),
  disposition: z.enum(ISSUE_DISPOSITIONS).optional(),
  kind: z.enum(["bug", "risk", "improvement", "request", "decision", "review-obligation"]).optional(),
  severity: z.enum(["critical", "high", "medium", "low", "nit"]).optional(),
  query: z.string().optional(),
  limit: z.number().int().positive().max(200).optional(),
  offset: z.number().int().nonnegative().optional(),
  harness: z.string().optional(),
  file: z.string().optional(),
  operationId: z.string().optional(),
  actor: z.string().optional(),
  expect: z.number().int().nonnegative().optional(),
  expectStore: z.number().int().nonnegative().optional(),
  toAuthority: z.string().optional(),
  discard: z.boolean().optional(),
  input: z.string().optional(),
  out: z.string().optional(),
  payload: z.unknown().optional(),
});
type IssueInput = z.infer<typeof inputSchema>;

/**
 * The action vocabulary and its domain facts live once, in the engine (#453).
 * These transport tables are DERIVED from it: adding or renaming an action is
 * one edit in `ISSUE_ACTIONS`, never a second copy here.
 */
const actions = Object.entries(ISSUE_ACTIONS) as [string, IssueActionSpec][];
const verbs = ISSUE_ACTION_NAMES;
const terminalDisposition: Record<string, TerminalDisposition> = Object.fromEntries(
  actions.flatMap(([verb, action]) => (action.disposition === null ? [] : [[verb, action.disposition] as [string, TerminalDisposition]])),
);
const readVerbs: Record<string, true> = Object.fromEntries(actions.filter(([, action]) => action.read).map(([verb]) => [verb, true]));

type IssueInputField = keyof typeof inputSchema.shape;

// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 — each issue action publishes only the fields it consumes; CLI options, schema keys, MCP accepted fields and admission all derive from the per-verb schema picked below.
const consumedFields: Record<IssueAction | "batch", readonly IssueInputField[]> = {
  list: ["disposition", "kind", "severity", "query", "limit", "offset", "harness"],
  export: ["disposition", "kind", "severity", "query", "limit", "offset", "id", "harness"],
  show: ["id", "harness"],
  batch: ["file", "actor", "operationId", "harness"],
  add: ["actor", "operationId", "payload", "file", "harness"],
  occurrence: ["id", "actor", "operationId", "payload", "file", "harness"],
  triage: ["id", "actor", "operationId", "payload", "file", "expect", "harness"],
  reopen: ["id", "actor", "operationId", "payload", "file", "expect", "harness"],
  close: ["id", "actor", "operationId", "payload", "file", "expect", "disposition", "harness"],
  waive: ["id", "actor", "operationId", "payload", "file", "expect", "disposition", "harness"],
  duplicate: ["id", "actor", "operationId", "payload", "file", "expect", "disposition", "harness"],
  supersede: ["id", "actor", "operationId", "payload", "file", "expect", "disposition", "harness"],
  link: ["id", "actor", "operationId", "payload", "file", "expect", "harness"],
  move: ["id", "actor", "operationId", "payload", "file", "expect", "expectStore", "toAuthority", "discard", "input", "out", "harness"],
};

function ok<T>(id: string, data: T): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}
function schemaHintFor(id: string): string {
  if (id === "issue.add") return "mstar schema --command issue.add";
  if (id === "issue.list") return "mstar schema --command issue.list";
  if (id === "issue.show") return "mstar schema --command issue.show";
  if (id === "issue.occurrence") return "mstar schema --command issue.occurrence";
  if (id === "issue.triage") return "mstar schema --command issue.triage";
  if (id === "issue.close") return "mstar schema --command issue.close";
  if (id === "issue.reopen") return "mstar schema --command issue.reopen";
  if (id === "issue.move") return "mstar schema --command issue.move";
  if (id === "issue.waive") return "mstar schema --command issue.waive";
  if (id === "issue.duplicate") return "mstar schema --command issue.duplicate";
  if (id === "issue.supersede") return "mstar schema --command issue.supersede";
  if (id === "issue.link") return "mstar schema --command issue.link";
  if (id === "issue.export") return "mstar schema --command issue.export";
  if (id === "issue.batch") return "mstar schema --command issue.batch";
  return "mstar schema --command issue.tech-debt";
}

export function issueRecoveryFor(id: string, code: string, message: string, issueRecoveryIssueId: string, remoteEffectOperationId: string, remoteEffectState?: string): string {
  return id === "issue.batch" && code === "issue.scope-refused" && message.includes("`move`")
    ? "Cross-authority move is strictly single-item and is not accepted inside a remote issue batch. Remove the move operation from this manifest and run `mstar issue move --id <id> --to-authority <repo-key> --expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor pm --payload '{\"reason\":\"<text>\"}'` separately."
    : id === "issue.batch" && code === "store.revision-conflict"
      ? "Read the current observation revision with `mstar store collaboration remote status --harness <abs>` (or `mstar issue list` locally), then reissue the same manifest with that expectStore under a fresh `--operation-id`."
      : code === "collaboration.upgrade-required"
        ? "The collaboration store schema is behind this release. Run `mstar store upgrade --operator <name>` (with `--harness <abs>` when selecting a non-default control harness), then retry the issue command."
        : code === "remote.effect-pending"
    ? id === "issue.move"
      ? remoteEffectState === "conflict"
        ? `The move is blocked by a conflicted remote outbox intent: record the reviewed resolution with \`mstar store collaboration remote outbox-resolve --harness <abs> --operation ${remoteEffectOperationId} --input <file>\`, then reissue this move with the same --operation-id once it is settled.`
        : remoteEffectState === "unconfirmed"
          ? `The move is durably pending in the remote outbox and its send is uncertain: reconcile the attempt with \`mstar store collaboration remote outbox-reconcile --harness <abs> --input <file|->\`, then reissue this move with the same --operation-id once it is settled.`
          : `The move is durably pending in the remote outbox: when nothing was sent, abandon it with \`mstar store collaboration remote outbox-abandon --harness <abs> --operation ${remoteEffectOperationId} --reason <text>\`, otherwise settle it with \`mstar store collaboration remote outbox-dispatch --harness <abs> --operation ${remoteEffectOperationId}\`, then record the provider answer with \`mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->\`; reissue this move with the same --operation-id once it is settled.`
      : remoteEffectState === "conflict"
        ? `The write is blocked by a conflicted remote outbox intent: inspect it with \`mstar store collaboration remote outbox-show --harness <abs> --operation ${remoteEffectOperationId}\`, record a reviewed replacement with \`mstar store collaboration remote outbox-resolve --harness <abs> --operation ${remoteEffectOperationId} --input <file|->\`, then reissue this same command with the same --operation-id once the replacement confirms.`
        : remoteEffectState === "unconfirmed"
          ? `The write is durably pending in the remote outbox and its send is uncertain: reconcile the attempt with \`mstar store collaboration remote outbox-reconcile --harness <abs> --input <file|->\`, then reissue this same command with the same --operation-id once it confirms.`
          : `The write is durably pending in the remote outbox: inspect it with \`mstar store collaboration remote outbox-show --harness <abs> --operation ${remoteEffectOperationId}\`, dispatch it with \`mstar store collaboration remote outbox-dispatch --harness <abs> --operation ${remoteEffectOperationId}\`, then record the provider answer with \`mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->\`; reissue this same command with the same --operation-id once it is settled.`
    : code === "issue.revision-conflict"
    ? `Run \`mstar issue show --id ${issueRecoveryIssueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`
    : id === "issue.move" && code === "issue.scope-refused"
      ? message.includes("project-manager") && message.includes("retired")
        ? "Actor `project-manager` is retired: new issue moves must use `--actor pm`, `--actor mgr`, or `--actor orche`. To finish or `--discard` an unfinished move recorded under `project-manager`, rerun the same move with `--actor pm` and the same `--operation-id`; the recorded actor stays unchanged."
        : message.includes("authorized issue-write seat")
          ? "Retry `mstar issue move --id <id> --to-authority <repo-key> --expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor pm --payload <json>` with an authorized lead seat (`--actor pm`, `--actor mgr`, or `--actor orche`)."
          : "Use the staged cross-authority move route: run `mstar issue move --id <id> --to-authority <repo-key> --expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor pm --payload <json>` (authorized lead seats: `pm`, `mgr`, or `orche`)."
      : id === "issue.move" && code === "issue.invalid-payload" && message.startsWith("expect is required for a move")
        ? "Read the issue revision with `mstar issue show --id <id>`, then retry `mstar issue move --id <id> --to-authority <repo-key> --expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor pm --payload <json>`."
        : id === "issue.move" && code === "collaboration.not-initialized"
          ? "Initialize the destination authority first: run `mstar store init --harness <abs>` (with `mstar harness init` first when no harness root exists), then retry `mstar issue move --id <id> --to-authority <repo-key> --expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor pm --payload <json>`."
          : code === "collaboration.not-initialized"
            ? "This checkout has no collaboration authority yet: run `mstar store init --harness <abs>` (with `mstar harness init` first when no harness root exists) for a fresh scope, or complete the reviewed `mstar store collaboration remote bind` or `mstar store collaboration restore --backup <abs-manifest>` flow, then retry the issue command."
            : id !== "issue.reopen"
            ? code === "issue.scope-refused"
              ? "As an authorized actor, retry the same command after acquiring the required scope. Read its contract with " + schemaHintFor(id) + "."
              : code === "issue.invalid-payload" && message.startsWith("invalid payload:")
                ? "Correct the payload field(s) named in this refusal, then retry the same command. Read its schema with " + schemaHintFor(id) + "."
                : code === "issue.invalid-payload" && message.includes("not valid JSON")
                  ? "Ensure the payload parses as a JSON object, then retry the same command. Read its schema with " + schemaHintFor(id) + "."
                  : "Correct the issue input, then read the command contract with " + schemaHintFor(id) + "."
            : code === "store.operation-conflict"
              ? "Replay the original request that reserved this operation id unchanged to receive its recorded receipt, or run this operation with a fresh `--operation-id`."
              : code === "issue.invalid-disposition"
                ? `Run \`mstar issue show --id ${issueRecoveryIssueId}\`; only a terminal issue can reopen, and open issues stay open.`
                : code === "issue.scope-refused"
                  ? `Retry \`mstar issue reopen --id ${issueRecoveryIssueId}\` with an authorized lead seat (\`--actor pm\`, \`--actor mgr\`, or \`--actor orche\`); \`--operation-id\` is optional and a fresh replay id is generated when omitted.`
                  : code === "issue.invalid-payload"
                    ? `Retry \`mstar issue reopen --id ${issueRecoveryIssueId}\` with a non-empty \`payload.reason\`.`
                    : `Run \`mstar issue show --id ${issueRecoveryIssueId}\` to verify the issue before retrying reopen.`;
}

function refused(id: string, error: unknown, input?: IssueInput, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : `${id}.internal-error`;
  // An uncoded throw with the invocation context is the shared classifier's.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (code === `${id}.internal-error` && context !== undefined) return unexpectedThrowFailure(id, error, context);
  const paths = error !== null && typeof error === "object" && "paths" in error && Array.isArray(error.paths)
    ? error.paths as string[]
    : [];
  const { details: engineDetails } = engineErrorFacts(error);
  const issueId = input?.id?.trim() || "<id>";
  const remoteEffectOperationId = typeof engineDetails?.operationId === "string" && engineDetails.operationId !== "" ? engineDetails.operationId : "<id>";
  const remoteEffectState = typeof engineDetails?.state === "string" && engineDetails.state !== "" ? engineDetails.state : undefined;
  const hasPaths = paths.length > 0;
  const recovery = issueRecoveryFor(id, code, message, issueId, remoteEffectOperationId, remoteEffectState);
  // Engine-authored details (e.g. `causes`) are never replaced by the family's
  // own diagnostic paths: whichever facts the thrown error carries are all
  // reported, so a structured capture failure keeps both its per-cause facts
  // and the fields the family rejected.
  const details = engineDetails === undefined
    ? (hasPaths ? { paths } : undefined)
    : (hasPaths ? { paths, ...engineDetails } : engineDetails);
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1, message,
    details: details ?? {},
    recovery: recovery ?? "mstar issue show --id issue-id.",
  });
}
function storeContext(input: IssueInput, invocation: InvocationContext): StoreContext {
  const root = resolveProcessHarnessDir(invocation.cwd, input.harness);
  return { harnessDir: root ?? input.harness ?? invocation.controlRoot ?? invocation.cwd };
}
function payload<T>(input: IssueInput): T {
  let value = input.payload;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      const error = new Error("payload is not valid JSON") as Error & { code: string; paths: string[] };
      error.code = "issue.invalid-payload";
      error.paths = ["payload"];
      throw error;
    }
  }
  if (value === undefined && input.file !== undefined) {
    if (!path.isAbsolute(input.file)) {
      const error = new Error("file must be an absolute path") as Error & { code: string; paths: string[] };
      error.code = "issue.invalid-payload";
      error.paths = ["file"];
      throw error;
    }
    try {
      value = JSON.parse(readFileSync(input.file, "utf8")) as unknown;
    } catch {
      const error = new Error("payload file is not valid JSON or could not be read") as Error & { code: string; paths: string[] };
      error.code = "issue.invalid-payload";
      error.paths = ["payload"];
      throw error;
    }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    const error = new Error("payload must be a JSON object") as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = ["payload"];
    throw error;
  }
  return value as T;
}
function mutation(input: IssueInput): MutationContext {
  if (input.actor === undefined) {
    const error = new Error("actor required for issue mutation") as Error & { code: string; paths: string[] };
    error.code = "issue.scope-refused";
    error.paths = ["actor"];
    throw error;
  }
  const operationId = input.operationId ?? randomUUID();
  if (operationId.trim() === "") {
    const error = new Error("operationId must be non-empty when supplied") as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = ["operationId"];
    throw error;
  }
  return {
    operationId,
    actor: input.actor,
    ...(input.expect !== undefined ? { expectedRevision: input.expect } : {}),
  };
}
function issueFilter(input: IssueInput): IssueFilter {
  return {
    ...(input.disposition !== undefined ? { disposition: input.disposition } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.severity !== undefined ? { severity: input.severity } : {}),
    ...(input.query !== undefined ? { query: input.query } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.offset !== undefined ? { offset: input.offset } : {}),
  };
}
async function readDocumentInput(invocation: InvocationContext, value: string | undefined, flag: string): Promise<unknown> {
  const field = flag.replace(/^--/, "");
  if (value === undefined || value.trim() === "") {
    const error = new Error(`${flag} is required; it names the JSON document this command reads`) as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = [field];
    throw error;
  }
  let raw: string;
  if (value === "-") raw = await invocation.effects.readInput();
  else if (!path.isAbsolute(value)) {
    const error = new Error(`${flag} must be an absolute path or -`) as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = [field];
    throw error;
  } else {
    try {
      raw = readFileSync(value, "utf8");
    } catch (error) {
      const failure = new Error(`${flag} ${value} cannot be read: ${error instanceof Error ? error.message : String(error)}`) as Error & { code: string; paths: string[] };
      failure.code = "issue.invalid-payload";
      failure.paths = [field];
      throw failure;
    }
  }
  if (raw.trim() === "") {
    const error = new Error(`${flag} received no content; pass the document it expects`) as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = [field];
    throw error;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    const error = new Error(`${flag} is not valid JSON`) as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = [field];
    throw error;
  }
}

function publishMoveDocument(
  out: string,
  document: unknown,
): { out: string | null; documentError: { code: string; message: string } | null } {
  const target = path.resolve(out);
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return { out: target, documentError: null };
  } catch (error) {
    return {
      out: null,
      documentError: {
        code: "issue.move-document-not-written",
        message:
          (error as { code?: unknown })?.code === "EEXIST"
            ? `A file already exists at ${target}; a handoff is create-only and never overwrites an existing document. The move itself completed as reported.`
            : `The handoff could not be written at ${target} (${error instanceof Error ? error.message : String(error)}). The move itself completed as reported.`,
      },
    };
  }
}

function unsupportedMove(flag: string, route: string): Error & { code: string; paths: string[]; details: Record<string, unknown> } {
  const recovery =
    `${flag} needs the staged cross-authority route: ${route}. Intra-repository project moves are removed; ` +
    `retry with --to-authority <repo-key> and --payload '{"reason":"<text>"}'.`;
  const error = new Error(recovery) as Error & { code: string; paths: string[]; details: Record<string, unknown> };
  error.code = "issue.scope-refused";
  error.paths = [flag.replace(/^--/, "")];
  error.details = { flag: flag.replace(/^--/, ""), supported_route: route, recovery };
  return error;
}

function requiredId(input: IssueInput): string {
  if (input.id === undefined || input.id.trim() === "") {
    const error = new Error("issue id is required") as Error & { code: string; paths: string[] };
    error.code = "issue.invalid-payload";
    error.paths = ["id"];
    throw error;
  }
  return input.id.trim();
}

async function execute(id: string, input: IssueInput, invocation: InvocationContext): Promise<CommandEnvelope<unknown>> {
  try {
    const context = storeContext(input, invocation);
    if (id === "issue.list" || id === "issue.export") {
      const page = await listIssues(context, issueFilter(input));
      if (id === "issue.export" && input.id !== undefined && input.id.trim() !== "") return ok(id, await getIssue(context, input.id.trim()));
      return ok(id, page);
    }
    if (id === "issue.batch") {
      const write = mutation(input);
      const receipt = await batchIssues(context, await readDocumentInput(invocation, input.file, "--file"), {
        operationId: write.operationId,
        actor: write.actor,
      });
      return ok(id, { ...receipt, operationId: write.operationId });
    }
    if (id === "issue.show") return ok(id, await showIssue(context, requiredId(input)));
    const runMutation = async (action: (write: MutationContext) => Promise<unknown>): Promise<CommandEnvelope<unknown>> => {
      const write = mutation(input);
      const receipt = await action(write);
      return ok(id, { ...(receipt as Record<string, unknown>), operationId: write.operationId });
    };
    if (id === "issue.add") return await runMutation((write) => captureIssue(context, validatePayload(input, "CaptureInput", "add") as CaptureInput, write));
    if (id === "issue.occurrence") return await runMutation((write) => appendOccurrence(context, requiredId(input), validatePayload(input, "OccurrenceInput", "occurrence") as OccurrenceInput, write));
    if (id === "issue.triage") return await runMutation((write) => triageIssue(context, requiredId(input), validatePayload(input, "IssueTriage", "triage") as IssueTriage, write));
    if (id === "issue.reopen") {
      return await runMutation((write) => reopenIssue(
        context,
        requiredId(input),
        validatePayload(input, "IssueReopen", "reopen") as IssueReopen,
        write,
      ));
    }
    if (id === "issue.move") {
      const expectStore = input.expectStore;
      if (input.expect === undefined && input.input === undefined) {
        const error = new Error(
          "expect is required for a move unless --input supplies the peer's handoff document",
        ) as Error & { code: string; paths: string[]; details: Record<string, unknown> };
        error.code = "issue.invalid-payload";
        error.paths = ["expect"];
        error.details = {
          recovery:
            `Read the record with \`mstar issue show --id <issue-id>\`, then reissue the same command with ` +
            `--expect <issue-revision> (and the same --operation-id).`,
        };
        throw error;
      }
      const addressed = requiredId(input);
      const rawMovePayload = payload(input) as Record<string, unknown>;
      if (Object.hasOwn(rawMovePayload, "projectId")) {
        const error = new Error("invalid payload: payload.projectId") as Error & { code: string; paths: string[] };
        error.code = "issue.invalid-payload";
        error.paths = ["payload.projectId"];
        throw error;
      }
      const movePayload = validatePayload(input, "IssueMove", "move") as IssueMove;
      const toAuthority = input.toAuthority?.trim();
      if (toAuthority === "") throw unsupportedMove("--to-authority", `mstar issue move --id ${addressed} --to-authority <repo-key>`);
      if (input.discard === true) {
        if (toAuthority === undefined) {
          throw unsupportedMove("--discard", `mstar issue move --id ${addressed} --to-authority <repo-key> --discard`);
        }
        if (input.input !== undefined) {
          throw unsupportedMove("--input", `mstar issue move --id ${addressed} --to-authority <repo-key> --discard`);
        }
        if (input.out !== undefined) {
          throw unsupportedMove("--out", `mstar issue move --id ${addressed} --to-authority <repo-key> --discard`);
        }
        if (expectStore !== undefined) {
          const error = new Error(
            "expectStore is not a --discard input: a discard restores the source record and never compares the lane " +
              "revision a move's own phase commits have already advanced; pass the record's revision with --expect only",
          ) as Error & { code: string; paths: string[]; details: Record<string, unknown> };
          error.code = "issue.invalid-payload";
          error.paths = ["expectStore"];
          error.details = {
            recovery:
              `Read the record with \`mstar issue show --id ${addressed}\`, then reissue the same --discard command with ` +
              `--expect <issue-revision> and no --expect-store.`,
          };
          throw error;
        }
        const write = mutation(input);
        assertIssueWriteSeat(write.actor);
        const receipt = await discardAcrossAuthorities(context, {
          operationId: write.operationId,
          actor: write.actor,
          sourceIssueId: addressed,
          destinationAuthority: toAuthority,
          reason: movePayload.reason,
          ...(input.expect !== undefined ? { expectedRevision: input.expect } : {}),
        });
        return ok(id, { ...receipt, operationId: write.operationId });
      }
      if (toAuthority === undefined) {
        if (input.input !== undefined) {
          throw unsupportedMove("--input", `mstar issue move --id ${addressed} --to-authority <repo-key> --input <path|->`);
        }
        if (input.out !== undefined) {
          throw unsupportedMove("--out", `mstar issue move --id ${addressed} --to-authority <repo-key> --out <path>`);
        }
        const error = new Error(
          "issue move requires --to-authority <repo-key>; intra-repository project moves are removed. Nothing was changed.",
        ) as Error & { code: string; paths: string[]; details: Record<string, unknown> };
        error.code = "issue.scope-refused";
        error.paths = ["toAuthority"];
        error.details = {
          recovery:
            `Run \`mstar issue move --id ${addressed} --to-authority <repo-key> --payload '{"reason":"<text>"}' ` +
            `--expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor <pm|mgr|orche>\`.`,
        };
        throw error;
      }
      if (expectStore === undefined) {
        const error = new Error("expectStore is required for a cross-authority move") as Error & { code: string; paths: string[] };
        error.code = "issue.invalid-payload";
        error.paths = ["expectStore"];
        throw error;
      }
      if (input.input !== undefined || input.out !== undefined) {
        const write = mutation(input);
        assertIssueWriteSeat(write.actor);
        const handoff = input.input === undefined ? null : moveDocumentOf(await readDocumentInput(invocation, input.input, "--input"));
        const receipt: ExchangeReceipt = await moveAcrossByDocument(context, {
          operationId: write.operationId,
          actor: write.actor,
          sourceIssueId: addressed,
          destinationAuthority: toAuthority,
          reason: movePayload.reason,
          ...(input.expect !== undefined ? { expectedRevision: input.expect } : {}),
          expectedStoreRevision: expectStore,
        }, handoff);
        const published = input.out === undefined || receipt.document === null
          ? { out: null, documentError: null }
          : publishMoveDocument(input.out, receipt.document);
        return ok(id, {
          ...receipt,
          out: published.out,
          ...(published.documentError === null ? {} : { documentError: published.documentError }),
          operationId: write.operationId,
        });
      }
      return await runMutation((write) => moveIssue(context, addressed, { ...movePayload, toAuthority }, { ...write, expectedStoreRevision: expectStore }));
    }
    const defaultDisposition = terminalDisposition[id.slice("issue.".length)];
    if (defaultDisposition !== undefined) {
      const disposition = (input.disposition as TerminalDisposition | undefined) ?? defaultDisposition;
      return await runMutation((write) => closeIssue(
        context,
        requiredId(input),
        disposition,
        validatePayload(input, "ClosureEvidence", disposition) as ClosureEvidence,
        write,
      ));
    }
    if (id === "issue.link") return await runMutation((write) => linkIssue(context, requiredId(input), validatePayload(input, "IssueLink", "link") as IssueLink, write));
    throw new Error(`unsupported issue command ${id}`);
  } catch (error) {
    return refused(id, error, input, invocation);
  }
}

const payloadType: Record<string, IssuePayloadName> = Object.fromEntries(
  actions.flatMap(([verb, action]) => (action.payload === null ? [] : [[verb, action.payload] as [string, IssuePayloadName]])),
);
const expectedRevisionVerbs: Record<string, true> = Object.fromEntries(actions.filter(([, action]) => action.cas).map(([verb]) => [verb, true]));
/**
 * The nested payload rejection as refusal diagnostics. The schema is bound to
 * the `payload` input field, so its issue paths are prefixed to name the same
 * `payload.<field>` positions both routes address, and the projection runs
 * through the shared input-aware decoder so each failure carries per-field
 * code/expected/received facts instead of collapsing to prose name lists.
 */
function payloadDiagnostics(error: z.ZodError, value: unknown): RefusalDiagnostic[] {
  return decodeInputDiagnostics(error, value).map((diagnostic) => ({
    ...diagnostic,
    path: diagnostic.path === "" ? "payload" : `payload.${diagnostic.path}`,
  }));
}

function validatePayload(
  input: IssueInput,
  typeName: keyof typeof ISSUE_PAYLOAD_SCHEMAS,
  condition: string | undefined,
): unknown {
  const value = payload(input);
  if (typeName === "ClosureEvidence") {
    return parseIssuePayload<ClosureEvidence>("ClosureEvidence", value, condition);
  }
  const result = issuePayloadSchema(typeName).safeParse(value);
  if (!result.success) {
    const diagnostics = payloadDiagnostics(result.error, value);
    const paths = diagnostics.map((diagnostic) => diagnostic.path ?? "payload");
    const error = new Error(`invalid payload: ${paths.join(", ")}`) as Error & { code: string; paths: string[]; details: Record<string, unknown> };
    error.code = "issue.invalid-payload";
    error.paths = paths;
    error.details = { diagnostics };
    throw error;
  }
  return result.data;
}

function cliDefinition(id: string): CommandDefinition<IssueInput, unknown> {
  const verb = id.slice("issue.".length);
  const isBatch = verb === "batch";
  const action = (ISSUE_ACTIONS as Record<string, IssueActionSpec | undefined>)[verb];
  const fields = consumedFields[verb as IssueAction | "batch"];
  if (fields === undefined) throw new Error(`unsupported issue command ${id}`);
  const optionFlags: Record<string, string> = {
    id: "--id <id>", disposition: "--disposition <disposition>", kind: "--kind <kind>",
    severity: "--severity <severity>", query: "--query <text>", limit: "--limit <n>", offset: "--offset <n>",
    harness: "--harness <path>", file: isBatch ? "--file <path|->" : "--file <path>", operationId: "--operation-id <id>", actor: "--actor <role>",
    expect: "--expect <n>", expectStore: "--expect-store <n>", payload: "--payload <json>",
    toAuthority: "--to-authority <repo-key>", discard: "--discard", input: "--input <path>", out: "--out <path>",
  };
  const requiresIssueId = verb === "show" || (payloadType[verb] !== undefined && verb !== "add");
  const mutationOperationHelp = payloadType[verb] !== undefined
    ? "Replay id; if omitted, this command generates one fresh id for this invocation. Explicit values are preserved and blank values are not defaulted."
    : isBatch
      ? "Replay id; if omitted, this command generates one fresh id for this invocation. Re-running the recorded id with the same manifest answers the recorded batch receipt."
      : undefined;
  const commandShape: Record<string, z.ZodType> = {};
  for (const key of fields) {
    commandShape[key] =
      key === "disposition" && action?.disposition != null
        ? z.enum(TERMINAL_DISPOSITIONS).optional()
        : key === "id" && requiresIssueId
          ? z.string().min(1)
          : key === "file" && isBatch
            ? z.string().min(1)
            : key === "expect" && expectedRevisionVerbs[verb] === true && verb !== "move"
              ? z.number().int().nonnegative()
              : inputSchema.shape[key];
  }
  const commandInput = z.object(commandShape).strict() as unknown as z.ZodType<IssueInput>;
  const mcpInputOverrides = commandShape.disposition === undefined ? undefined : { disposition: commandShape.disposition };
  const options = fields.map((key) => ({
    key,
    flags: optionFlags[key]!,
    required: (payloadType[verb] !== undefined && (key === "actor" || (key === "id" && requiresIssueId))) ||
      (isBatch && (key === "file" || key === "actor")) ||
      (verb === "show" && key === "id") ||
      (expectedRevisionVerbs[verb] === true && key === "expect" && verb !== "move"),
    ...(requiresIssueId && key === "id" ? { help: verb === "show" ? "Issue id to inspect (list issue ids with `mstar issue list`)." : "Current issue id from `mstar issue list`." } : {}),
    ...(isBatch && key === "file"
      ? { help: "Absolute path to the batch manifest, or - for stdin; the manifest shape publishes as payloadSchemas.inputDocument." }
      : {}),
    ...(expectedRevisionVerbs[verb] === true && key === "expect"
      ? { help: "Exact current issue revision from `mstar issue show --id <id>`; this is a revision CAS, not an execution token. Compared by the run that stages the move; a --input run continues the recorded operation." }
      : {}),
    ...(verb === "move" && key === "expectStore"
      ? { help: "Exact current store revision of the lane this run stages in: `storeRevision` from `mstar issue list` there. Compared by the run that stages a move (its own lane's revision); a --input run continues the recorded operation. Not an input of `--discard`." }
      : {}),
    ...(verb === "move" && key === "toAuthority"
      ? { help: "Destination authority `repoKey` (`host/owner/repo`) of a staged cross-authority move." }
      : {}),
    ...(verb === "move" && key === "discard"
      ? { help: "Abandon a staged cross-authority move before its destination admission: the source record is untouched. A one-checkout move releases both lanes in one run; a two-checkout exchange releases the half this checkout holds, so each side runs it once." }
      : {}),
    ...(verb === "move" && key === "input"
      ? { help: "The peer checkout's move document (absolute path, or - for stdin) for the two-checkout exchange; its shape publishes as payloadSchemas.inputDocument." }
      : {}),
    ...(verb === "move" && key === "out"
      ? { help: "Absolute path where this side writes the handoff document the other checkout needs next; create-only." }
      : {}),
    ...(key === "actor"
      ? {
          help: verb === "move"
            ? "Actor role performing the issue operation (pm | mgr | orche). An unfinished move recorded under the retired project-manager actor resumes or discards with --actor pm."
            : "Actor role performing the issue operation (pm | mgr | orche).",
        }
      : {}),
    ...(key === "payload" && payloadType[verb] !== undefined ? { help: `Inline JSON payload (schema: mstar schema ${payloadType[verb]}).` } : {}),
    ...(key === "file" && payloadType[verb] !== undefined ? { help: "Absolute path to a UTF-8 JSON file (alternative to --payload)." } : {}),
    ...(key === "disposition" ? { help: "Filter or target issue disposition." } : {}),
    ...(key === "kind" ? { help: "Filter issues by kind." } : {}),
    ...(key === "severity" ? { help: "Filter issues by severity." } : {}),
    ...(key === "query" ? { help: "Substring search filter applied to issue records." } : {}),
    ...(key === "limit" ? { help: "Maximum number of issue records to return." } : {}),
    ...(key === "offset" ? { help: "Number of issue records to skip before returning results." } : {}),
    ...(key === "id" && verb === "export" ? { help: "Optional issue id to export a single issue instead of a page." } : {}),
    ...(key === "harness" ? { help: "Control harness root directory containing store.db and issues." } : {}),
    ...(key === "operationId" && mutationOperationHelp !== undefined ? { help: mutationOperationHelp } : {}),
  }));
  const isMutation = payloadType[verb] !== undefined;
  const requirements = isBatch
    ? (["cli", "mcp"] as const).flatMap((route) => [
        { name: "file", ownership: "caller" as const, route, required: true, constraint: "absolute path or - for stdin; the manifest shape publishes as payloadSchemas.inputDocument" },
        { name: "actor", ownership: "caller" as const, route, required: true, constraint: "accepted actor vocabulary is pm, mgr, or orche" },
        { name: "operationId", ownership: "caller" as const, route, required: false, constraint: mutationOperationHelp! },
      ])
    : isMutation
    ? (["cli", "mcp"] as const).flatMap((route) => [
        ...(requiresIssueId ? [{ name: "id", ownership: "caller" as const, route, required: true, constraint: "issue id from `mstar issue show --id <id>`" }] : []),
        { name: "actor", ownership: "caller" as const, route, required: true, constraint: "accepted actor vocabulary is pm, mgr, or orche" },
        { name: "operationId", ownership: "caller" as const, route, required: false, constraint: mutationOperationHelp! },
        { name: "payload", ownership: "caller" as const, route, required: true, condition: { field: "file", present: false }, constraint: `payload shape: mstar schema ${payloadType[verb]}` },
        { name: "file", ownership: "caller" as const, route, required: true, condition: { field: "payload", present: false }, constraint: "absolute JSON file alternative to payload" },
        ...(expectedRevisionVerbs[verb] === true
          ? [{
              name: "expect", ownership: "caller" as const, route, tokenKind: "revision" as const,
              ...(verb === "move" ? { required: true, condition: { field: "input", present: false } } : { required: true }),
              constraint: "fetch the current issue revision from `mstar issue show --id <id>` immediately before this write",
            }]
          : []),
        ...(verb === "move"
          ? [{
              name: "expectStore", ownership: "caller" as const, route, tokenKind: "revision" as const,
              required: true, condition: { field: "discard", present: false },
              constraint: "fetch the current `storeRevision` from `mstar issue list` immediately before this write",
            }]
          : []),
      ])
    : verb === "show" || verb === "export"
      ? (["cli", "mcp"] as const).map((route) => ({
          name: "id", ownership: "caller" as const, route, required: verb === "show",
          ...(verb === "show" ? { constraint: "non-empty issue id" } : { constraint: "optional id returns one issue; omitted returns the issue page" }),
        }))
      : [];
  return {
    id,
    cli: { path: ["issue", verb], arguments: [], options },
    input: commandInput,
    ...(mcpInputOverrides === undefined ? {} : { mcpInputOverrides }),
    description: isBatch
      ? `apply one manifest of add/occurrence/triage/close/reopen/link/assign-milestone operations: in local/mirror mode ` +
        `one collaboration transaction; in remote mode admission into the shared remote_outbox_batches ledger with ` +
        `enqueued intents and no send permit (dispatch with \`remote migrate-dispatch\`, settle with \`remote migrate-receipt\`). ` +
        `Cross-authority \`move\` is strictly single-item (\`mstar issue move\`). ` +
        `The manifest shape publishes as payloadSchemas.inputDocument and carries at most ${ISSUE_BATCH_LIMIT} operations, ` +
        `each keeping its single-item payload schema. Actor vocabulary: pm, mgr, orche.`
      : [
          `${verb} issue operation; ${payloadType[verb] === undefined ? "no JSON payload" : `payload schema: mstar schema ${payloadType[verb]}`}.`,
          ...(verb === "show"
            ? ["Requires the issue id (list issue ids with `mstar issue list`)."]
            : requiresIssueId
              ? ["Requires the issue id from `mstar issue list`."]
              : []),
          ...(expectedRevisionVerbs[verb] === true
            ? ["Requires `--expect` with the current revision from `mstar issue show --id <id>`."]
            : []),
          ...(verb === "move"
            ? [
                "Requires `--expect-store` with the current `storeRevision` from `mstar issue list`, except with `--discard`, which honours the record's revision alone.",
                "An unfinished move recorded under the retired project-manager actor resumes or discards with `--actor pm`, preserving the recorded actor.",
              ]
            : []),
          ...(readVerbs[verb] === true ? [] : ["Actor vocabulary: pm, mgr, orche."]),
        ].join(" "),
    requirements,
    output: commandEnvelopeSchema,
    effects: readVerbs[verb] === true ? ["read"] : ["write"],
    ...(payloadType[verb] !== undefined || verb === "move" || isBatch
      ? {
          payloads: {
            ...(payloadType[verb] !== undefined
              ? { payload: { schema: issuePayloadSchema(payloadType[verb]), registryName: payloadType[verb] } }
              : {}),
            ...(verb === "move" ? { inputDocument: { schema: moveHandoffDocumentSchema } } : {}),
            ...(isBatch ? { inputDocument: { schema: ISSUE_BATCH_SCHEMA, jsonSchema: ISSUE_BATCH_JSON_SCHEMA } } : {}),
          },
        }
      : {}),
    execute: (input, context) => execute(id, input, context),
  };
}
const techDebtInput = z.object({ harness: z.string().optional() }).strict();

export function getIssueCommandDefinitions(): readonly CommandDefinition[] {
  return [
    ...verbs.map((verb) => cliDefinition(`issue.${verb}`)),
    cliDefinition("issue.batch"),
    {
      id: "issue.tech-debt",
      cli: { path: ["issue", "tech-debt"], arguments: [], options: [{ key: "harness", flags: "--harness <path>", required: false, help: "Control harness root directory containing store.db and issues." }] },
      input: techDebtInput,
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "Read the open issue rollup from the issue store.",
      async execute(input, context) {
        const parsed = techDebtInput.safeParse(input);
        if (!parsed.success) return refused("issue.tech-debt", parsed.error, input as IssueInput, context);
        try {
          const { queryOpenIssueRollup, withStoreRead } = await import("@mstar-harness/engine/application");
          const harnessDir = storeContext(parsed.data, context).harnessDir;
          const envelope = await withStoreRead({ harnessDir }, queryOpenIssueRollup());
          return ok("issue.tech-debt", {
            total_open: envelope.data.totalOpen,
            by_severity: envelope.data.bySeverity,
            collaboration: envelope.collaboration,
          });
        } catch (error) {
          const facts = engineErrorFacts(error);
          if (facts.code === undefined) return unexpectedThrowFailure("issue.tech-debt", error, context);
          const message = error instanceof Error ? error.message : String(error);
          return refusalEnvelope({
            command: "issue.tech-debt",
            status: "refused",
            code: facts.code,
            exitCode: 1,
            message,
            details: facts.details ?? {},
            recovery:
              facts.code === "collaboration.upgrade-required" || facts.code === "collaboration.not-initialized"
                ? issueRecoveryFor("issue.tech-debt", facts.code, message, "<id>", "<id>")
                : "Correct the reported issue-store problem, then run mstar issue tech-debt.",
          });
        }
      },
    },
  ];
}

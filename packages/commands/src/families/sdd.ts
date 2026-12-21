import { refusalEnvelope } from "../envelope.js";
import { unexpectedThrowFailure } from "./family-refusal.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ResumeRefusal,
  SddScriptError,
  checkSddAction,
  readRunOrigin,
  recordResumeBoundary,
  resetResumeCheckpoint,
  resolveSddExecutionContext,
  resumeCheckpointPath,
  resumeRun,
  reviewPackage,
  sddWorkspace,
  taskBrief,
} from "@mstar-harness/engine/workflow";
import type { RunOutcomeStatus, SddExecutionContext, TaskReviewPolicy } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";
import { commandEnvelopeSchema } from "../envelope.js";

const nonBlank = z.string().refine((value) => value.trim() !== "", "must be a non-empty string");
const taskNumber = z.string().refine((value) => {
  const task = Number(value);
  return Number.isInteger(task) && task >= 1;
}, "must be a positive integer");
const absolutePath = z.string().superRefine((value, ctx) => {
  if (value.trim() === "") ctx.addIssue("must be a non-empty string");
  else if (!path.isAbsolute(value)) ctx.addIssue("must be an absolute path");
});

const sddExecutionContextSchema = z.object({
  planId: nonBlank,
  controlHarnessRoot: absolutePath,
  featureCwd: absolutePath,
  workingBranch: nonBlank,
  planFile: absolutePath,
  sddDir: absolutePath,
}).describe("SddExecutionContext JSON. planId and workingBranch are non-empty strings; controlHarnessRoot, featureCwd, planFile and sddDir are absolute paths.");

const contextHelp = "Absolute path of an SddExecutionContext JSON document. Required fields: planId (non-empty string), workingBranch (non-empty string), controlHarnessRoot (absolute path), featureCwd (absolute path), planFile (absolute path), sddDir (absolute path).";
const contextPayload = { contextDocument: { schema: sddExecutionContextSchema } };
const taskReviewHelp = "The plan's per-task review policy. Omitted, each ledger row verifies the unit by its own clause: a `review clean, review: task-N-review.md` row or a `review mode: none` row. `selected` accepts only the reviewed clause; `none` accepts only the no-review clause. Never infer it from the ledger.";

const runOutcomeStatuses = ["timed_out", "capped", "quality_failure", "interrupted", "verified", "completed"] as const satisfies readonly RunOutcomeStatus[];

type SddInput = {
  planId?: string; controlRoot?: string; planFile?: string; taskNumber?: string; outfile?: string; context?: string;
  base?: string; head?: string; kind?: "source" | "artifact" | "launch"; target?: string;
  phase?: "started" | "settled"; task?: string; operation?: string; outcome?: RunOutcomeStatus; reset?: boolean; reconciled?: boolean;
  taskReview?: TaskReviewPolicy;
};
const verbs = ["workspace", "task-brief", "review-package", "check-context", "checkpoint", "resume"] as const;
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 — a verb publishes only the fields it consumes; a sibling verb's field is refused by admission instead of being stripped silently.
const inputSchemas: Record<(typeof verbs)[number], z.ZodType<SddInput>> = {
  workspace: z.object({ planId: nonBlank, controlRoot: z.string().optional() }).strict() as z.ZodType<SddInput>,
  "task-brief": z.object({ planFile: nonBlank, taskNumber, outfile: z.string().optional(), context: absolutePath.optional() }).strict() as z.ZodType<SddInput>,
  "review-package": z.object({ base: nonBlank, head: nonBlank, outfile: z.string().optional(), context: absolutePath.optional() }).strict() as z.ZodType<SddInput>,
  "check-context": z.object({ context: absolutePath, kind: z.enum(["source", "artifact", "launch"]), target: z.string().optional() }).strict() as z.ZodType<SddInput>,
  checkpoint: z.object({
    context: absolutePath,
    phase: z.enum(["started", "settled"]),
    task: taskNumber.optional(),
    operation: nonBlank.optional(),
    outcome: z.enum(runOutcomeStatuses).optional(),
    taskReview: z.enum(["selected", "none"]).optional(),
  }).strict() as z.ZodType<SddInput>,
  resume: z.object({ context: absolutePath, reset: z.boolean().optional(), reconciled: z.boolean().optional(), taskReview: z.enum(["selected", "none"]).optional() }).strict() as z.ZodType<SddInput>,
};

// see packages/commands/src/admission.ts (admitCommandInput) — conditional facts are stated once for both transports; the admitted record is checked after parsing, so an independent missing field and a foreign field refuse in the same usage envelope.
const requirementsByVerb: Partial<Record<(typeof verbs)[number], readonly CommandRequirement[]>> = {
  "check-context": (["cli", "mcp"] as const).flatMap((route) => [
    {
      name: "target",
      ownership: "caller" as const,
      route,
      required: true,
      condition: { field: "kind", equals: "artifact" },
      constraint: "an artifact seam names the output path the gate checks; the engine still enforces its containment",
    },
  ]),
  checkpoint: (["cli", "mcp"] as const).flatMap((route) => [
    { name: "task", ownership: "caller" as const, route, required: true, condition: { field: "phase", equals: "settled" } },
    { name: "operation", ownership: "caller" as const, route, required: true, condition: { field: "phase", equals: "settled" } },
    // see packages/engine/src/domains/workflow/run-resume.ts (recordResumeBoundary) - a settled boundary requires outcome while a started boundary forbids it.
    { name: "outcome", ownership: "caller" as const, route, required: true, condition: { field: "phase", equals: "settled" }, forbiddenWhen: { field: "phase", equals: "started" } },
  ]),
  resume: (["cli", "mcp"] as const).flatMap((route) => [
    // see packages/engine/src/domains/workflow/run-resume.ts (resetResumeCheckpoint) - the certification belongs only to a reset, and `reset` must be true for that path.
    { name: "reconciled", ownership: "caller" as const, route, forbiddenWhen: { field: "reset", present: false } },
    { name: "reconciled", ownership: "caller" as const, route, forbiddenWhen: { field: "reset", equals: false } },
  ]),
};

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}
function invalidInput(id: string, error: z.ZodError, input: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id,
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
    message: "Invalid command input",
    diagnostics: decodeInputDiagnostics(error, input),
  });
}
export function failed(id: string, error: unknown, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SddScriptError && error.exitCode === 2) {
    return refusalEnvelope({ command: id, status: "usage", code: "usage", exitCode: 2, message });
  }
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  // A known SddScriptError above keeps its usage/incomplete contract; only an
  // uncoded throw with the invocation context is classified.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (code === undefined && context !== undefined && !(error instanceof SddScriptError)) return unexpectedThrowFailure(id, error, context);
  // reachability: manual — this branch is shared by sdd resume and sdd checkpoint, whose required option sets differ, so the recovery names each verb's own invocation; packages/commands/src/families/sdd.test.ts pins both.
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: code ?? `${id}.refused`,
    exitCode: error instanceof SddScriptError ? error.exitCode : 1,
    message,
   // see packages/engine/src/domains/workflow/sdd.ts (ProgressLedgerReadError) - reset and settle both read the ledger, so they cannot repair an unreadable one.
   recovery: code === "resume.ledger-unreadable"
     ? id === "sdd.resume"
       ? "Restore read access to the progress.md named in the message (it exists but cannot be read), then rerun mstar sdd resume --context <path>; the saved checkpoint is preserved."
       : "Restore read access to the progress.md named in the message (it exists but cannot be read), then rerun mstar sdd checkpoint --context <path> --phase <started|settled>; the saved checkpoint is preserved."
     : id === "sdd.workspace"
        ? "Set the plan id whose SDD workspace is requested and the control root only when it cannot be resolved from the current directory. Run mstar sdd workspace <plan-id>."
        : id === "sdd.task-brief"
          ? "Correct the plan file, task number, and output file. Run mstar sdd task-brief <plan-file> <task-number> <output-file>."
          : id === "sdd.review-package"
            ? "Verify both refs resolve in the feature worktree and choose a writable package path. Run mstar sdd review-package <base> <head> <output-file>."
            : id === "sdd.checkpoint"
              ? "Rebuild an unreadable or foreign checkpoint with mstar sdd resume --context <path> --reset --reconciled, or inspect the unit's recorded side effects and finish its in-flight operation with mstar sdd checkpoint --context <path> --phase settled --task <task> --operation <operation-id> --outcome <status>."
              : id === "sdd.resume"
                ? "Pass --reconciled with --reset to rebuild an unreadable checkpoint after inspecting the plan's unfinished units (mstar sdd resume --context <path> --reset --reconciled); for a unit recorded as started, inspect its side effects and record the outcome with mstar sdd checkpoint --context <path> --phase settled --task <task> --operation <operation-id> --outcome <status>; when the refusal names a progress.md that cannot be read, restore read access to that file and rerun (the saved checkpoint is preserved)."
                : "Align the context document and requested action seam with the resolved SDD execution context. Run mstar sdd check-context --context <path> --kind <kind>."});
}
async function readContext(id: string, value: string | undefined): Promise<SddExecutionContext | CommandEnvelope | undefined> {
  if (value === undefined) return undefined;
  if (!path.isAbsolute(value)) throw new SddScriptError("--context must be an absolute path", 2);
  const doc: unknown = JSON.parse(readFileSync(value, "utf8"));
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new SddScriptError("context file must contain a JSON object", 2);
  const parsed = sddExecutionContextSchema.safeParse(doc);
  if (!parsed.success) return invalidInput(id, parsed.error, doc);
  return await resolveSddExecutionContext(parsed.data);
}
function isEnvelope(value: SddExecutionContext | CommandEnvelope | undefined): value is CommandEnvelope {
  return value !== undefined && "status" in value && "command" in value;
}
async function execute(id: string, input: SddInput, invocation: InvocationContext): Promise<CommandEnvelope> {
  const verb = id.slice("sdd.".length) as (typeof verbs)[number];
  const schema = inputSchemas[verb];
  if (schema === undefined) return failed(id, new SddScriptError(`unsupported SDD command: ${id}`, 2));
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalidInput(id, parsed.error, input);
  const data = parsed.data;
  try {
    if (verb === "workspace") {
      // why: The CLI argument names the worktree root; the MCP `controlRoot`
      // selector is the call root and names the fixed `.mstar` (see
      // `rootInputs`). Normalize the selector shape back to the worktree root
      // the engine pins — it already refused either spelling before this.
      const controlRoot = data.controlRoot !== undefined && path.basename(data.controlRoot) === ".mstar"
        ? path.dirname(data.controlRoot)
        : data.controlRoot;
      return ok(id, { sddDir: sddWorkspace(data.planId ?? "", {
        cwd: invocation.cwd,
        ...(controlRoot === undefined ? {} : { controlRoot }),
      }) });
    }
    if (verb === "task-brief") {
      const bound = await readContext(id, data.context);
      if (isEnvelope(bound)) return bound;
      const outfile = taskBrief(data.planFile ?? "", Number(data.taskNumber), data.outfile, { cwd: invocation.cwd, ...(bound ? { context: bound } : {}) });
      return ok(id, { outfile });
    }
    if (verb === "review-package") {
      const bound = await readContext(id, data.context);
      if (isEnvelope(bound)) return bound;
      return ok(id, { outfile: reviewPackage(data.base ?? "", data.head ?? "", data.outfile, { cwd: invocation.cwd, ...(bound ? { context: bound } : {}) }) });
    }
    if (verb === "check-context") {
      const bound = await readContext(id, data.context);
      if (isEnvelope(bound)) return bound;
      const kind = data.kind ?? "source";
      const gate = checkSddAction(bound!, { kind, cwd: invocation.cwd, target: data.target });
      if (!gate.ok) throw new SddScriptError(gate.violations.map(({ code, message }) => `${code}: ${message}`).join("; "), 1);
      return ok(id, { kind, planId: bound!.planId });
    }
    if (verb === "checkpoint") {
      const bound = await readContext(id, data.context);
      if (isEnvelope(bound)) return bound;
      const checkpoint = recordResumeBoundary({
        planId: bound!.planId,
        planFile: bound!.planFile,
        sddDir: bound!.sddDir,
        run: readRunOrigin(process.env) ?? null,
        phase: data.phase ?? "started",
        ...(data.task === undefined ? {} : { task: Number(data.task) }),
        ...(data.operation === undefined ? {} : { operationId: data.operation }),
        ...(data.outcome === undefined ? {} : { outcome: data.outcome }),
        ...(data.taskReview === undefined ? {} : { taskReview: data.taskReview }),
      });
      return ok(id, { checkpointPath: resumeCheckpointPath(bound!.sddDir), checkpoint });
    }
    if (verb === "resume") {
      const bound = await readContext(id, data.context);
      if (isEnvelope(bound)) return bound;
      const scope = {
        planId: bound!.planId,
        planFile: bound!.planFile,
        sddDir: bound!.sddDir,
        ...(data.taskReview === undefined ? {} : { taskReview: data.taskReview }),
      };
      const run = readRunOrigin(process.env) ?? null;
      if (data.reset === true) {
        resetResumeCheckpoint({ ...scope, run, ...(data.reconciled === undefined ? {} : { reconciled: data.reconciled }) });
      }
      const status = resumeRun(scope);
      if (status.status === "blocked") throw new ResumeRefusal(status.code, status.reason);
      return ok(id, status);
    }
    throw new SddScriptError(`unsupported SDD command: ${id}`, 2);
  } catch (error) {
    return failed(id, error, invocation);
  }
}

const contract: Record<(typeof verbs)[number], { path: string[]; arguments: { key: string; required: boolean; variadic: boolean }[]; options: { key: string; flags: string; required: boolean; help?: string }[]; effects: CommandDefinition["effects"]; description: string }> = {
  workspace: { path: ["sdd", "workspace"], arguments: [{ key: "planId", required: true, variadic: false }, { key: "controlRoot", required: false, variadic: false }], options: [], effects: ["read", "write"], description: "Resolve and ensure {SDD_DIR} for a plan." },
  "task-brief": { path: ["sdd", "task-brief"], arguments: [{ key: "planFile", required: true, variadic: false }, { key: "taskNumber", required: true, variadic: false }, { key: "outfile", required: false, variadic: false }], options: [{ key: "context", flags: "--context <path>", required: false, help: contextHelp }], effects: ["read", "write"], description: "Extract the requested plan task section into its SDD brief; missing tasks preserve exit code 3." },
  "review-package": { path: ["sdd", "review-package"], arguments: [{ key: "base", required: true, variadic: false }, { key: "head", required: true, variadic: false }, { key: "outfile", required: false, variadic: false }], options: [{ key: "context", flags: "--context <path>", required: false, help: contextHelp }], effects: ["read", "write", "process"], description: "Write commits, stat and diff -U10 for BASE..HEAD into a review package." },
  "check-context": { path: ["sdd", "check-context"], arguments: [], options: [{ key: "context", flags: "--context <path>", required: true, help: contextHelp }, { key: "kind", flags: "--kind <kind>", required: true, help: "Action seam kind to validate against the SDD context." }, { key: "target", flags: "--target <path>", required: false, help: "Output artifact path checked for containment against the SDD context." }], effects: ["read", "validate"], description: "Gate one action seam against a resolved SDD execution context." },
  checkpoint: { path: ["sdd", "checkpoint"], arguments: [], options: [{ key: "context", flags: "--context <path>", required: true, help: contextHelp }, { key: "phase", flags: "--phase <started|settled>", required: true, help: "Checkpoint boundary phase (started | settled)." }, { key: "task", flags: "--task <number>", required: false, help: "Plan task number for the checkpoint boundary." }, { key: "operation", flags: "--operation <id>", required: false, help: "Operation id tying the settled boundary to its started entry." }, { key: "outcome", flags: "--outcome <status>", required: false, help: "Recorded completion status for a settled checkpoint boundary." }, { key: "taskReview", flags: "--task-review <selected|none>", required: false, help: taskReviewHelp }], effects: ["read", "write"], description: "Record a resumable unit boundary in {SDD_DIR}/resume-checkpoint.json; --phase settled requires --operation and --task matching the started boundary, and verified units are read from progress.md, never the checkpoint." },
  resume: { path: ["sdd", "resume"], arguments: [], options: [{ key: "context", flags: "--context <path>", required: true, help: contextHelp }, { key: "reset", flags: "--reset", required: false, help: "Rebuild an unreadable resume checkpoint (requires --reconciled)." }, { key: "reconciled", flags: "--reconciled", required: false, help: "With --reset, confirm you inspected the plan's unfinished units for effects a lost operation may have left; unreadable checkpoints are refused without it." }, { key: "taskReview", flags: "--task-review <selected|none>", required: false, help: taskReviewHelp }], effects: ["read", "write"], description: "Report which units resume skips and where it continues; --reset rebuilds an unreadable checkpoint, which requires --reconciled once its unfinished units were inspected." },
};

function cliDefinition(verb: (typeof verbs)[number]): CommandDefinition<SddInput, unknown> {
  const id = `sdd.${verb}`;
  const shape = contract[verb];
  const requirements = requirementsByVerb[verb];
  return {
    id,
    cli: { path: shape.path, arguments: shape.arguments, options: shape.options },
    input: inputSchemas[verb],
    // why: `workspace` resolves its own root from `controlRoot`, not from a
    // `harness` field: name the real selector so the per-call root governs it.
    ...(verb === "workspace" ? { rootInputs: ["controlRoot"] } : { payloads: contextPayload }),
    ...(requirements === undefined ? {} : { requirements }),
    output: commandEnvelopeSchema,
    effects: shape.effects,
    description: shape.description,
    execute: (input, invocation) => execute(id, input, invocation),
  };
}

export function getSddCommandDefinitions(): readonly CommandDefinition[] {
  return verbs.map(cliDefinition);
}

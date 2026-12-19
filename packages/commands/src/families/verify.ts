import path from "node:path";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import {
  MEMO_DISPOSITIONS,
  VERIFICATION_VERDICTS,
  VerificationError,
  buildVerificationPacket,
  initVerification,
  inspectVerification,
  recordVerification,
  resolveSteeringMemo,
} from "@mstar-harness/engine/workflow";
import type { MemoDisposition, VerificationVerdict } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { unexpectedThrowFailure } from "./family-refusal.js";

const nonBlank = z.string().refine((value) => value.trim() !== "", "must be a non-empty string");
const absolutePath = z.string().superRefine((value, ctx) => {
  if (value.trim() === "") ctx.addIssue("must be a non-empty string");
  else if (!path.isAbsolute(value)) ctx.addIssue("must be an absolute path");
});

const verbs = ["init", "packet", "record", "resolve-memo", "status"] as const;
type VerifyVerb = (typeof verbs)[number];

type VerifyInput = {
  workflow?: string;
  plan?: string;
  planFile?: string;
  baseSha?: string;
  cp?: string;
  observation?: string;
  baseObservation?: string;
  cpObservation?: string;
  inSlice?: string;
  deferred?: string;
  attemptId?: string;
  cpSha?: string;
  verdict?: VerificationVerdict;
  report?: string;
  packet?: string;
  counterexample?: string;
  gap?: string;
  scope?: string;
  memo?: string;
  disposition?: MemoDisposition;
  recoveryAttempt?: string;
  reason?: string;
  harness?: string;
};

// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 — each verb publishes only the fields it consumes; a sibling verb's field is refused by admission.
const inputSchemas: Record<VerifyVerb, z.ZodType<VerifyInput>> = {
  init: z.object({
    workflow: nonBlank,
    plan: nonBlank,
    planFile: absolutePath,
    baseSha: nonBlank.optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  packet: z.object({
    workflow: nonBlank,
    cp: nonBlank,
    observation: absolutePath.optional(),
    baseObservation: absolutePath.optional(),
    cpObservation: absolutePath.optional(),
    inSlice: z.string().optional(),
    deferred: z.string().optional(),
    attemptId: nonBlank.optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  record: z.object({
    workflow: nonBlank,
    cp: nonBlank,
    cpSha: nonBlank,
    verdict: z.enum(VERIFICATION_VERDICTS),
    report: absolutePath,
    packet: absolutePath.optional(),
    baseObservation: absolutePath.optional(),
    cpObservation: absolutePath.optional(),
    attemptId: nonBlank.optional(),
    counterexample: z.string().optional(),
    gap: z.string().optional(),
    scope: z.string().optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  "resolve-memo": z.object({
    workflow: nonBlank,
    memo: nonBlank,
    disposition: z.enum(MEMO_DISPOSITIONS),
    recoveryAttempt: nonBlank.optional(),
    reason: z.string().optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  status: z.object({
    workflow: nonBlank,
    planFile: absolutePath.optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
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

function resolveVerifyHarness(context: InvocationContext, override?: string): string {
  const selector = override !== undefined && override.trim() !== ""
    ? override
    : context.controlRoot ?? undefined;
  const resolved = resolveProcessHarnessDir(context.cwd, selector);
  if (resolved === null) {
    throw new VerificationError(
      "verify.manifest-not-found",
      "Could not resolve a harness directory. Pass --harness <dir> pointing to the control root .mstar directory.",
      { cwd: context.cwd },
    );
  }
  return resolved;
}

function failed(id: string, error: unknown, context: InvocationContext): CommandEnvelope<never> {
  if (!(error instanceof VerificationError)) {
    const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
    if (code === undefined) return unexpectedThrowFailure(id, error, context);
    return refusalEnvelope({
      command: id,
      status: "refused",
      code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      recovery: "Verify the control root directory path, then inspect state with mstar verify status --workflow <workflow-id> --harness <dir>.",
    });
  }
  // reachability: manual — each VerificationError code names the exact verb recovery matching the live verify --help flags.
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: error.code,
    exitCode: 1,
    message: error.message,
    details: error.details,
    recovery: error.code === "verify.manifest-not-found"
      ? "Initialize verification state with mstar verify init --workflow <workflow-id> --plan <plan-id> --plan-file <abs-path>, then retry."
      : error.code === "verify.manifest-conflict"
        ? "Inspect the existing manifest with mstar verify status --workflow <workflow-id>, then rerun mstar verify init --workflow <workflow-id> --plan <plan-id> --plan-file <abs-path> with the matching plan id and cadence or use a distinct --workflow id."
        : error.code === "verify.unsupported-cadence"
          ? "Use mstar verify only for plans declaring verification_cadence: sync-checkpoint or async-sidecar in frontmatter, then rerun mstar verify init --workflow <workflow-id> --plan <plan-id> --plan-file <abs-path>."
          : error.code === "verify.packet-contaminated"
            ? "Capture a clean observation file outside /review/ without source files, diff markers, or QC/feedback text, then retry mstar verify packet --workflow <workflow-id> --cp <CPk> --observation <abs-path>."
            : error.code === "verify.attempt-duplicate"
              ? "Inspect recorded attempts with mstar verify status --workflow <workflow-id>, then retry with a fresh --attempt-id or omit --attempt-id to auto-allocate the next sequence id."
              : error.code === "verify.memo-not-found"
                ? "Inspect recorded Steering Memos with mstar verify status --workflow <workflow-id>, then retry mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                : error.code === "verify.memo-already-resolved"
                  ? "Inspect the resolved memo with mstar verify status --workflow <workflow-id>; resolved memos are immutable, so record a new attempt with mstar verify record --workflow <workflow-id> --cp <CPk> --cp-sha <sha> --verdict <verdict> --report <abs-path> if verification changed."
                  : error.code === "verify.recovery-invalid"
                    ? "Supply --recovery-attempt <attempt-id> pointing to an on-track attempt for the same CP with --disposition fixed-and-reverified, or supply a non-empty --reason for plan-reopened or owner-waived, then retry mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                    : id === "verify.init"
                      ? "Correct the inputs and rerun mstar verify init --workflow <workflow-id> --plan <plan-id> --plan-file <abs-path>."
                      : id === "verify.packet"
                        ? "Correct the inputs and rerun mstar verify packet --workflow <workflow-id> --cp <CPk> --observation <abs-path> (or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
                        : id === "verify.record"
                          ? "Correct the inputs and rerun mstar verify record --workflow <workflow-id> --cp <CPk> --cp-sha <sha> --verdict <on-track|impl-drift|goal-or-assumption-break|evidence-missing> --report <abs-path>."
                          : id === "verify.resolve-memo"
                            ? "Correct the inputs and rerun mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                            : "Correct the inputs and rerun mstar verify status --workflow <workflow-id>.",
  });
}

async function execute(id: string, input: VerifyInput, context: InvocationContext): Promise<CommandEnvelope> {
  const verb = id.slice("verify.".length) as VerifyVerb;
  const schema = inputSchemas[verb];
  if (schema === undefined) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: `Unsupported verify command: ${id}`,
    });
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalidInput(id, parsed.error, input);
  const data = parsed.data;
  try {
    const harnessRoot = resolveVerifyHarness(context, data.harness);
    if (verb === "init") {
      return ok(id, initVerification({
        harnessRoot,
        workflowId: data.workflow ?? "",
        planId: data.plan ?? "",
        planFilePath: data.planFile ?? "",
        ...(data.baseSha === undefined ? {} : { baseSha: data.baseSha }),
      }));
    }
    if (verb === "packet") {
      return ok(id, buildVerificationPacket({
        harnessRoot,
        workflowId: data.workflow ?? "",
        cp: data.cp ?? "",
        ...(data.observation === undefined ? {} : { observationPath: data.observation }),
        ...(data.baseObservation === undefined ? {} : { baseObservationPath: data.baseObservation }),
        ...(data.cpObservation === undefined ? {} : { cpObservationPath: data.cpObservation }),
        ...(data.inSlice === undefined ? {} : { inSliceClaims: data.inSlice }),
        ...(data.deferred === undefined ? {} : { deferredExclusions: data.deferred }),
        ...(data.attemptId === undefined ? {} : { attemptId: data.attemptId }),
      }));
    }
    if (verb === "record") {
      return ok(id, recordVerification({
        harnessRoot,
        workflowId: data.workflow ?? "",
        cp: data.cp ?? "",
        cpSha: data.cpSha ?? "",
        verdict: data.verdict as VerificationVerdict,
        reportPath: data.report ?? "",
        ...(data.packet === undefined ? {} : { packetPath: data.packet }),
        ...(data.baseObservation === undefined ? {} : { baseObservationPath: data.baseObservation }),
        ...(data.cpObservation === undefined ? {} : { cpObservationPath: data.cpObservation }),
        ...(data.attemptId === undefined ? {} : { attemptId: data.attemptId }),
        ...(data.counterexample === undefined ? {} : { counterexample: data.counterexample }),
        ...(data.gap === undefined ? {} : { gap: data.gap }),
        ...(data.scope === undefined ? {} : { scope: data.scope }),
      }));
    }
    if (verb === "resolve-memo") {
      return ok(id, resolveSteeringMemo({
        harnessRoot,
        workflowId: data.workflow ?? "",
        memoId: data.memo ?? "",
        disposition: data.disposition as MemoDisposition,
        ...(data.recoveryAttempt === undefined ? {} : { recoveryAttemptId: data.recoveryAttempt }),
        ...(data.reason === undefined ? {} : { reason: data.reason }),
      }));
    }
    return ok(id, inspectVerification({
      harnessRoot,
      workflowId: data.workflow ?? "",
      ...(data.planFile === undefined ? {} : { planFilePath: data.planFile }),
    }));
  } catch (error) {
    return failed(id, error, context);
  }
}

const contract: Record<VerifyVerb, {
  path: string[];
  options: { key: string; flags: string; required: boolean; help?: string }[];
  effects: CommandDefinition["effects"];
  description: string;
}> = {
  init: {
    path: ["verify", "init"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true },
      { key: "plan", flags: "--plan <id>", required: true },
      { key: "planFile", flags: "--plan-file <abs-path>", required: true },
      { key: "baseSha", flags: "--base-sha <sha>", required: false },
      { key: "harness", flags: "--harness <dir>", required: false },
    ],
    effects: ["read", "write"],
    description: "Initialize or refresh verification state under <harness>/evidence/<workflow-id>/ for a sync-checkpoint or async-sidecar plan.",
  },
  packet: {
    path: ["verify", "packet"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true },
      { key: "cp", flags: "--cp <CPk>", required: true },
      { key: "observation", flags: "--observation <abs-path>", required: false, help: "Observation file for sync-checkpoint plans." },
      { key: "baseObservation", flags: "--base-observation <abs-path>", required: false, help: "Baseline observation file for async-sidecar plans." },
      { key: "cpObservation", flags: "--cp-observation <abs-path>", required: false, help: "Checkpoint observation file for async-sidecar plans." },
      { key: "inSlice", flags: "--in-slice <text>", required: false },
      { key: "deferred", flags: "--deferred <text>", required: false },
      { key: "attemptId", flags: "--attempt-id <id>", required: false },
      { key: "harness", flags: "--harness <dir>", required: false },
    ],
    effects: ["read", "write"],
    description: "Build an isolated, contamination-checked blind verification packet containing only the Goal Contract and observations.",
  },
  record: {
    path: ["verify", "record"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true },
      { key: "cp", flags: "--cp <CPk>", required: true },
      { key: "cpSha", flags: "--cp-sha <sha>", required: true },
      { key: "verdict", flags: "--verdict <on-track|impl-drift|goal-or-assumption-break|evidence-missing>", required: true },
      { key: "report", flags: "--report <abs-path>", required: true },
      { key: "packet", flags: "--packet <abs-path>", required: false },
      { key: "baseObservation", flags: "--base-observation <abs-path>", required: false },
      { key: "cpObservation", flags: "--cp-observation <abs-path>", required: false },
      { key: "attemptId", flags: "--attempt-id <id>", required: false },
      { key: "counterexample", flags: "--counterexample <text>", required: false },
      { key: "gap", flags: "--gap <text>", required: false },
      { key: "scope", flags: "--scope <text>", required: false },
      { key: "harness", flags: "--harness <dir>", required: false },
    ],
    effects: ["read", "write"],
    description: "Record an immutable verification attempt, emit a Steering Memo on drift or assumption break, and refresh digest artifacts.",
  },
  "resolve-memo": {
    path: ["verify", "resolve-memo"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true },
      { key: "memo", flags: "--memo <memo-id>", required: true },
      { key: "disposition", flags: "--disposition <fixed-and-reverified|plan-reopened|owner-waived>", required: true },
      { key: "recoveryAttempt", flags: "--recovery-attempt <attempt-id>", required: false, help: "Required when disposition is fixed-and-reverified; must reference an on-track attempt for the same CP." },
      { key: "reason", flags: "--reason <text>", required: false, help: "Required when disposition is plan-reopened or owner-waived." },
      { key: "harness", flags: "--harness <dir>", required: false },
    ],
    effects: ["read", "write"],
    description: "Resolve an open Steering Memo with recovery proof or rationale while keeping failing attempts immutable.",
  },
  status: {
    path: ["verify", "status"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true },
      { key: "planFile", flags: "--plan-file <abs-path>", required: false },
      { key: "harness", flags: "--harness <dir>", required: false },
    ],
    effects: ["read"],
    description: "Inspect verification manifest state, disk-scanned open Steering Memos, and optional cadence gate readiness.",
  },
};

export function getVerifyCommandDefinitions(): readonly CommandDefinition[] {
  return verbs.map((verb): CommandDefinition<VerifyInput, unknown> => {
    const id = `verify.${verb}`;
    const shape = contract[verb];
    return {
      id,
      cli: { path: shape.path, arguments: [], options: shape.options },
      input: inputSchemas[verb],
      rootInputs: ["harness"],
      output: commandEnvelopeSchema,
      effects: shape.effects,
      description: shape.description,
      execute: (input, context) => execute(id, input, context),
    };
  });
}

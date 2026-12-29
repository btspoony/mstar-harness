import {
  PlanboardError,
  addPlanboardEntry,
  checkPlanboard,
  prunePlanboard,
  removePlanboardEntry,
} from "@mstar-harness/engine/collaboration";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";

const nonBlank = z.string().refine((value) => value.trim() !== "", "must be a non-empty string");
const harness = { key: "harness", flags: "--harness <abs>", required: false, help: "Absolute control harness root directory containing planboard.md." };

const showSchema = z.object({ harness: z.string().optional(), json: z.boolean().optional() }).strict();
const addSchema = z.object({
  text: nonBlank,
  issue: nonBlank.optional(),
  evidence: nonBlank.optional(),
  reviewAfter: nonBlank.optional(),
  harness: z.string().optional(),
}).strict();
const doneSchema = z.object({ selector: nonBlank, harness: z.string().optional() }).strict();
const pruneSchema = z.object({ dryRun: z.boolean().optional(), harness: z.string().optional() }).strict();

type PlanboardInput = Partial<z.infer<typeof showSchema> & z.infer<typeof addSchema> & z.infer<typeof doneSchema> & z.infer<typeof pruneSchema>>;

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

function resolveHarness(input: { harness?: string }, context: InvocationContext): string | null {
  return resolveProcessHarnessDir(context.cwd, input.harness) ?? context.controlRoot ?? null;
}

function failure(id: string, error: unknown, context: InvocationContext): CommandEnvelope<never> {
  const facts = engineErrorFacts(error);
  if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
  const message = error instanceof Error ? error.message : String(error);
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: facts.code,
    exitCode: 1,
    message,
    details: facts.details,
    recovery: "Inspect the board with `mstar planboard show --help`, then retry the corrected planboard command.",
  });
}

async function executePlanboard(id: string, input: PlanboardInput, context: InvocationContext): Promise<CommandEnvelope> {
  try {
    const harnessDir = resolveHarness(input, context);
    if (harnessDir === null) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "planboard.harness-unresolved",
        exitCode: 1,
        message: `No control harness resolved from ${context.cwd}, so there is no board to read.`,
        details: { cwd: context.cwd, harness: input.harness ?? null },
        recovery: "Name the harness: `mstar planboard show --harness <abs>`, or run `mstar harness paths` to print that path.",
      });
    }
    if (id === "planboard.show") {
      const parsed = showSchema.parse(input);
      const result = await checkPlanboard({ harnessDir });
      return ok(id, { ...result, json: parsed.json === true });
    }
    if (id === "planboard.add") {
      const parsed = addSchema.parse(input);
      return ok(id, addPlanboardEntry({
        harnessDir,
        text: parsed.text,
        ...(parsed.issue === undefined ? {} : { issueId: parsed.issue }),
        ...(parsed.evidence === undefined ? {} : { evidence: parsed.evidence }),
        ...(parsed.reviewAfter === undefined ? {} : { reviewAfter: parsed.reviewAfter }),
      }));
    }
    if (id === "planboard.done") {
      const parsed = doneSchema.parse(input);
      return ok(id, removePlanboardEntry(harnessDir, parsed.selector));
    }
    if (id === "planboard.prune") {
      const parsed = pruneSchema.parse(input);
      return ok(id, await prunePlanboard(harnessDir, { dryRun: parsed.dryRun === true }));
    }
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: `Unsupported planboard command: ${id}`,
      recovery: "Run `mstar planboard show --help` to list planboard show, add, done and prune.",
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return refusalEnvelope({
        command: id,
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
        message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "),
        recovery: "Correct the inputs and rerun `mstar planboard show --help` for the accepted flags.",
      });
    }
    if (error instanceof PlanboardError) return failure(id, error, context);
    return failure(id, error, context);
  }
}

export function getPlanboardCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: "planboard.show",
      cli: { path: ["planboard", "show"], arguments: [], options: [harness, { key: "json", flags: "--json", required: false, help: "Emit the findings envelope as machine-readable JSON." }] },
      input: showSchema,
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "Read {HARNESS_DIR}/planboard.md and report its pointers and drift (malformed, stale, missing, overdue, unverified). Writes nothing and exits 0 for every finding class.",
      execute: (input, context) => executePlanboard("planboard.show", input as PlanboardInput, context),
    },
    {
      id: "planboard.add",
      cli: {
        path: ["planboard", "add"],
        arguments: [{ key: "text", required: true, variadic: false }],
        options: [
          { key: "issue", flags: "--issue <id>", required: false, help: "Add a captured pointer line for this issue id; <text> becomes its ordering reason." },
          { key: "evidence", flags: "--evidence <token>", required: false, help: "Optional candidate evidence token (path, ADR name or issue id); omit for a quick note." },
          { key: "reviewAfter", flags: "--review-after <date>", required: false, help: "Board review date; auto-creates the board with today + 14 days when absent." },
          harness,
        ],
      },
      input: addSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Add one captured issue pointer or candidate to planboard.md, creating the board with a default review_after when absent.",
      execute: (input, context) => executePlanboard("planboard.add", input as PlanboardInput, context),
    },
    {
      id: "planboard.done",
      cli: {
        path: ["planboard", "done"],
        arguments: [{ key: "selector", required: true, variadic: false }],
        options: [harness],
      },
      input: doneSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Remove one planboard entry by line number, issue id or unique substring; refuses an ambiguous selector and lists matching lines.",
      execute: (input, context) => executePlanboard("planboard.done", input as PlanboardInput, context),
    },
    {
      id: "planboard.prune",
      cli: {
        path: ["planboard", "prune"],
        arguments: [],
        options: [harness, { key: "dryRun", flags: "--dry-run", required: false, help: "Report the stale and missing entries without rewriting the board." }],
      },
      input: pruneSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Remove stale (closed/resolved/waived/duplicate/superseded) and missing captured entries from planboard.md in one shot.",
      execute: (input, context) => executePlanboard("planboard.prune", input as PlanboardInput, context),
    },
  ];
}

import fs, { realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { resolveProcessHarnessDir, readMainWorktree } from "@mstar-harness/engine/kernel";
import type { WorkflowSnapshot } from "@mstar-harness/engine/kernel";
import { pickReviewBranchName, preflightChangeset } from "@mstar-harness/engine/review-qc";
import { RUN_ORIGIN_ENV, ResumeRefusal, SddScriptError, cancelResumeBoundary, checkSddAction, classifyRunOutcome, createRunResourceContext, isTerminalSnapshot, observeRunBoundary, readRunCapacity, readRunOrigin, recordResumeBoundary, resolveSddExecutionContext, readExecutionCleanupState, planWorktreeCleanup, shellQuote } from "@mstar-harness/engine/workflow";
import type { CleanupDecision, CleanupFacts, CleanupOperationClaims, CleanupTarget, RunCapacity, RunOrigin, RunResourceContext, RunResumeHandle, RunSupervision, ResumeRefusalCode, SddExecutionContext } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";
import { refusalEnvelope } from "../envelope.js";
import { formatRecoveryArgv, renderRecovery } from "../refusal-recovery.js";
import type { ProcessResult } from "../effects/process.js";
import { unexpectedThrowFailure } from "./family-refusal.js";
import type { ReviewCommand } from "./pr-review.js";

type Input = { context?: string; argv?: string[]; task?: string; operation?: string; taskReview?: "selected" | "none"; workflow?: string; harness?: string; apply?: boolean; remote?: boolean; allWorkflows?: boolean; worktree?: string[]; verbose?: boolean; path?: string; reportSaved?: boolean; pr?: string; branch?: string; diff?: boolean; workingTree?: boolean; commit?: string; targetPath?: string };
const execArgvSchema = z.array(z.string()).min(1);
const taskReviewHelp = "The plan's per-task review policy for the recorded boundary: omitted, each ledger row verifies the unit by its own clause; `selected` accepts only a `review clean, review: task-N-review.md` row and `none` only a `review mode: none` row. Never infer it from the ledger.";
const cleanupWorktreeSchema = z.array(z.string());
const execTaskSchema = z.string().refine((value) => {
  const task = Number(value);
  return Number.isInteger(task) && task >= 1;
}, "must be a positive integer");
const execInput = z.object({
  context: z.string(),
  argv: execArgvSchema,
  task: execTaskSchema.optional(),
  operation: z.string().refine((value) => value.trim() !== "", "must be a non-empty string").optional(),
  taskReview: z.enum(["selected", "none"]).optional(),
}).strict() as z.ZodType<Input>;
// see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - a recorded attempt needs both halves or resume can reconcile neither; stating them as requirements reports them with any independent missing field in one envelope.
const execRequirements: readonly CommandRequirement[] = (["cli", "mcp"] as const).flatMap((route) => [
  { name: "task", ownership: "caller" as const, route, required: true, condition: { field: "operation", present: true } },
  { name: "operation", ownership: "caller" as const, route, required: true, condition: { field: "task", present: true } },
  { name: "task", ownership: "caller" as const, route, required: true, condition: { field: "taskReview", present: true } },
  { name: "operation", ownership: "caller" as const, route, required: true, condition: { field: "taskReview", present: true } },
]);
const cleanupInput = z.object({ workflow: z.string().min(1), harness: z.string().optional(), apply: z.boolean().optional(), remote: z.boolean().optional(), worktree: cleanupWorktreeSchema.optional(), allWorkflows: z.boolean().optional(), verbose: z.boolean().optional() }) as z.ZodType<Input>;
const prepareObject = z.object({ pr: z.string().optional(), branch: z.string().optional(), diff: z.boolean().optional(), workingTree: z.boolean().optional(), commit: z.string().optional(), targetPath: z.string().optional() });
/**
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 * The review worktree-preparation contract published by `review.prepare`;
 * one declaration keeps its fields, help and effects in one place.
 */
export const reviewPrepareDefinition = {
  input: prepareObject,
  options: [
    { key: "pr", flags: "--pr <n>", required: false, help: "Prepare review materials from a pull request number." },
    { key: "branch", flags: "--branch <name>", required: false, help: "Prepare review materials from a branch ref." },
    { key: "diff", flags: "--diff", required: false, help: "Prepare review materials from a diff range." },
    { key: "workingTree", flags: "--working-tree", required: false, help: "Prepare review materials from uncommitted working-tree changes." },
    { key: "commit", flags: "--commit <sha>", required: false, help: "Prepare review materials from a single commit SHA." },
    { key: "targetPath", flags: "--path <dir>", required: false, help: "Optional target directory for the isolated review worktree." },
  ],
  effects: ["read", "write", "process"],
  description: "Create an isolated review worktree: resolve the base, fetch explicit refs, run one admitted input mode, compute its diff basis inside the worktree, and write an identity-bound sidecar and diff snapshot.",
} as const satisfies Readonly<{ input: z.ZodType; options: CommandDefinition["cli"]["options"]; effects: CommandDefinition["effects"]; description: string }>;
/** see packages/commands/src/families/process.ts (setupReviewWorktree) — the inputs preparation consumes, resolved at execution. */
export type ReviewPrepareInput = Readonly<{ pr?: string; branch?: string; diff?: boolean; workingTree?: boolean; commit?: string; targetPath?: string }>;

function ok(id: string, data: unknown): CommandEnvelope { return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data }; }
export function failure(id: string, error: unknown, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  const details = error !== null && typeof error === "object" && "details" in error
    && error.details !== null && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Record<string, unknown>
    : undefined;
  if (error instanceof SddScriptError && error.exitCode === 2) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message, ...(details === undefined ? {} : { details }) });
  if (error instanceof SddScriptError) {
    // see packages/engine/src/domains/workflow/sdd.ts (ProgressLedgerReadError) - the operator can restore the named ledger, so the generic script-error branch must not flatten this refusal.
    if ("code" in error && error.code === "resume.ledger-unreadable") return refusalEnvelope({
      command: id,
      status: "refused",
      code: "resume.ledger-unreadable",
      exitCode: 1,
      message,
      ...(details === undefined ? {} : { details }),
      recovery: "Run mstar sdd exec --context <absolute-json> -- <executable> [args...] first. Restore read access to the progress.md named in the message (it exists but cannot be read); the saved checkpoint is preserved and no child was started.",
    });
    return { version: 1, command: id, status: "error", code: `${id}.refused`, exitCode: error.exitCode, message, ...(details === undefined ? {} : { details }) };
  }
  if (error !== null && typeof error === "object" && "exitCode" in error && typeof error.exitCode === "number") {
    return { version: 1, command: id, status: "error", code: "command.child-failed", exitCode: error.exitCode, message, ...(details === undefined ? {} : { details }) };
  }
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  // A known SddScriptError/child-exit outcome above keeps its contract; only an
  // uncoded throw with the invocation context is classified. A cleanup blocker
  // the operator can repair arrives with its own `worktree.cleanup.refused` code,
  // so an uncoded cleanup throw is an unexpected fault here.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (code === undefined && context !== undefined) return unexpectedThrowFailure(id, error, context);
      return refusalEnvelope({ command: id, status: "refused", code: code ?? `${id}.refused`, exitCode: 1, message, ...(details === undefined ? {} : { details }) , recovery: code === "sdd.exec.run-origin-missing"
        ? "No operation can add an origin to an already-running lead. Managed lead: restart it through mstar session run --workflow <id> <argv>, which publishes MSTAR_RUN_ORIGIN. Standalone lead: mstar session origin --shell, which prints exactly the one export line to run; execute it in the launcher's environment and restart the standalone launcher, which begins a new run, and the old process's elapsed time cannot be carried over. Then rerun mstar sdd exec --context <absolute-json> -- <executable> [args...]."
          : code === "sdd.exec.run-origin-invalid"
            ? "Replace MSTAR_RUN_ORIGIN in the launcher's environment with the JSON {runId, startedAt} the lead published (no operation can change a running lead's environment). If no valid value is recoverable: standalone lead, mstar session origin --shell, which prints exactly the one export line to run; execute it in the launcher's environment and restart the standalone launcher, which begins a new run, and the old process's elapsed time is not preserved. Managed lead, unset MSTAR_RUN_ORIGIN and start the lead through mstar session run --workflow <id> <argv>. Then rerun mstar sdd exec --context <absolute-json> -- <executable> [args...]."
            : code === "sdd.exec.run-capacity-invalid"
              ? "Replace MSTAR_RUN_CAPACITY in the launcher's environment with the JSON {limitId, remaining, unit, measurementSource} the host published, or unset it to execute without a measured capacity (the command then reports capacity unsupported). Then rerun mstar sdd exec --context <absolute-json> -- <executable> [args]."
              : id === "sdd.exec"
        ? "Verify the admitted executable, feature-worktree context, working directory, and child environment. Run mstar sdd exec <command> <args...>."
        : code === "prreview.setup.probe-signaled"
          ? `A signal-terminated optional probe leaves the base unknown, so no fallback base is assumed. Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
          : id === "worktree.cleanup" && code === "store.corrupt"
          // A malformed stored row is evidence, never something a live edit
          // repairs: preserve the bytes and rebuild the disposable execution
          // store in a clone of the SAME repository.
          // see docs/specs/architecture/store-authority.md
          ? "Preserve the store.db exactly where it is and inspect it with the release that wrote it; execution state is disposable. To continue work, clone the same repository into a fresh directory, create <new-clone-root>/.mstar, adopt the published collaboration authority with mstar store collaboration adopt --harness <new-clone-root>/.mstar --expect-store <store-id> (adoption precedes init, which never adopts an active authority), then run mstar harness init <new-clone-root> and mstar store init --harness <new-clone-root>/.mstar. Leave the original checkout and its store.db untouched. When the store is readable, a terminal workflow's own execution rows are removed without touching anything else with mstar workflow cleanup --workflow <id> --reason <text>, after its promotion is proven."
          // The registry answers `worktree.cleanup.refused`; every other code this
          // entry can raise keeps the cleanup sentence.
          // see packages/commands/src/refusal-recovery.ts (renderRecovery)
          : id === "worktree.cleanup"
            ? "Correct the reported ownership, merge-evidence, checkout, or worktree-state blocker before cleanup. Run mstar worktree cleanup --workflow <workflow-id>."
            : `Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`,
      });
}

/** A child launch only ever reads the origin its lead published; it never mints
 * one. Missing or invalid inheritance is refused before any child starts.
 * see packages/engine/src/domains/workflow/run-outcome.ts (RUN_ORIGIN_ENV) */
function inheritedRunOrigin(env: Readonly<Record<string, string | undefined>>): RunOrigin {
  let origin: RunOrigin | undefined;
  try {
    origin = readRunOrigin(env);
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { code: "sdd.exec.run-origin-invalid" });
  }
  if (origin === undefined) throw Object.assign(new Error(`sdd exec needs the run origin its lead published in ${RUN_ORIGIN_ENV}, and this invocation inherits none. No child was started, and no operation can add the origin to an already-running lead.`), { code: "sdd.exec.run-origin-missing" });
  return origin;
}

/** see packages/engine/src/domains/workflow/run-outcome.ts (RUN_CAPACITY_ENV) */
function inheritedRunCapacity(env: Readonly<Record<string, string | undefined>>): RunCapacity | undefined {
  try {
    return readRunCapacity(env);
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { code: "sdd.exec.run-capacity-invalid" });
  }
}

/** The one supported repair for each resume cause a launch can refuse with; no arm may name a route that refuses again with the same code.
 * see packages/engine/src/domains/workflow/run-resume.ts (ResumeRefusalCode) */
function resumeRefusalRecovery(code: ResumeRefusalCode): string {
  switch (code) {
    case "resume.unknown-task":
      return "The message lists the plan's declared units. Pass a declared task and the operation id that pairs with it: mstar sdd exec --context <path> --task <declared-task> --operation <operation-id> -- <executable> [args...].";
    case "resume.no-unfinished-unit":
      return "Every declared task is verified, so no unfinished unit remains in this plan. Declare the next unit as a Task heading in the plan file, then launch it: mstar sdd exec --context <path> --task <declared-task> --operation <operation-id> -- <executable> [args...].";
    case "resume.plan-unsupported":
      return "Declare the plan's units as Task headings in the plan file the message names, then rerun mstar sdd exec --context <path> --task <declared-task> --operation <operation-id> -- <executable> [args...].";
    case "resume.plan-mismatch":
      return "This SDD directory's checkpoint belongs to another plan, so it never moves under this one. Run mstar sdd resume --context <path-of-the-recorded-plan> for the plan whose id the message names; reset refuses a foreign checkpoint.";
    case "resume.ambiguous-operation":
      return "Settle the recorded operation before launching another unit: mstar sdd checkpoint --context <path> --phase settled --task <task> --operation <operation-id> --outcome <status>. Inspect the unfinished units' effects, then rebuild with mstar sdd resume --context <path> --reset --reconciled.";
    case "resume.missing-operation":
    case "resume.missing-task":
    case "resume.operation-mismatch":
      return "Record the attempt before launching the unit, then settle that operation: mstar sdd checkpoint --context <path> --phase started --task <task> --operation <operation-id>, then mstar sdd checkpoint --context <path> --phase settled --task <task> --operation <operation-id> --outcome <status>.";
    case "resume.invalid-boundary":
      return "Pass the outcome only with the settled boundary it belongs to: mstar sdd checkpoint --context <path> --phase settled --task <task> --operation <operation-id> --outcome <status>.";
    case "resume.corrupt":
    case "resume.unreconciled-corrupt":
      return "Rebuild the checkpoint once you inspected the plan's unfinished units: mstar sdd resume --context <path> --reset --reconciled.";
    case "resume.ledger-unreadable":
      return "The progress.md named in the message exists but cannot be read; make that file readable again, then rerun mstar sdd exec --context <path> -- <executable> [args...]; the saved checkpoint is preserved and no child was started.";
    case "resume.busy":
      return "The checkpoint lock is held by another process and is reclaimed once it is stale. The same launch then runs: mstar sdd exec --context <path> --task <task> --operation <operation-id> -- <executable> [args...].";
    default:
      throw new Error(`unhandled resume refusal ${code satisfies never}`);
  }
}

function definitions(): readonly CommandDefinition[] {
  const make = (id: string, input: z.ZodType<Input>, args: CommandDefinition["cli"]["arguments"], options: CommandDefinition["cli"]["options"], effects: CommandDefinition["effects"], description: string, execute: (input: Input, context: InvocationContext) => Promise<CommandEnvelope>, requirements?: readonly CommandRequirement[]): CommandDefinition<Input, unknown> => ({
    id,
    cli: { path: id.split(".").map((part) => part.replace("-", " ")).flatMap((part) => part.split(" ")), arguments: args, options },
    input,
    ...(id === "sdd.exec"
      ? { payloads: { argv: { schema: execArgvSchema } } }
      : id === "worktree.cleanup"
        ? { payloads: { worktree: { schema: cleanupWorktreeSchema } } }
        : {}),
    ...(requirements === undefined ? {} : { requirements }),
    output: commandEnvelopeSchema,
    effects,
    description,
    execute,
  });
  return [
    make("sdd.exec", execInput, [{ key: "argv", required: true, variadic: true }], [{ key: "context", flags: "--context <path>", required: false, help: "Absolute path to the resolved SDD execution context JSON." }, { key: "task", flags: "--task <number>", required: false, help: "With --operation, record this unit's attempt in the resume checkpoint before spawning and settle it after; one plan records one in-flight unit at a time, and an interrupted launch stays started for reconciliation." }, { key: "operation", flags: "--operation <id>", required: false, help: "The attempt id recorded with --task, and the id mstar sdd resume and --phase settled name." }, { key: "taskReview", flags: "--task-review <selected|none>", required: false, help: taskReviewHelp }], ["read", "validate", "process"], "Run an admitted literal argv child in the SDD feature worktree. The launch requires the run origin its lead published in MSTAR_RUN_ORIGIN: mstar session run establishes it for a managed lead's restart, and a standalone launcher runs the single export line mstar session origin --shell prints before starting (without --shell, session origin prints the JSON envelope). No operation changes an already-running lead's environment, so either route is a restart that begins a new run and does not preserve the old process's elapsed time. A missing or invalid origin is refused before the child starts. --task with --operation makes the launch resumable: the attempt is recorded before any effect, a normal exit settles it, and a cancel or a signal-terminated child leaves it to reconcile. The result reports the same run context and its resume handle, the observed signal or exit status, and whether the supervisor could report a cap or timeout.", async (input, invocation) => {
      try {
        if (!input.context || !path.isAbsolute(input.context)) throw new SddScriptError("usage: sdd exec --context <absolute.json> -- <executable> [args...]", 2);
        if (!input.argv?.length) throw new SddScriptError("argv after -- must include the child executable", 2);
        const decoded: unknown = JSON.parse(fs.readFileSync(input.context, "utf8"));
        if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) throw new SddScriptError("context file must contain a JSON object", 2);
        const context = await resolveSddExecutionContext(decoded as SddExecutionContext);
        const gate = checkSddAction(context, { kind: "launch", cwd: invocation.cwd });
        if (!gate.ok) throw new SddScriptError(gate.violations.map(({ code, message }) => `${code}: ${message}`).join("; "), 1);
        if (invocation.signal.aborted) throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
        const origin = inheritedRunOrigin(process.env);
        const capacity = inheritedRunCapacity(process.env);
        // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - the attempt is recorded before any child effect is possible, so an interrupted launch leaves a named operation resume must reconcile.
        const attempt = input.task === undefined || input.operation === undefined
          ? undefined
          : { task: Number(input.task), operationId: input.operation };
        if (attempt !== undefined) {
          recordResumeBoundary({ planId: context.planId, planFile: context.planFile, sddDir: context.sddDir, run: origin, phase: "started", task: attempt.task, operationId: attempt.operationId, ...(input.taskReview === undefined ? {} : { taskReview: input.taskReview }) });
        }
        let child: ProcessResult;
        try {
          child = await invocation.effects.spawn({ argv: input.argv, cwd: context.featureCwd, env: { ...(process.env as Record<string, string>), [RUN_ORIGIN_ENV]: JSON.stringify(origin) }, signal: invocation.signal });
        } catch (error) {
          // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) — the spawn failed before any child existed, so the pre-spawn attempt had no effect and is rolled back; when the rollback cannot claim the record, the spawn failure stays the reported cause.
          if (attempt !== undefined) {
            try {
              cancelResumeBoundary({ planId: context.planId, sddDir: context.sddDir, task: attempt.task, operationId: attempt.operationId });
            } catch {}
          }
          throw error;
        }
        // see packages/engine/src/domains/workflow/run-outcome.ts (RUN_ORIGIN_ENV) — the child inherits this ONE origin and the lead reads the same start off the result, so their elapsed times share an origin.
        // see packages/engine/src/domains/workflow/run-outcome.ts (RunObservation) \u2014 a cancellation stays the observed interruption even when its child handles the cancellation and exits 0, so it is never completed.
        const cancelled = invocation.signal.aborted;
        const supervision: RunSupervision = child.timeout === undefined
          ? { supported: false, reason: "the process supervisor reports exitCode and signal only; it supplies no cap or wall-clock timeout fact, so an observed signal is reported as an interruption and never as a timeout" }
          : { supported: true, timeout: child.timeout };
        const resume: RunResumeHandle = attempt === undefined
          ? { supported: false, reason: "this launch paired no --task/--operation, so it recorded no unit attempt for resume to reconcile; pass both to make an interrupted child resumable" }
          : { supported: true, handle: attempt.operationId };
        const now = Date.now();
        let runContext: RunResourceContext;
        try {
          runContext = createRunResourceContext({ runId: origin.runId, startedAt: origin.startedAt, now, capacity, resume });
        } catch (error) {
          // see packages/engine/src/domains/workflow/run-outcome.ts (createRunResourceContext) - the child already ran, so an unmeasurable clock names its own cause instead of discarding the child's output.
          throw Object.assign(new Error(`${error instanceof Error ? error.message : String(error)} \u2014 the child's own result is preserved in details`), {
            code: "sdd.exec.run-clock-invalid",
            details: { stdout: child.stdout, stderr: child.stderr, signal: child.signal, exitCode: child.exitCode },
          });
        }
        // see packages/engine/src/domains/workflow/run-outcome.ts (observeRunBoundary) \u2014 the supervisor's timeout and a measured cap come from the boundary that observed them, not from this call site.
        const observations = observeRunBoundary({ context: runContext, supervision, ended: !cancelled && child.signal === null && child.exitCode !== null });
        if (cancelled) observations.push({
          kind: "interrupted",
          observed: child.signal !== null
            ? `the caller cancelled the invocation; ${child.signal} terminated the child`
            : child.exitCode !== null
              ? `the caller cancelled the invocation; the child exited with status ${child.exitCode}`
              : "the caller cancelled the invocation before the child reported its status",
        });
        else if (child.signal !== null) observations.push({ kind: "interrupted", observed: `${child.signal} terminated the child` });
        const outcome = observations.length === 0 ? undefined : classifyRunOutcome(observations);
        // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - a cancelled launch keeps its attempt recorded as started: nobody inspected what the child wrote, so settling it here would claim an outcome the caller did not observe. A signal-terminated child is the same unverified state: only a normal exit settles itself.
        let settlement: string | undefined;
        if (attempt !== undefined && !cancelled && child.signal === null && child.exitCode !== null && outcome !== undefined) {
          try {
            recordResumeBoundary({ planId: context.planId, planFile: context.planFile, sddDir: context.sddDir, run: origin, phase: "settled", task: attempt.task, operationId: attempt.operationId, outcome: outcome.status, ...(input.taskReview === undefined ? {} : { taskReview: input.taskReview }) });
          } catch (error) {
            settlement = error instanceof Error ? error.message : String(error);
          }
        }
        const finalContext: RunResourceContext = settlement === undefined || attempt === undefined
          ? runContext
          : { ...runContext, resume: { supported: false, reason: `operation ${attempt.operationId} stays recorded as started: ${settlement}` } };
        const run = { context: finalContext, supervision, ...(outcome === undefined ? {} : { outcome }) };
        // see packages/engine/src/domains/workflow/run-outcome.ts (RunOutcomeStatus) — a cancellation must not settle at 0: keep a non-zero child status (the forwarded SIGTERM case settles at 128+15) and map a clean exit to 1.
        if (cancelled) return { version: 1, command: "sdd.exec", status: "error", code: "command.cancelled", exitCode: child.exitCode === 0 || child.exitCode === null ? 1 : child.exitCode, message: child.exitCode === null ? "child cancelled" : `child cancelled after exiting with status ${child.exitCode}`, details: { stdout: child.stdout, stderr: child.stderr, signal: child.signal, exitCode: child.exitCode, run } };
        if (child.exitCode === 0) return ok("sdd.exec", { stdout: child.stdout, stderr: child.stderr, signal: child.signal, run });
        return { version: 1, command: "sdd.exec", status: "error", code: "sdd.exec.child-exit", exitCode: child.exitCode ?? 1, message: child.signal ? `child terminated by ${child.signal}` : `child exited with status ${child.exitCode}`, details: { stdout: child.stdout, stderr: child.stderr, signal: child.signal, run } };
      } catch (error) {
        // see packages/engine/src/domains/workflow/run-resume.ts (ResumeRefusal) - the boundary refuses with its own cause (a live attempt, a foreign plan), which the generic engine mapper would flatten.
        if (error instanceof ResumeRefusal) {
          const recovery = resumeRefusalRecovery(error.code);
          // see packages/commands/src/families/sdd.ts (failed) - exit 2 is the usage refusal the sibling sdd verbs publish for this class; only a non-2 cause stays refused with its own code.
          if (error.exitCode === 2) return refusalEnvelope({ command: "sdd.exec", status: "usage", code: "usage", exitCode: 2, message: error.message, recovery });
          return refusalEnvelope({ command: "sdd.exec", status: "refused", code: error.code, exitCode: error.exitCode, message: error.message, recovery });
        }
        return failure("sdd.exec", error, invocation);
      }
    }, execRequirements),
    make("worktree.cleanup", cleanupInput, [], [{ key: "workflow", flags: "--workflow <id>", required: true }, { key: "harness", flags: "--harness <path>", required: false }, { key: "apply", flags: "--apply", required: false }, { key: "remote", flags: "--remote", required: false }, { key: "worktree", flags: "--worktree <path...>", required: false, variadic: true }, { key: "allWorkflows", flags: "--all-workflows", required: false }, { key: "verbose", flags: "--verbose", required: false }], ["read", "write", "process"], "Plan and optionally execute guarded worktree/branch cleanup. Dry-run by default; apply uses ownership, merge-evidence, active-lease, checked-out, foreign, dirty, locked, and non-terminal protections.", async (input, invocation) => {
      try {
        if (!input.workflow) throw new SddScriptError("usage: worktree cleanup --workflow <id>", 2);
        return await cleanupWorktrees(input, invocation);
      } catch (error) {
        return failure("worktree.cleanup", cleanupFailure(error, input, invocation), invocation);
      }
    }),
  ];
}

export function getProcessCommandDefinitions(): readonly CommandDefinition[] { return definitions(); }
type ProcessReply = { exitCode: number | null; signal: string | null; stdout: string; stderr: string };
/** A git child exited non-zero: expected setup blockers map this; uncoded faults still classify internal.
 * see packages/commands/src/families/process.ts (failure)
 */
class GitExitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitExitError";
  }
}
class GitProbeSignalError extends Error {
  readonly code = "prreview.setup.probe-signaled";
  constructor(signal: string) {
    super(`optional git probe terminated by ${signal}`);
    this.name = "GitProbeSignalError";
  }
}
type ReplyOptions = { signalTermination?: "throw" | "empty" };
async function processReply(invocation: InvocationContext, argv: readonly string[], cwd: string, options?: ReplyOptions): Promise<ProcessReply> {
  if (invocation.signal.aborted) throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
  const result = await invocation.effects.spawn({ argv, cwd, env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), signal: invocation.signal });
  // A killed child is a cancellation only when the invocation itself was aborted;
  // SIGSEGV, SIGKILL and the like are unexpected deaths the classifier owns.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (invocation.signal.aborted) throw Object.assign(new Error("process cancelled"), { code: "command.cancelled" });
  if (result.signal !== null && options?.signalTermination !== "empty") throw new Error(`process terminated by ${result.signal}`);
  return result;
}
async function git(invocation: InvocationContext, args: readonly string[], cwd: string): Promise<string> {
  const result = await processReply(invocation, ["git", ...args], cwd);
  if (result.exitCode !== 0) throw new GitExitError(result.stderr.trim() || `git ${args.join(" ")} exited ${result.exitCode}`);
  return result.stdout.trim();
}
async function gitProbe(invocation: InvocationContext, args: readonly string[], cwd: string): Promise<string> {
  // A signal-terminated optional probe leaves the fact unknown; it must not
  // become an empty answer that a caller turns into a fallback ref.
  // see packages/commands/src/families/process.ts (processReply)
  const result = await processReply(invocation, ["git", ...args], cwd, { signalTermination: "empty" });
  if (result.signal !== null) throw new GitProbeSignalError(result.signal);
  return result.exitCode === 0 ? result.stdout.trim() : "";
}
/**
 * An expected cleanup blocker: the operator repairs the named ownership,
 * evidence, checkout or repository state and reruns. Only a thrower inside
 * `cleanupWorktrees` uses this — an uncoded throw there is an unexpected fault.
 * see packages/commands/src/families/process.ts (failure)
 */
function cleanupRefused(message: string): Error {
  return Object.assign(new Error(message), { code: "worktree.cleanup.refused" });
}
/** Apply failures keep the selected workflow and explicit resolved harness so the refusal publishes a runnable retry. see packages/commands/src/families/process.ts (cleanupRefused) */
function cleanupFailure(error: unknown, input: Input, invocation: InvocationContext): unknown {
  if (error === null || typeof error !== "object" || !("code" in error) || error.code !== "worktree.cleanup.refused") return error;
  const existing = "details" in error && isPlainObject(error.details) ? error.details : {};
  const harness = input.harness === undefined ? undefined : resolveProcessHarnessDir(invocation.cwd, input.harness) ?? input.harness;
  const details: Record<string, unknown> = {
    ...existing,
    ...(input.workflow === undefined ? {} : { workflow_id: input.workflow, selected_workflow: input.workflow }),
    ...(harness === undefined ? {} : { harness }),
  };
  return Object.assign(new Error(errorText(error)), { code: error.code, details });
}
/** One observed Git command in operator text, shell-quoted through the shared renderer. see packages/commands/src/refusal-recovery.ts (formatRecoveryArgv) */
function gitCommand(args: readonly string[]): string {
  return formatRecoveryArgv(["git", ...args]);
}
/** A cleanup read or mutation whose non-zero exit is an expected operator blocker.
 * see packages/commands/src/families/process.ts (cleanupRefused) */
async function cleanupGit(invocation: InvocationContext, args: readonly string[], cwd: string): Promise<string> {
  const result = await processReply(invocation, ["git", ...args], cwd);
  if (result.exitCode !== 0) throw cleanupRefused(result.stderr.trim() || `git ${args.join(" ")} exited ${result.exitCode}`);
  return result.stdout.trim();
}
type WorktreeRegistration = { path: string; head: string; branch: string; locked: boolean };
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
/** see packages/commands/src/families/process.ts (processReply) - a cancelled invocation keeps its own code on every
 * path, so the rollback rethrows it instead of republishing the cancellation as a retention refusal. */
function isCancellation(invocation: InvocationContext, error: unknown): boolean {
  const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
  return invocation.signal.aborted || code === "command.cancelled";
}
/**
 * The identity a review checkout must still hold: the head and branch this
 * setup created, where a detached setup claims only the empty branch its
 * registration reports. `undefined` means the registration still sits there;
 * otherwise the two identities, as the refusal reads them.
 * see packages/commands/src/families/process.ts (rollbackReviewCheckout)
 */
export function rollbackIdentityBlocker(
  created: Readonly<{ head: string; branch: string }>,
  registration: Readonly<{ head: string; branch: string }>,
): Readonly<{ created: string; observed: string }> | undefined {
  // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - a detached setup created no branch, so
  // the only branch identity it may still claim is the empty one a detached registration reports.
  const expectedBranch = created.branch === "" ? "" : `refs/heads/${created.branch}`;
  if (created.head !== "" && registration.head === created.head && registration.branch === expectedBranch) return undefined;
  return {
    created: `${created.head === "" ? "unreadable head" : created.head}${created.branch === "" ? " detached" : ` on ${created.branch}`}`,
    observed: `${registration.head === "" ? "an unreadable head" : registration.head}${registration.branch === "" ? " detached" : ` on ${registration.branch}`}`,
  };
}

// see packages/commands/src/families/process.ts (rollbackReviewCheckout)
function canonicalCheckoutPath(candidate: string): string {
  try { return realpathSync(path.resolve(candidate)).replaceAll("\\", "/"); }
  catch { return path.resolve(candidate).replaceAll("\\", "/"); }
}
// see packages/commands/src/families/process.ts (rollbackReviewCheckout)
function parseWorktreeInventory(stdout: string): WorktreeRegistration[] {
  const entries: WorktreeRegistration[] = [];
  let current: WorktreeRegistration | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: canonicalCheckoutPath(line.slice("worktree ".length)), head: "", branch: "", locked: false };
      entries.push(current);
    } else if (current === undefined) continue;
    else if (line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length).trim();
    else if (line.startsWith("branch ")) current.branch = line.slice("branch ".length).trim();
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
  }
  return entries;
}
/**
 * Remove the review checkout only while it is still the one this setup created:
 * registered at this path, at the created head and branch, clean, unlocked, and
 * holding no commit a surviving ref does not. Everything unproven is retained
 * and returned as the residual clause the refusal publishes.
 * see packages/commands/src/families/process.ts (setupReviewWorktree)
 */
type RollbackRetained = Readonly<{ clause: string; shape: string; preserveHead?: string }>;
async function rollbackReviewCheckout(invocation: InvocationContext, repoRoot: string, worktreePath: string, created: { head: string; branch: string }): Promise<RollbackRetained | undefined> {
  const retained = (reason: string, recovery: string, shape: string, preserveHead?: string): RollbackRetained => ({
    clause: `the review worktree ${worktreePath} was retained because ${reason}; ${recovery}`, shape,
    ...(preserveHead === undefined ? {} : { preserveHead }),
  });
  const unreadable = (fact: string, error: unknown): RollbackRetained => retained(`its ${fact} could not be read (${errorText(error)})`, `inspect it with ${gitCommand(["-C", worktreePath, "status", "--porcelain"])} and ${gitCommand(["-C", repoRoot, "worktree", "list", "--porcelain"])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])} once it is clean and unlocked`, "unknown");
  let inventory: WorktreeRegistration[];
  try {
    inventory = parseWorktreeInventory(await git(invocation, ["worktree", "list", "--porcelain"], repoRoot));
  } catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return retained(`the live worktree inventory could not be read (${errorText(error)})`, `inspect ${gitCommand(["-C", repoRoot, "worktree", "list", "--porcelain"])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])} once it is clean and unlocked`, "unknown");
  }
  const registration = inventory.find((entry) => entry.path === canonicalCheckoutPath(worktreePath));
  // see packages/commands/src/families/process.ts (rollbackReviewCheckout) - an absent registration gives this helper
  // no ownership, so a repeated rollback stays a no-op; a directory that outlived its registration is named instead
  // of passing as "nothing left behind".
  if (registration === undefined) {
    if (!fs.existsSync(worktreePath)) return undefined;
    return retained(`it is not a registered worktree while its directory still exists`, `inspect it with ${formatRecoveryArgv(["ls", "-a", worktreePath])} and delete it with ${formatRecoveryArgv(["rm", "-rf", worktreePath])} once nothing in it is needed; this setup has no registration to remove`, "unregistered");
  }
  if (registration.locked) return retained("it is locked", `confirm the lock is no longer needed, run ${gitCommand(["-C", repoRoot, "worktree", "unlock", worktreePath])}, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "locked");
  const identity = rollbackIdentityBlocker(created, registration);
  if (identity !== undefined) {
    return retained(`it no longer sits at the head and branch this setup created (${identity.created} became ${identity.observed})`, `preserve the work that moved it with ${gitCommand(["-C", worktreePath, "branch", "<name>", registration.head === "" ? "HEAD" : registration.head])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "moved", registration.head === "" ? undefined : registration.head);
  }
  let status: string;
  try { status = await git(invocation, ["status", "--porcelain"], worktreePath); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("working tree state", error);
  }
  if (status !== "") return retained(`it has uncommitted changes (${status.split(/\r?\n/).slice(0, 5).join("; ")})`, `commit, stash or discard those changes in ${worktreePath}, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "dirty");
  let top: string;
  try { top = await git(invocation, ["rev-parse", "--show-toplevel"], worktreePath); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("checkout root", error);
  }
  if (canonicalCheckoutPath(top) !== canonicalCheckoutPath(worktreePath)) return retained(`the directory is not that checkout's root (git reported ${top})`, `inspect ${worktreePath} and remove only your own registration with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "not-root");
  let holders: string;
  try { holders = await git(invocation, ["for-each-ref", "--contains", registration.head, "--format=%(refname)"], repoRoot); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return unreadable("surviving refs", error);
  }
  if (holders === "") return retained(`it holds commit ${registration.head}, which no surviving ref contains`, `make that commit reachable with ${gitCommand(["-C", worktreePath, "branch", "<name>", registration.head])}, then remove the checkout with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}`, "unproven", registration.head);
  try { await git(invocation, ["worktree", "remove", worktreePath], repoRoot); }
  catch (error) {
    if (isCancellation(invocation, error)) throw error;
    return retained(`git refused the no-force removal (${errorText(error)})`, `fix the reported blocker, then remove it with ${gitCommand(["-C", repoRoot, "worktree", "remove", worktreePath])}; when only the registration remains after the directory is gone, run ${gitCommand(["-C", repoRoot, "worktree", "prune"])}`, "unknown");
  }
  return undefined;
}
/**
 * The failure a review setup publishes after its rollback: the original fault
 * plus every resource the helper could not prove safe to delete, each named
 * with the exact step that removes it.
 * see packages/commands/src/families/process.ts (setupReviewWorktree)
 */
async function reviewSetupRollback(invocation: InvocationContext, error: unknown, created: { repoRoot: string; worktreePath: string; createdWorktree: boolean; createdHead: string; branch: string; branchPreExisting: boolean; resume?: Readonly<Record<string, string>> }): Promise<unknown> {
  if (!created.createdWorktree) return error;
  const residual: string[] = [];
  const shapes: string[] = [];
  let preserveHead: string | undefined;
  const rollbackCancelled = (cancellation: unknown): unknown => {
    residual.push(`nothing was removed because the invocation was cancelled before the checkout's state could be proven; inspect ${gitCommand(["-C", created.repoRoot, "worktree", "list", "--porcelain"])} and rerun the setup when it is no longer being cancelled`);
    return Object.assign(new Error(`${errorText(error)} ${residual.join("; ")}`), { code: "command.cancelled", cause: cancellation });
  };
  try {
    const checkout = await rollbackReviewCheckout(invocation, created.repoRoot, created.worktreePath, { head: created.createdHead, branch: created.branch });
    if (checkout !== undefined) {
      residual.push(checkout.clause);
      shapes.push(checkout.shape);
      if (checkout.preserveHead !== undefined) preserveHead = checkout.preserveHead;
    }
    // see packages/commands/src/families/process.ts (reviewSetupRollback) - a review branch this setup created is
    // never deleted here: it is the only local ref holding the fetched head, so the operator decides after reading it.
    if (created.branch !== "" && !created.branchPreExisting) {
      try {
        if (await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `refs/heads/${created.branch}`], created.repoRoot) !== "") {
          residual.push(`the review branch ${created.branch} this setup created was kept because it holds the fetched head; delete it with ${gitCommand(["-C", created.repoRoot, "branch", "-D", created.branch])} once that head is reviewed or merged`);
          shapes.push("branch-kept");
        }
      } catch (probeError) {
        if (isCancellation(invocation, probeError)) return rollbackCancelled(probeError);
        residual.push(`the review branch ${created.branch} this setup created could not be verified (${errorText(probeError)}); inspect it with ${gitCommand(["-C", created.repoRoot, "branch", "--list", created.branch])}`);
      }
    }
  } catch (rollbackError) {
    if (!isCancellation(invocation, rollbackError)) throw rollbackError;
    return rollbackCancelled(rollbackError);
  }
  if (residual.length === 0) return error;
  return Object.assign(new Error(`${errorText(error)} ${residual.join("; ")}`), {
    code: "prreview.setup.rollback-incomplete",
    cause: error,
    details: {
      repo_root: created.repoRoot, worktree_path: created.worktreePath,
      ...(created.resume ?? {}),
      shapes: shapes.length === 0 ? ["locked"] : shapes,
      ...(preserveHead === undefined ? {} : { preserve_head: preserveHead }),
    },
  });
}
async function setupReviewWorktree(input: ReviewPrepareInput, invocation: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const refused = (code: string, message: string, details?: Record<string, unknown>): CommandEnvelope<never> =>
    refusalEnvelope({
      command: command.id,
      status: "refused",
      code,
      exitCode: 1,
      message,
      recovery: code === "prreview.setup.not-a-repository"
        ? `Run mstar review prepare --path <worktree-path> --branch <branch> from inside a Git checkout, then retry.`
        : code === "prreview.setup.fetch-failed"
          ? `Verify network access and Git credentials for origin, then retry. Run mstar review prepare --path <worktree-path> --branch <branch> from inside the source checkout.`
          : code === "prreview.setup.worktree-add-failed"
            ? `Choose a free --path outside existing worktrees, or remove and prune the stale worktree entry. Run mstar review prepare --path <worktree-path> --branch <branch> to retry.`
            : code === "prreview.setup.probe-signaled"
              ? `A signal-terminated optional probe leaves the base unknown, so no fallback base is assumed. Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
              : code === "prreview.preflight.refs-unresolved" || code === "prreview.preflight.changeset-empty"
                ? `Verify the base ref and source checkout are reachable and correct the worktree setup inputs. Run mstar review prepare --path <worktree-path> --branch <branch>.`
                : `Correct the reported worktree setup input, then rerun mstar review prepare --path <worktree-path> --branch <branch>.`,
      details: details ?? {},
      failure: { category: "input", retryable: true },
    });
  const modes = [input.pr !== undefined, input.branch !== undefined, input.diff === true, input.workingTree === true, input.commit !== undefined].filter(Boolean).length;
  if (modes !== 1) throw new SddScriptError(`usage: ${command.cli.replace(/^mstar /, "")} requires exactly one of --pr, --branch, --diff, --working-tree, or --commit`, 2);
  let repoRoot: string;
  try {
    repoRoot = await git(invocation, ["rev-parse", "--show-toplevel"], invocation.cwd);
  } catch (error) {
    if (!(error instanceof GitExitError)) throw error;
    return refused(
      "prreview.setup.not-a-repository",
      `not a Git worktree: ${error.message}`,
      { cwd: invocation.cwd },
    );
  }
  const mode = input.pr !== undefined ? "pr" : input.branch !== undefined ? "branch" : input.diff ? "diff" : input.workingTree ? "working-tree" : "commit";
  if (mode === "pr" && !/^\d+$/.test(input.pr!)) throw new SddScriptError(`usage: --pr requires a positive integer PR number, got ${JSON.stringify(input.pr)}`, 2);
  if (mode === "diff" || mode === "working-tree") {
    if (mode === "working-tree") {
      const status = await git(invocation, ["status", "--porcelain"], repoRoot);
      const gate = preflightChangeset(mode, { refsResolve: true, changesetEmpty: status === "" });
      if (!gate.ok) {
        const first = gate.violations[0];
        return refused(
          first?.code ?? "prreview.preflight.changeset-empty",
          gate.violations.map(({ message }) => message).join("; "),
          { mode },
        );
      }
    }
    return { ...ok(command.id, { reviewBranch: null, worktreePath: repoRoot, base: null, mergeBase: null, diffCmd: mode === "diff" ? "(provided changeset)" : "git diff + git diff --cached + ls-files --others", diffFile: null }), next: [["mstar", "review", "budget"]] };
  }
  let baseRef = "";
  let headSpec = input.commit ?? input.branch ?? "";
  let prNumber = 0;
  if (mode === "pr") {
    prNumber = Number(input.pr);
    const gh = await processReply(invocation, ["gh", "pr", "view", String(prNumber), "--json", "baseRefName", "--jq", ".baseRefName"], repoRoot);
    if (gh.exitCode !== 0) throw new Error(gh.stderr.trim() || `gh pr view exited ${gh.exitCode}`);
    baseRef = gh.stdout.trim();
    if (baseRef === "") throw new Error(`gh pr view returned an empty base ref for PR ${prNumber}`);
    headSpec = `pull/${prNumber}/head`;
  } else if (mode === "branch") {
    baseRef = (await gitProbe(invocation, ["symbolic-ref", "refs/remotes/origin/HEAD"], repoRoot)).replace("refs/remotes/origin/", "");
    if (!baseRef) {
      const remoteHeads = await gitProbe(invocation, ["ls-remote", "--symref", "origin", "HEAD"], repoRoot);
      baseRef = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(remoteHeads)?.[1] ?? "";
    }
    if (!baseRef && await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", "origin/main"], repoRoot)) baseRef = "main";
    if (!baseRef) return refused(
      "prreview.preflight.refs-unresolved",
      "cannot resolve origin default branch",
      { mode, headSpec },
    );
  } else {
    if (!await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${headSpec}^{commit}`], repoRoot)) return refused(
      "prreview.preflight.refs-unresolved",
      `commit does not resolve: ${headSpec}`,
      { mode, headSpec },
    );
    const defaultBranch = (await gitProbe(invocation, ["symbolic-ref", "refs/remotes/origin/HEAD"], repoRoot)).replace("refs/remotes/origin/", "");
    baseRef = defaultBranch && await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `origin/${defaultBranch}`], repoRoot) ? `origin/${defaultBranch}` : `${headSpec}^`;
  }
  const existing = new Set((await git(invocation, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], repoRoot)).split(/\r?\n/).filter(Boolean));
  const seed = mode === "pr" ? prNumber : Math.abs([...headSpec].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 1_000_003, 7)) || 1;
  const reviewBranch = pickReviewBranchName(existing, seed, new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const repoReal = realpathSync(repoRoot);
  const defaultRoot = path.join(path.dirname(repoReal), `${path.basename(repoReal)}.worktrees`);
  // see skills/mstar-audit/references/pr-review.md (Worktree isolation) — the default destination is free in BOTH senses: no directory exists there, and no registered worktree holds it. A detached branch-mode checkout occupies its path without a local branch ref, so refs alone would re-select it.
  const preferred = path.join(defaultRoot, `review-${reviewBranch}${mode === "pr" ? "" : `-${headSpec.slice(0, 8)}`}`);
  let destination = input.targetPath ?? preferred;
  if (input.targetPath === undefined) {
    // see skills/mstar-audit/references/pr-review.md (Worktree isolation) — the
    // probe reads once, and only for the automatic destination: an explicit
    // --path is the caller's choice, not a collision to avoid.
    const occupiedWorktrees = new Set((await git(invocation, ["worktree", "list", "--porcelain"], repoRoot))
      .split(/\r?\n/).filter((line) => line.startsWith("worktree ")).map((line) => path.resolve(line.slice("worktree ".length))));
    fs.mkdirSync(defaultRoot, { recursive: true });
    for (let suffix = 2; fs.existsSync(destination) || occupiedWorktrees.has(path.resolve(destination)); suffix += 1) destination = `${preferred}-${suffix}`;
  }
  // see packages/cli/src/mcp/stdio.ts (createContextResolver) — `cwd` is the
  // admitted workspace, which the MCP resolver sets from the declared root. A
  // one-argument resolve would anchor a relative --path to the server process.
  const worktreePath = path.resolve(invocation.cwd, destination);
  const origin = await gitProbe(invocation, ["remote", "get-url", "origin"], repoRoot);
  let fetched = true;
  let fetchError: string | undefined;
  if (origin) {
    try {
      const base = baseRef.replace(/^origin\//, "");
      await git(invocation, ["fetch", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], repoRoot);
      if (mode === "pr") await git(invocation, ["fetch", "origin", `+${headSpec}:${reviewBranch}`], repoRoot);
      else if (mode === "branch") await git(invocation, ["fetch", "origin", `+refs/heads/${headSpec}:refs/remotes/origin/${headSpec}`], repoRoot);
    } catch (error) {
      if (!(error instanceof GitExitError)) throw error;
      fetched = false;
      fetchError = error.message;
    }
  }
  const recordedBase = mode === "commit" ? baseRef : `origin/${baseRef.replace(/^origin\//, "")}`;
  const headRef = mode === "pr" ? reviewBranch : mode === "branch" ? `origin/${headSpec}` : headSpec;
  const baseResolved = mode === "commit" && baseRef === `${headSpec}^` || Boolean(await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${recordedBase}^{commit}`], repoRoot));
  const resolved = Boolean(await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${headRef}^{commit}`], repoRoot)) && baseResolved && (mode !== "branch" || origin !== "");
  const diffCheck = await processReply(invocation, ["git", "diff", "--quiet", mode === "commit" ? `${headSpec}^...${headSpec}` : `${recordedBase}...${headRef}`], repoRoot);
  const changesetEmpty = diffCheck.exitCode === 0;
  const admission = preflightChangeset(mode, { refsResolve: resolved && fetched, changesetEmpty });
  if (!admission.ok) {
    if (fetchError !== undefined) {
      return refused(
        "prreview.setup.fetch-failed",
        `cannot fetch the review refs from origin: ${fetchError}`,
        { mode, headSpec, recordedBase, fetchError },
      );
    }
    const first = admission.violations[0];
    return refused(
      first?.code ?? "prreview.preflight.refs-unresolved",
      admission.violations.map(({ message }) => message).join("; "),
      { mode, headSpec, recordedBase, ...(fetchError === undefined ? {} : { fetchError }) },
    );
  }
  let createdWorktree = false;
  let createdHead = "";
  try {
  try {
    if (mode === "pr") await git(invocation, ["worktree", "add", worktreePath, reviewBranch], repoRoot);
    else if (mode === "branch") await git(invocation, ["worktree", "add", "--detach", worktreePath, headRef], repoRoot);
    else await git(invocation, ["worktree", "add", "--detach", worktreePath, headSpec], repoRoot);
  } catch (error) {
    if (!(error instanceof GitExitError)) throw error;
    return refused(
      "prreview.setup.worktree-add-failed",
      `cannot create review worktree at ${worktreePath}: ${error.message}`,
      { mode, worktreePath },
    );
  }
  createdWorktree = true;
  createdHead = await gitProbe(invocation, ["rev-parse", "HEAD"], worktreePath);
  const mergeBase = await gitProbe(invocation, ["merge-base", recordedBase, headRef], worktreePath);
  const range = `${recordedBase}...${headRef}`;
  const diffCmd = mode === "commit" ? `git show ${headSpec}` : `git diff ${range}`;
  const parts = mode === "commit"
    ? [`# Review package: ${recordedBase} (single commit)\n\n## Commits\n`, await git(invocation, ["log", "--oneline", "-1", headSpec], worktreePath), "\n\n## Files changed\n", await git(invocation, ["show", "--stat", headSpec], worktreePath), "\n\n## Diff\n", await git(invocation, ["show", "-U10", headSpec], worktreePath)]
    : [`# Review package: ${recordedBase}..${headRef}\n\n## Commits\n`, await git(invocation, ["log", "--oneline", `${recordedBase}..${headRef}`], worktreePath), "\n\n## Files changed\n", await git(invocation, ["diff", "--stat", range], worktreePath), "\n\n## Diff\n", await git(invocation, ["diff", "-U10", range], worktreePath)];
  const diffText = parts.join("");
  const diffFile = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.diff`);
  const sidecarFile = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.json`);
  let diffFd: number | undefined;
  let sidecarFd: number | undefined;
  let snapshotStat: { dev: number; ino: number } | undefined;
  try {
    sidecarFd = fs.openSync(sidecarFile, "wx+");
    const sidecar = { reviewBranch: mode === "pr" ? reviewBranch : "", worktreePath, base: recordedBase, mergeBase, diffCmd, reportSaved: false, createdAt: new Date().toISOString(), repoRoot, diffFile, diffFileSha256: createHash("sha256").update(diffText).digest("hex") };
    fs.writeSync(sidecarFd, JSON.stringify(sidecar, null, 2));
    diffFd = fs.openSync(diffFile, "wx");
    fs.writeFileSync(diffFd, diffText);
    const stat = fs.fstatSync(diffFd);
    snapshotStat = { dev: stat.dev, ino: stat.ino };
    fs.ftruncateSync(sidecarFd, 0);
    fs.writeSync(sidecarFd, JSON.stringify({ ...sidecar, diffFileDev: stat.dev, diffFileIno: String(stat.ino), diffFileMtimeMs: stat.mtimeMs }, null, 2), 0);
    fs.closeSync(diffFd);
    diffFd = undefined;
    fs.closeSync(sidecarFd);
    sidecarFd = undefined;
    return { ...ok(command.id, { reviewBranch: mode === "pr" ? reviewBranch : null, worktreePath, base: recordedBase, mergeBase: mergeBase || null, diffCmd, diffFile }), next: [["mstar", "review", "budget"]] };
  } catch (error) {
    if (diffFd !== undefined) {
      const openStat = fs.fstatSync(diffFd);
      fs.closeSync(diffFd);
      try { const pathStat = fs.lstatSync(diffFile); if (pathStat.dev === openStat.dev && pathStat.ino === openStat.ino) fs.unlinkSync(diffFile); } catch {}
    } else if (snapshotStat !== undefined) {
      try { const pathStat = fs.lstatSync(diffFile); if (pathStat.dev === snapshotStat.dev && pathStat.ino === snapshotStat.ino) fs.unlinkSync(diffFile); } catch {}
    }
    if (sidecarFd !== undefined) {
      const openStat = fs.fstatSync(sidecarFd);
      fs.closeSync(sidecarFd);
      try { const pathStat = fs.lstatSync(sidecarFile); if (pathStat.dev === openStat.dev && pathStat.ino === openStat.ino) fs.unlinkSync(sidecarFile); } catch {}
    }
    throw error;
  }
  } catch (error) {
    throw await reviewSetupRollback(invocation, error, {
      repoRoot, worktreePath, createdWorktree, createdHead,
      branch: mode === "pr" ? reviewBranch : "", branchPreExisting: existing.has(reviewBranch),
      resume: mode === "pr" ? { pr: String(input.pr) } : mode === "branch" ? { branch: String(input.branch) } : { commit: String(input.commit) },
    });
  }
}

/**
 * see packages/commands/src/families/review.impl.ts (executeRun)
 * Prepare review materials under a caller-supplied command identity; a composed
 * call refuses with the same codes as the standalone entry.
 */
export async function prepareReviewMaterials(input: ReviewPrepareInput, invocation: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  try {
    return await setupReviewWorktree(input, invocation, command);
  } catch (error) {
    return failure(command.id, error, invocation);
  }
}
/** Engine-defined layer-ref namespace (`iteration-stack/<workflow-id>/sNN`) — see skills/mstar-iteration/references/pr-stack.md. */
const LAYER_REF = /^iteration-stack\/([^/]+)\/s\d+(?:\/|$)/;
/**
 * The short branch name a recorded anchor names: cleanup compares recorded
 * anchors against Git's own short names (`worktree list` / `for-each-ref
 * refs/heads`), so a qualified `refs/heads/<name>` / `refs/remotes/origin/<name>`
 * record must normalize exactly once — merge evidence still resolves the raw
 * anchor itself. See skills/mstar-branch-worktree/references/worktree-cleanup.md.
 */
function shortBranchName(branch: string): string {
  return branch.replace(/^refs\/(heads|remotes\/origin)\//, "");
}
type CleanupClaim = { workflowId: string; planId?: string; kind: "protective" | "operation" | "delivery" | "worktree" | "branch" };
function cleanupClaims(
  snapshot: WorkflowSnapshot,
  field: "branch" | "path",
  value: string,
  currentOperationOwner: (pathKey: string) => boolean,
): CleanupClaim[] {
  const claims: CleanupClaim[] = [];
  const pathKey = (candidate: string) => {
    try { return fs.realpathSync(candidate); } catch { return path.resolve(candidate); }
  };
  // see skills/mstar-iteration/references/pr-stack.md — a layer ref names its
  // owning workflow; no planId, so merged evidence reads branch.target.
  if (field === "branch" && LAYER_REF.exec(value)?.[1] === snapshot.id) claims.push({ workflowId: snapshot.id, kind: "branch" });
  if (field === "path" && typeof snapshot.delivery_worktree_path === "string" && pathKey(snapshot.delivery_worktree_path) === pathKey(value)) claims.push({ workflowId: snapshot.id, kind: "delivery" });
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a recorded operation checkout is the workflow's own claim
  // on that exact path, attributed by path rather than by the branch it happens to carry, while the record is current: an
  // older released record is superseded history and no longer owns the path.
  if (field === "path" && (snapshot.operation_checkouts ?? []).some((entry) => {
    const key = pathKey(entry.path);
    return key === pathKey(value) && currentOperationOwner(key);
  })) claims.push({ workflowId: snapshot.id, kind: "operation" });
  for (const row of snapshot.plans as unknown as Record<string, unknown>[]) {
    const meta = row.metadata as Record<string, unknown> | undefined;
    const branch = field === "branch"
      ? meta?.working_branch === value || (Array.isArray(meta?.track_branches) && meta.track_branches.includes(value))
      : false;
    const worktree = field === "path" && typeof meta?.worktree_path === "string" && pathKey(meta.worktree_path) === pathKey(value);
    // see packages/commands/src/families/process.ts (cleanupOwner) — the protective claim is recorded for every lifecycle,
    // including a closed one whose row can no longer be released, so ownership alone decides that it never authorizes removal.
    const protective = field === "path" && Array.isArray(meta?.cleanup_protective_worktree_paths) && meta.cleanup_protective_worktree_paths.some((candidate) => typeof candidate === "string" && pathKey(candidate) === pathKey(value));
    const planId = typeof row.id === "string" ? row.id : undefined;
    const rowClaim = { workflowId: snapshot.id, ...(planId ? { planId } : {}) };
    if (branch) claims.push({ ...rowClaim, kind: "branch" });
    if (worktree) claims.push({ ...rowClaim, kind: "worktree" });
    if (protective) claims.push({ ...rowClaim, kind: "protective" });
  }
  return claims;
}

/**
 * see packages/commands/src/families/process.ts (cleanupWorktrees) — `worktree cleanup` refuses without `--workflow` and a
 * manual one without the original harness resolves the default authority, so every emitted retry names the selected
 * workflow and that harness as one shell argument each.
 */
function cleanupRetryCommand(selectedWorkflow: string, harnessArgument: string): string {
  return `mstar worktree cleanup --workflow ${shellQuote(selectedWorkflow)}${harnessArgument}`;
}

/**
 * see packages/commands/src/families/status.ts (status.validate) — the release addresses the row by its recorded id; a row
 * that records none names the read that publishes the ids of the addressed workflow, never an unrunnable command.
 */
function protectiveReleaseCommand(workflowId: string, planId: string | undefined, checkout: string, harnessArgument: string): string {
  const at = shellQuote(checkout);
  const workflow = shellQuote(workflowId);
  return planId === undefined
    ? `read the row ids with mstar status validate (data.authority.workflows[].plans[].id), then release that claim with mstar plan prepare --workflow ${workflow} --plan <plan-id> --unprotect-worktree-path ${at}${harnessArgument}`
    : `release that claim with mstar plan prepare --workflow ${workflow} --plan ${shellQuote(planId)} --unprotect-worktree-path ${at}${harnessArgument}`;
}

/**
 * see packages/commands/src/families/process.ts (cleanupOwner) — a closed row's protection is reported only while its
 * claim decides, and its recovery follows the lifecycle state holding it. `stopped`/`failed` reopen before the row's
 * own edit; when that same row also claims its worktree path, releasing the protection alone leaves that claim
 * attributed to a now non-terminal lifecycle, so cleanup keeps refusing (see
 * packages/engine/src/domains/workflow/cleanup.ts nonTerminalRefuses) until the lifecycle is closed again.
 * `completed` has no reopen at all.
 */
function protectiveRetentionNote(workflowId: string, planId: string | undefined, status: string | undefined, mixed: boolean, rowWorktreeClaim: boolean, checkout: string, harnessArgument: string, selectedWorkflow: string): string {
  const lead = `plan ${planId ?? "(unnamed)"} of workflow ${workflowId}`;
  const head = `checkout "${checkout}" is also listed in metadata.cleanup_protective_worktree_paths by ${lead}`;
  if (status === "completed") {
    return mixed
      ? `${head}: this completed lifecycle's protection cannot currently be revised or reopened and does not by itself authorize deletion.`
      : `${head}: this terminal lifecycle's protection is not currently revisable and is not deletion authority.`;
  }
  const reopen = `reopen that lifecycle with mstar workflow resume --workflow ${shellQuote(workflowId)} --reason <text>${harnessArgument}, then ${protectiveReleaseCommand(workflowId, planId, checkout, harnessArgument)}`;
  const retry = `then rerun ${cleanupRetryCommand(selectedWorkflow, harnessArgument)}`;
  if (status !== "stopped" && status !== "failed") {
    return `${head}, whose lifecycle is ${status} and cannot release that row; ${reopen}, ${retry}.`;
  }
  const close = `close it again with mstar workflow close --workflow ${shellQuote(workflowId)} --outcome ${status} --reason <text>${harnessArgument}`;
  return rowWorktreeClaim
    ? `${head}, whose lifecycle is ${status} and cannot release that row; ${reopen}, then ${close}, ${retry}; releasing that protection alone leaves this same Done row's worktree claim non-terminal-protected, so the row edit alone cannot clear this retention.`
    : `${head}, whose lifecycle is ${status} and cannot release that row; ${reopen}, ${retry}.`;
}

/**
 * see packages/engine/src/application/execution-workflow.ts (applyWorkflowOperation) — a workflow operation is admitted on
 * every non-terminal lifecycle and refused on a closed one, `workflow resume` is the only transition back from
 * `stopped`/`failed`, and `completed` has none: the release a retention names follows the claiming lifecycle's own status.
 * Every dynamic value is one shell argument (shellQuote), and an explicitly selected harness is carried into the emitted
 * command so the recovery addresses the store the refusal read.
 */
function operationReleaseSequence(workflowId: string, checkout: string, snapshots: readonly WorkflowSnapshot[], harnessArgument: string, selectedWorkflow: string): string {
  const workflow = shellQuote(workflowId);
  const release = `release it with mstar worktree register --workflow ${workflow} --path ${shellQuote(checkout)} --purpose <purpose> --status released --reason <text>${harnessArgument}, then rerun ${cleanupRetryCommand(selectedWorkflow, harnessArgument)}`;
  const status = snapshots.find((snapshot) => snapshot.id === workflowId)?.status;
  if (status === "stopped" || status === "failed") {
    return `reopen that lifecycle with mstar workflow resume --workflow ${workflow} --reason <text>${harnessArgument}, then ${release}`;
  }
  if (status === "completed") {
    return `a completed lifecycle is never reopened, so that record has no release of its own; rerun ${cleanupRetryCommand(selectedWorkflow, harnessArgument)} while that holder still exists; ${completedDiscardClause(workflowId, harnessArgument)}`;
  }
  return release;
}

/**
 * see packages/engine/src/domains/workflow/execution-discard.ts (discardExecution) — discarding a completed holder's
 * terminal execution rows removes its operation records too, so it is optional housekeeping for a checkout another
 * current owner already holds, never the way to reclaim one.
 */
function completedDiscardClause(workflowId: string, harnessArgument: string): string {
  const discard = `mstar workflow cleanup --workflow ${shellQuote(workflowId)} --reason <text>${harnessArgument}`;
  return `its terminal execution rows are housekeeping, not a way to reclaim this checkout: discard them only while another current owner already holds it (${discard}), and select the workflow whose current claims cover its path for any cleanup after that, never the discarded one`;
}

function cleanupOwner(claims: CleanupClaim[], snapshots: readonly WorkflowSnapshot[]): CleanupClaim | null {
  // see packages/commands/src/families/process.ts (cleanupClaims) — ownership is the claimant pair (workflow + plan row),
  // while a protective claim is kept apart below so it can never merge into that pair's other claims.
  const owners = new Map<string, CleanupClaim>();
  for (const claim of claims) {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — every claim of one claimant pair is one owner
    // except a protective row, which keeps its own participant: a closed lifecycle's protection must keep the checkout
    // ambiguous instead of merging into that pair's worktree or operation claim and becoming a single owned deletion.
    const key = JSON.stringify([claim.workflowId, claim.planId ?? null, claim.kind === "protective"]);
    if (!owners.has(key)) owners.set(key, claim);
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a closed lifecycle's protective-only row protects the
  // checkout without authorizing its deletion: stopped and failed can reopen to release it, completed never can. Only a
  // workflow whose every claim is protective is excluded, so a mixed workflow keeps its pairs and stays ambiguous.
  const eligibleOwners = [...owners.values()].filter((owner) => {
    const doc = snapshots.find((snapshot) => snapshot.id === owner.workflowId);
    if (doc === undefined || !isTerminalSnapshot(doc)) return true;
    return claims.some((claim) => claim.workflowId === owner.workflowId && claim.kind !== "protective");
  });
  if (eligibleOwners.length === 1) return eligibleOwners[0]!;
  if (eligibleOwners.length < 2) return null;
  const eligible = eligibleOwners.filter((owner) => {
    const status = snapshots.find((snapshot) => snapshot.id === owner.workflowId)?.status;
    return status !== "stopped" && status !== "failed";
  });
  return eligible.length === 1 ? eligible[0]! : null;
}

type RecordedCheckout = { workflowId: string; state: "active" | "released"; head: string; branch: string | null; recordedAt: string };
/**
 * see skills/mstar-branch-worktree/references/worktree-cleanup.md — the current operation cohort of one checkout path:
 * every active record, or else the greatest `recorded_at` released cohort. A strictly later release supersedes every
 * earlier one, while an equal timestamp stays one cohort so a tie is never resolved by array order, `released_at` or
 * lifecycle status.
 */
function currentCheckoutRecords(entries: readonly RecordedCheckout[]): RecordedCheckout[] {
  const active = entries.filter((entry) => entry.state === "active");
  if (active.length > 0) return active;
  const released = entries.filter((entry) => entry.state === "released");
  const latest = released.reduce((max, entry) => (entry.recordedAt > max ? entry.recordedAt : max), "");
  return released.filter((entry) => entry.recordedAt === latest);
}

/**
 * see skills/mstar-branch-worktree/references/worktree-cleanup.md — the released records of one path that the CURRENT
 * cohort supersedes are history that owns nothing, so the note names whichever holder actually is current: an active
 * record (every release is history, however recent) or else the current released cohort, which may tie. `undefined`
 * when no released record is superseded.
 */
function supersededReleases(entries: readonly RecordedCheckout[]): {
  workflowIds: string[];
  current: { state: "active" | "released"; workflowIds: string[]; recordedAt: string };
} | undefined {
  const current = currentCheckoutRecords(entries);
  const holder = current[0];
  if (holder === undefined) return undefined;
  const superseded = entries.filter((entry) => entry.state === "released" && !(holder.state === "released" && entry.recordedAt === holder.recordedAt));
  if (superseded.length === 0) return undefined;
  return {
    workflowIds: [...new Set(superseded.map((entry) => entry.workflowId))],
    current: { state: holder.state, workflowIds: [...new Set(current.map((entry) => entry.workflowId))], recordedAt: holder.recordedAt },
  };
}

/**
 * The repository `gh pr list --repo` must probe, in the `host/owner/repo` form
 * it accepts for a non-default host: keeping the origin host is what stops a
 * GitHub Enterprise origin from silently probing github.com (see
 * skills/mstar-branch-worktree/references/worktree-cleanup.md). URL and
 * scp-like remotes parse; a non-GitHub origin (local path, no host) returns
 * undefined so the probe fails closed instead of aiming at the wrong host.
 */
function githubRepoOf(origin: string): string | undefined {
  const normalized = origin.replace(/\/+$/, "").replace(/\.git$/, "");
  const parsed = (() => { try { return new URL(normalized); } catch { return undefined; } })();
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
  // scp-like `[user@]host:path` form (git-clone(1): the user is optional —
  // SSH config may supply it); a local relative path never contains `:`
  // before its first `/`, so this form is unambiguous.
  const scp = parsed?.hostname ? null : /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(normalized);
  const host = scp ? scp[1] : parsed?.hostname;
  const tail = scp ? scp[2]! : parsed?.pathname.replace(/^\/+/, "");
  if (!host || !tail || !/^[^/]+\/[^/]+$/.test(tail)) return undefined;
  return `${host}/${tail}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type CleanupRecord = CleanupFacts["worktrees"][number] & { tip: string };

async function cleanupWorktrees(input: Input, invocation: InvocationContext, retainedOwnerKeys?: ReadonlySet<string>, probeOpenPrs = false, capture?: CleanupRecord[]): Promise<CommandEnvelope> {
  if (!input.workflow) throw new SddScriptError("usage: worktree cleanup --workflow <id>", 2);
  if (input.workflow === "." || input.workflow === ".." || input.workflow.includes("/") || input.workflow.includes("\\")) throw new SddScriptError(`invalid workflow id ${JSON.stringify(input.workflow)}`, 1);
  const main = readMainWorktree(invocation.cwd);
  if (!main) throw cleanupRefused("cannot resolve the main worktree of the current repository — run inside the repo");
  const harness = resolveProcessHarnessDir(invocation.cwd, input.harness);
  if (!harness) throw cleanupRefused("harness directory not found");
  // Source selection: the ACTIVE execution authority answers with ONE
  // authoritative read (`readExecutionCleanupState`) that addresses the workflow
  // independently of registry membership and carries the complete protective
  // inventory of every retained sibling. The pre-activation file route is
  // retired (issue #428), so a control root without an ACTIVE authority refuses
  // out of that read instead of degrading to retired/absent JSON snapshots.
  const { selected, workflows: snapshots } = await readExecutionCleanupState({ harnessDir: harness }, input.workflow);
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a recovery must address the store the refusal read,
  // so an explicitly selected harness is carried into every emitted workflow command as one shell argument.
  const harnessArgument = input.harness === undefined ? "" : ` --harness ${shellQuote(harness)}`;
  const records: CleanupRecord[] = capture ?? [];
  let current: { path: string; branch: string | null; tip: string; locked: boolean } | undefined;
  for (const line of (await cleanupGit(invocation, ["worktree", "list", "--porcelain"], main.root)).split(/\r?\n/)) {
    if (!line) { if (current) records.push({ ...current, isMain: records.length === 0, clean: (await cleanupGit(invocation, ["status", "--porcelain"], current.path)) === "" }); current = undefined; }
    else if (line.startsWith("worktree ")) current = { path: line.slice(9), branch: null, tip: "", locked: false };
    else if (current && line.startsWith("HEAD ")) current.tip = line.slice(5);
    else if (current && line.startsWith("branch ")) current.branch = line.slice(7).replace(/^refs\/heads\//, "");
    else if (current && line.startsWith("locked")) current.locked = true;
  }
  if (current) records.push({ ...current, isMain: records.length === 0, clean: (await cleanupGit(invocation, ["status", "--porcelain"], current.path)) === "" });
  const claimsFor = (field: "branch" | "path", value: string) => snapshots.flatMap((snapshot) => cleanupClaims(snapshot, field, value, (key) => currentOperationOwners.get(key)?.has(snapshot.id) === true));
  const targets: CleanupTarget[] = [];
  const pathKey = (value: string) => {
    try { return fs.realpathSync(value); } catch { return path.resolve(value); }
  };
  const deliveryPathKeys = new Set(snapshots.flatMap((snapshot) => typeof snapshot.delivery_worktree_path === "string" && snapshot.delivery_worktree_path !== "" ? [pathKey(snapshot.delivery_worktree_path)] : []));
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a recorded operation checkout keeps the head and branch
  // it last observed, so one live checkout resolves either to an untouched release (`released`) or to a path that moved
  // since (`changed`); a row's explicit protective path is an independent claim while its workflow can still revise it.
  const recordedCheckouts = new Map<string, RecordedCheckout[]>();
  const protectiveClaims = new Map<string, { workflowId: string; planId?: string; revisable: boolean }[]>();
  for (const snapshot of snapshots) {
    for (const entry of snapshot.operation_checkouts ?? []) {
      const key = pathKey(entry.path);
      recordedCheckouts.set(key, [...(recordedCheckouts.get(key) ?? []), { workflowId: snapshot.id, state: entry.state, head: entry.head, branch: entry.branch ?? null, recordedAt: typeof entry.recorded_at === "string" ? entry.recorded_at : "" }]);
    }
    // see packages/engine/src/domains/workflow/cleanup.ts (CleanupOperationClaims) — a closed lifecycle is frozen, so its
    // rows cannot release the claim through any supported verb and it never becomes a refusal.
    const revisable = !isTerminalSnapshot(snapshot);
    for (const row of snapshot.plans as unknown as Record<string, unknown>[]) {
      const meta = isPlainObject(row.metadata) ? row.metadata : undefined;
      const protective = Array.isArray(meta?.cleanup_protective_worktree_paths) ? meta.cleanup_protective_worktree_paths : [];
      const planId = typeof row.id === "string" ? row.id : undefined;
      for (const candidate of protective) {
        if (typeof candidate !== "string") continue;
        const key = pathKey(candidate);
        protectiveClaims.set(key, [...(protectiveClaims.get(key) ?? []), { workflowId: snapshot.id, ...(planId === undefined ? {} : { planId }), revisable }]);
      }
    }
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — ownership, the changed/released classification and
  // the recovery notes read the SAME current cohort: two copies of that predicate would drift and recreate #1054 through
  // one of them, and a note rebuilt from broader history could explain a record the classification never used.
  const currentRecordsByPath = new Map<string, RecordedCheckout[]>();
  for (const [key, entries] of recordedCheckouts) currentRecordsByPath.set(key, currentCheckoutRecords(entries));
  const currentOperationOwners = new Map<string, ReadonlySet<string>>(
    [...currentRecordsByPath].map(([key, entries]) => [key, new Set(entries.map((entry) => entry.workflowId))]),
  );
  const operationClaimsAt = (record: { path: string; tip: string; branch: string | null }): CleanupOperationClaims | undefined => {
    const key = pathKey(record.path);
    const current = currentRecordsByPath.get(key) ?? [];
    const protective = protectiveClaims.get(key) ?? [];
    if (current.length === 0 && protective.length === 0) return undefined;
    const names = (state: "active" | "released", matches: (entry: { head: string; branch: string | null }) => boolean) =>
      [...new Set(current.filter((entry) => entry.state === state && matches(entry)).map((entry) => entry.workflowId))];
    return {
      active: names("active", () => true),
      released: names("released", (entry) => entry.head === record.tip && entry.branch === record.branch),
      changed: names("released", (entry) => entry.head !== record.tip || entry.branch !== record.branch),
      protective,
    };
  };
  for (const record of records) record.operation = operationClaimsAt(record);
  const recordedPathKeys = new Set(recordedCheckouts.keys());
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a detached checkout is removed in the last phase
  // whatever recorded it, so an operation checkout never rides the attached phase that its own claims did not earn.
  const detachedPathKeys = new Set([...deliveryPathKeys, ...recordedPathKeys]);
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — each inventory probe serves one named removal
  // phase, so the read records the phase it answers. The refusal names that phase (a recovery the operator can act on),
  // and the recognisable `-c mstar-cleanup.phase=<phase>` gives the probe an identity distinct from the partition sweep
  // (`git worktree list`), so a caller can tell which phase a read belongs to without counting reads. Git ignores the
  // unset config key, so the inventory the read returns is identical to a bare `git worktree list --porcelain`.
  const probeWorktreeBranches = async (phase: "opening" | "phase" | "post-removal" | "detached" | "branch-deletion"): Promise<Map<string, { branch: string | null; head: string; locked: boolean }>> => {
    let raw: string;
    try {
      raw = await cleanupGit(invocation, ["-c", `mstar-cleanup.phase=${phase}`, "worktree", "list", "--porcelain"], main.root);
    } catch (error) {
      // Only a recognized git non-zero exit is restated as a cleanup blocker,
      // with the phase it could not prove; a cancellation keeps its own code and
      // an unexpected fault (a TypeError from the effect) propagates untouched.
      // see packages/commands/src/families/process.ts (cleanupGit)
      if (error === null || typeof error !== "object" || !("code" in error) || error.code !== "worktree.cleanup.refused") throw error;
      throw cleanupRefused(`cannot read the live worktree inventory at the "${phase}" checkpoint (${error instanceof Error ? error.message : String(error)}), so the checkout phases cannot be proven; inspect the repository and rerun mstar worktree cleanup.`);
    }
    const inventory = new Map<string, { branch: string | null; head: string; locked: boolean }>();
    let current: { branch: string | null; head: string; locked: boolean } | undefined;
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith("worktree ")) {
        current = { branch: null, head: "", locked: false };
        inventory.set(pathKey(line.slice("worktree ".length)), current);
      } else if (current !== undefined && line.startsWith("HEAD ")) {
        current.head = line.slice("HEAD ".length);
      } else if (current !== undefined && line.startsWith("branch ")) {
        current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
      } else if (current !== undefined && line.startsWith("locked")) {
        current.locked = true;
      }
    }
    return inventory;
  };
  const classifyPhase = (ref: string, inventory: ReadonlyMap<string, { branch: string | null }>): "detached" | "attached" | "absent" => {
    const key = pathKey(ref);
    const entry = inventory.get(key);
    if (entry === undefined) return "absent";
    return detachedPathKeys.has(key) ? (entry.branch === null ? "detached" : "attached") : "attached";
  };
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — every no-force removal re-proves the exact checkout
  // (membership, branch, head, lock and cleanliness) immediately before Git deletes it, so a checkout reused after the
  // plan was computed is never erased. The expected tuple comes from the inventory of the plan that authorized this row:
  // this invocation's first read predates every destructive wave and cannot decide what a later plan observed.
  const assertRemovalIdentity = async (row: CleanupDecision, entry: { branch: string | null; head: string; locked: boolean }, planned: readonly CleanupRecord[]): Promise<void> => {
    const expected = planned.find((wt) => pathKey(wt.path) === pathKey(row.ref));
    if (expected === undefined || expected.tip !== entry.head || expected.branch !== entry.branch) {
      throw cleanupRefused(`checkout "${row.ref}" no longer matches the facts the plan decided on (${expected === undefined ? "it was not in the inventory this invocation planned from" : `${expected.tip}/${expected.branch ?? "detached"} -> ${entry.head || "unreadable"}/${entry.branch ?? "detached"}`}); rerun mstar worktree cleanup to re-plan it.`);
    }
    if (entry.locked) throw cleanupRefused(`checkout "${row.ref}" is locked; unlock it with ${gitCommand(["-C", main.root, "worktree", "unlock", row.ref])} and rerun mstar worktree cleanup.`);
    if ((await cleanupGit(invocation, ["status", "--porcelain"], row.ref)) !== "") {
      throw cleanupRefused(`checkout "${row.ref}" is no longer clean; commit, stash or discard its changes, then rerun mstar worktree cleanup.`);
    }
  };
  const removeWorktree = async (row: CleanupDecision, inventory: ReadonlyMap<string, { branch: string | null; head: string; locked: boolean }>, planned: readonly CleanupRecord[]): Promise<boolean> => {
    const entry = inventory.get(pathKey(row.ref));
    if (entry === undefined) return false;
    await assertRemovalIdentity(row, entry, planned);
    await cleanupGit(invocation, ["worktree", "remove", row.ref], main.root);
    return true;
  };
  const assertedPaths = new Set((input.worktree ?? []).map(pathKey));
  const ownerKey = (owner: { workflowId: string; planId?: string | null }) => JSON.stringify([owner.workflowId, owner.planId ?? null]);
  const assertedOwnerKeys = retainedOwnerKeys ?? new Set(records
    .filter((wt) => assertedPaths.has(pathKey(wt.path)))
    .flatMap((wt) => {
      const owner = cleanupOwner([...claimsFor("path", wt.path), ...(wt.branch ? claimsFor("branch", wt.branch) : [])], snapshots);
      return owner && (input.allWorkflows || owner.workflowId === input.workflow) ? [ownerKey(owner)] : [];
    }));
  for (const wt of records) {
    if (assertedPaths.size && !assertedPaths.has(pathKey(wt.path))) continue;
    const explicitlyAsserted = assertedPaths.has(pathKey(wt.path));
    const pathClaims = claimsFor("path", wt.path);
    const branchClaims = wt.branch ? claimsFor("branch", wt.branch) : [];
    const inScope = input.allWorkflows || [...pathClaims, ...branchClaims].some((claim) => claim.workflowId === input.workflow);
    const ownershipClaims = explicitlyAsserted ? [...pathClaims, ...branchClaims] : pathClaims;
    if (inScope) targets.push({ kind: "worktree", ref: wt.path, branch: wt.branch ?? "", tip: wt.tip, owner: cleanupOwner(ownershipClaims, snapshots) });
  }
  const local = (await cleanupGit(invocation, ["for-each-ref", "--format=%(refname:short)%09%(objectname)", "refs/heads"], main.root)).split(/\r?\n/).filter(Boolean);
  const localCandidates: { branch: string; tip: string; base: string | undefined }[] = [];
  for (const line of local) {
    const [branch, tip] = line.split("\t");
    const claims = claimsFor("branch", branch!);
    const scoped = input.allWorkflows || claims.some((claim) => claim.workflowId === input.workflow);
    const retainedByAssertion = claims.some((claim) =>
      (input.allWorkflows || claim.workflowId === input.workflow) &&
      (assertedOwnerKeys.has(ownerKey(claim)) ||
        targets.some((target) => target.kind === "worktree" && target.owner && ownerKey(target.owner) === ownerKey(claim))));
    if (scoped && (!assertedPaths.size || retainedByAssertion)) {
      const owner = cleanupOwner(claims, snapshots);
      targets.push({ kind: "local-branch", ref: branch!, branch: branch!, tip: tip ?? "", owner });
      const ownerSnapshot = snapshots.find((snapshot) => snapshot.id === owner?.workflowId);
      const base = owner?.planId && ownerSnapshot?.type === "iteration" ? ownerSnapshot.delivery?.head_ref : ownerSnapshot?.branch?.target;
      localCandidates.push({ branch: branch!, tip: tip ?? "", base });
    }
  }
  const localEvidence: { branch: string; tip: string; base: string; prMerged: boolean }[] = [];
  const remoteEvidence: CleanupFacts["remoteEvidence"][number][] = [];
  const remoteCandidates: { branch: string; tip: string; base: string | undefined }[] = [];
  const bases = new Set(snapshots.flatMap((snapshot) => [
    snapshot.branch?.base,
    snapshot.delivery?.head_ref,
    snapshot.branch?.target,
  ].filter((base): base is string => typeof base === "string" && base !== "")));
  const baseOids = new Map<string, string>();
  for (const base of bases) baseOids.set(base, await gitProbe(invocation, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], main.root));
  if (input.remote) {
    const remoteRows = (await cleanupGit(invocation, ["for-each-ref", "--format=%(refname:short)%09%(objectname)", "refs/remotes/origin"], main.root)).split(/\r?\n/).filter((line) => line && !line.startsWith("origin/HEAD"));
    for (const line of remoteRows) {
      const [fullName, tip] = line.split("\t");
      const branch = fullName!.replace(/^origin\//, "");
      const claims = claimsFor("branch", branch);
      if (!(input.allWorkflows || claims.some((claim) => claim.workflowId === input.workflow))) continue;
      const owner = cleanupOwner(claims, snapshots);
      const ownerSnapshot = snapshots.find((snapshot) => snapshot.id === owner?.workflowId);
      const base = owner?.planId && ownerSnapshot?.type === "iteration" ? ownerSnapshot.delivery?.head_ref : ownerSnapshot?.branch?.target;
      targets.push({ kind: "remote-branch", ref: fullName!, branch, tip: tip ?? "", owner });
      remoteCandidates.push({ branch, tip: tip ?? "", base });
    }
  }
  const mergedLocalBranches: Record<string, string[]> = {};
  const localMergedByOid = new Map<string, string[]>();
  const remoteMembership = new Map<string, { positive: Map<string, string>; negative: Map<string, string> }>();
  for (const [base, oid] of baseOids) {
    if (!oid) continue;
    let localMerged = localMergedByOid.get(oid);
    if (!localMerged) {
      localMerged = (await gitProbe(invocation, ["branch", "--merged", oid, "--format=%(refname:short)"], main.root)).split(/\r?\n/).filter(Boolean);
      localMergedByOid.set(oid, localMerged);
    }
    mergedLocalBranches[base] = localMerged;
  }
  if (input.remote) {
    const remoteOids = new Set(remoteCandidates.flatMap(({ base }) => {
      const oid = base === undefined ? "" : baseOids.get(base) ?? "";
      return oid ? [oid] : [];
    }));
    for (const oid of remoteOids) {
      const [positive, negative] = await Promise.all([
        processReply(invocation, ["git", "for-each-ref", "--merged", oid, "--format=%(refname:short)%09%(objectname)", "refs/remotes/origin"], main.root),
        processReply(invocation, ["git", "for-each-ref", "--no-merged", oid, "--format=%(refname:short)%09%(objectname)", "refs/remotes/origin"], main.root),
      ]);
      const membership = (reply: ProcessReply) => new Map(reply.exitCode === 0
        ? reply.stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
          const [ref, tip] = line.split("\t");
          return [ref!.replace(/^origin\//, ""), tip ?? ""] as const;
        })
        : []);
      remoteMembership.set(oid, { positive: membership(positive), negative: membership(negative) });
    }
    for (const candidate of remoteCandidates) {
      const oid = candidate.base === undefined ? "" : baseOids.get(candidate.base) ?? "";
      if (!oid) continue;
      const membership = remoteMembership.get(oid);
      const positiveTip = membership?.positive.get(candidate.branch);
      const negativeTip = membership?.negative.get(candidate.branch);
      if (positiveTip === candidate.tip) remoteEvidence.push({ ...candidate, base: candidate.base!, ancestor: true, prMerged: null });
      else if (negativeTip === candidate.tip) remoteEvidence.push({ ...candidate, base: candidate.base!, ancestor: false, prMerged: null });
  }
  }
  const defaultBranch = (await gitProbe(invocation, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], main.root)).replace(/^origin\//, "") || records[0]?.branch;
  if (!defaultBranch) throw cleanupRefused("cannot determine the default branch");
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an apply
  // invocation re-plans after each deletion wave and EVERY destructive pass
  // re-obtains the open-PR base list: nothing is carried between passes, so a
  // probe failure in one pass yields `null` for that pass only (refusing just
  // the probed layer refs) and never silently reuses an earlier answer. Once
  // this invocation has seen a layer candidate, `probeOpenPrs` keeps the
  // probe live through the late passes too — the last layer ref may be gone
  // by then (post-deferred-worktree re-plan), but an open PR can still base
  // on a branch that pass would otherwise delete. A probe that cannot START
  // (gh not installed, a vanished cwd) fails closed the same way — a
  // `process.not-found` is also reported as a probe note so a missing gh is
  // not mistaken for an open PR — while a cancellation is never swallowed.
  let openPullRequestBases: CleanupFacts["openPullRequestBases"] = [];
  const probeNotes: string[] = [];
  const layerBranches = targets.filter((target) => target.kind !== "worktree" && LAYER_REF.test(target.branch)).map((target) => target.branch);
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — exact squash-merge PR proof for local branches without ancestor membership, probed only for a GitHub origin; any unverified answer contributes no row (fail closed).
  const needsPrProof = localCandidates.filter((candidate) => candidate.base !== undefined && candidate.base !== "" && !(mergedLocalBranches[candidate.base] ?? []).includes(candidate.branch));
  const probeMergedPr = async (candidates: typeof needsPrProof): Promise<void> => {
    if (candidates.length === 0) return;
    const slug = githubRepoOf(await gitProbe(invocation, ["remote", "get-url", "origin"], main.root));
    if (slug === undefined) return;
    for (const candidate of candidates) {
      let reply: ProcessReply | undefined;
      try {
        reply = await processReply(invocation, ["gh", "pr", "list", "--repo", slug, "--state", "merged", "--head", candidate.branch, "--base", candidate.base!, "--json", "headRefName,headRefOid,baseRefName,mergedAt", "--limit", "100"], main.root);
      } catch (error) {
        const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
        if (invocation.signal.aborted || code === "command.cancelled") throw error;
      }
      if (reply === undefined || reply.exitCode !== 0) continue;
      try {
        const rows = JSON.parse(reply.stdout) as unknown;
        if (!Array.isArray(rows) || rows.length >= 100) continue;
        const parsed: { branch: string; tip: string; base: string; prMerged: boolean }[] = [];
        for (const row of rows) {
          if (!isPlainObject(row) || typeof row.headRefName !== "string" || typeof row.headRefOid !== "string" || typeof row.baseRefName !== "string" || typeof row.mergedAt !== "string" || row.mergedAt === "") { parsed.length = 0; break; }
          parsed.push({ branch: row.headRefName, tip: row.headRefOid, base: row.baseRefName, prMerged: true });
        }
        localEvidence.push(...parsed);
      } catch {
        // see skills/mstar-branch-worktree/references/worktree-cleanup.md — unparsable probe output contributes no evidence.
      }
    }
  };
  await probeMergedPr(needsPrProof.filter((candidate) => LAYER_REF.test(candidate.branch)));
  if (layerBranches.length > 0 || probeOpenPrs) {
    const origin = await gitProbe(invocation, ["remote", "get-url", "origin"], main.root);
    const slug = githubRepoOf(origin);
    if (slug === undefined) {
      openPullRequestBases = null;
    } else {
      let reply: ProcessReply | undefined;
      try {
        reply = await processReply(invocation, ["gh", "pr", "list", "--repo", slug, "--state", "open", "--json", "baseRefName", "--limit", "1000"], main.root);
      } catch (error) {
        // see skills/mstar-branch-worktree/references/worktree-cleanup.md —
        // a cancelled probe stays an abort: the failure path never converts
        // a user cancellation into a cleanup decision (processReply checks
        // the signal the same way).
        const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
        if (invocation.signal.aborted || code === "command.cancelled") throw error;
        if (code === "process.not-found") {
          probeNotes.push(layerBranches.length > 0
            ? "`gh` was not found on PATH, so the open-PR probe could not run and only the layer refs were refused; install the GitHub CLI or put it on PATH, then rerun `mstar worktree cleanup` for this workflow."
            : "`gh` was not found on PATH, so the open-PR probe could not run in this pass and nothing was held back by it; install the GitHub CLI or put it on PATH, then rerun `mstar worktree cleanup` for this workflow.");
        }
      }
      let verified = false;
      const bases: string[] = [];
      if (reply !== undefined && reply.exitCode === 0) {
        verified = true;
        try {
          const rows = JSON.parse(reply.stdout) as unknown;
          if (!Array.isArray(rows) || rows.length >= 1000) {
            verified = false;
          } else {
            for (const row of rows) {
              if (typeof row !== "object" || row === null || !("baseRefName" in row) || typeof row.baseRefName !== "string") { verified = false; break; }
              bases.push(row.baseRefName);
            }
          }
        } catch {
          verified = false;
        }
      }
      openPullRequestBases = verified ? bases : null;
    }
  }
  const openPrRefused = (branch: string) => openPullRequestBases === null ? layerBranches.includes(branch) : openPullRequestBases.includes(branch);
  await probeMergedPr(needsPrProof.filter((candidate) => !LAYER_REF.test(candidate.branch) && !openPrRefused(candidate.branch)));
  const facts: CleanupFacts = { targets, worktrees: records, snapshots, defaultBranch, mergedLocalBranches, localEvidence, remoteEvidence, openPullRequestBases, openPullRequestProbeRefs: layerBranches };
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a detached checkout is removable only while its live
  // tip is held by a ref this run keeps: a deleted local ref has proven merge evidence (an ancestor of a protected base),
  // and a deleted remote ref may be a squash-merged head, so containment in a doomed ref never counts. A commit held only
  // by the checkout's HEAD would become garbage after removal. Fail closed on an unreadable HEAD and report the recovery.
  // The plan is recomputed with the fact (the deferred removal re-plans AFTER the branch waves, so the recheck is live).
  // Every detached checkout is proved, whoever recorded it: the delivery/operation path keys only choose the removal
  // phase (see classifyPhase), so they never decide whether a tip survives — an ordinary feature checkout can be
  // detached at a commit no ref contains before a plan ever reads it.
  const provisional = planWorktreeCleanup(selected, facts);
  const doomedRefs = new Set(provisional.filter((row) => row.verdict === "remove").map((row) =>
    row.kind === "local-branch" ? `refs/heads/${row.ref}` : row.kind === "remote-branch" ? `refs/remotes/${row.ref}` : ""));
  const detachedHeads = new Map<string, string>();
  for (const record of records) {
    if (record.branch !== null || record.isMain) continue;
    const head = await gitProbe(invocation, ["rev-parse", "--verify", "HEAD^{commit}"], record.path);
    detachedHeads.set(pathKey(record.path), head);
    const containingRefs = head === "" ? [] : (await gitProbe(invocation, ["for-each-ref", "--contains", head, "--format=%(refname)"], main.root)).split(/\r?\n/).filter(Boolean);
    record.detachedTipProven = head !== "" && containingRefs.some((ref) => !doomedRefs.has(ref));
  }
  const plan = planWorktreeCleanup(selected, facts);
  const decisionFacts = (row: CleanupDecision, workflowId = input.workflow, planId?: string): Record<string, unknown> => {
    const record = row.kind === "worktree" ? records.find((wt) => pathKey(wt.path) === pathKey(row.ref)) : undefined;
    const branchName = row.kind === "worktree" ? undefined : shortBranchName(row.ref);
    const attached = record ?? (branchName === undefined ? undefined : records.find((wt) => wt.branch !== null && wt.branch === branchName));
    const branch = row.kind === "worktree" ? record?.branch ?? undefined : branchName;
    return {
      workflow_id: workflowId,
      selected_workflow: input.workflow,
      ...(planId === undefined ? {} : { plan_id: planId }),
      status: snapshots.find((snapshot) => snapshot.id === workflowId)?.status,
      path: attached?.path ?? (row.kind === "worktree" ? row.ref : main.root),
      repo_root: main.root,
      ...(branch === undefined ? {} : { branch }),
      ...(row.kind === "worktree" ? { active_checkout_paths: [row.ref] } : {}),
      ...(input.harness === undefined ? {} : { harness }),
    };
  };
  // see packages/commands/src/refusal-recovery.ts (renderRecovery) — every registered cleanup decision note is the
  // registry's own operator text with this decision's concrete facts; an unregistered state keeps its retention note.
  for (const row of plan) {
    if (row.verdict !== "refuse" || !row.reason.startsWith("cleanup.refuse.")) continue;
    const record = row.kind === "worktree" ? records.find((wt) => pathKey(wt.path) === pathKey(row.ref)) : undefined;
    if (row.reason === "cleanup.refuse.protective-path") {
      const protections = (record?.operation?.protective ?? []).filter((claim) => claim.revisable);
      if (protections.length > 0) {
        for (const claim of protections) {
          const rendered = renderRecovery(row.reason, decisionFacts(row, claim.workflowId, claim.planId));
          if (rendered !== undefined) probeNotes.push(rendered);
        }
        continue;
      }
    }
    if (row.reason === "cleanup.refuse.operation-active") {
      const active = record?.operation?.active ?? [];
      let rendered = false;
      for (const workflowId of active) {
        const note = renderRecovery(row.reason, decisionFacts(row, workflowId));
        if (note === undefined) continue;
        rendered = true;
        probeNotes.push(note);
      }
      if (rendered) continue;
      if (active.length > 0 && record !== undefined) {
        probeNotes.push(`checkout "${record.path}" still holds an active operation record for workflow ${active.join(", ")}, so cleanup retained it; ${operationReleaseSequence(active[0]!, record.path, snapshots, harnessArgument, input.workflow)}.`);
        continue;
      }
    }
    if (row.reason === "cleanup.refuse.operation-changed") {
      const entries = record === undefined ? [] : (currentRecordsByPath.get(pathKey(record.path)) ?? []).filter((entry) =>
        entry.state === "released" && (entry.head !== record.tip || entry.branch !== record.branch));
      for (const entry of entries) {
        const facts: Record<string, unknown> = {
          ...decisionFacts(row, entry.workflowId),
          recorded_head: entry.head,
        };
        if (entry.branch === null) delete facts.branch;
        else facts.branch = entry.branch;
        const note = renderRecovery(row.reason, facts);
        if (note !== undefined) probeNotes.push(note);
      }
      continue;
    }
    if (row.reason === "cleanup.refuse.unreferenced-commit") {
      const head = record === undefined ? undefined : detachedHeads.get(pathKey(record.path));
      const note = renderRecovery(row.reason, {
        ...decisionFacts(row),
        commit: head ?? "",
        branch: "<branch-name>",
      });
      if (note !== undefined) probeNotes.push(note);
      continue;
    }
    const facts = decisionFacts(row);
    const rendered = renderRecovery(row.reason, facts);
    if (rendered !== undefined) {
      probeNotes.push(rendered);
      continue;
    }
    if (row.reason === "cleanup.refuse.locked-worktree") {
      probeNotes.push(`checkout "${row.ref}" is locked, so cleanup retained it; unlock it with ${gitCommand(["-C", main.root, "worktree", "unlock", row.ref])}, then rerun mstar worktree cleanup.`);
    } else if (row.reason === "cleanup.refuse.dirty-worktree") {
      probeNotes.push(`checkout "${row.ref}" is not clean, so cleanup retained it; commit or stash its changes (or discard them), then rerun mstar worktree cleanup.`);
    }
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — each retention names the row or workflow that
  // owns it AND the sequence that clears it in the claiming lifecycle's own state: a plan operation is admitted only on
  // a running lifecycle, so a paused claim is resumed before its row is released, and a recorded operation checkout is
  // released only by a non-terminal holder, so a stopped or failed one is reopened first. A protection is reported as the
  // cause only while it decides; a closed lifecycle's claim retains nothing and is attributed after the plan decides
  // whether the checkout stays at all, naming the reopen only for stopped or failed because completed never reopens.
  const attributions: Array<{ path: string; note: string }> = [];
  for (const record of records) {
    const operation = record.operation;
    if (operation === undefined) continue;
    if (operation.protective.some((claim) => claim.revisable) || operation.active.length > 0 || operation.changed.length > 0) continue;
    if (operation.protective.length === 0) continue;
    // see packages/commands/src/families/process.ts (cleanupOwner) — a closed row keeps its claimant position for the
    // ownership check but is never deletion authority; only a lifecycle that can reopen has a release to name, and a
    // completed row that shares its workflow's claims keeps that workflow in the refusal rather than clearing it.
    const closedClaims = claimsFor("path", record.path);
    for (const claim of operation.protective) {
      const status = snapshots.find((snapshot) => snapshot.id === claim.workflowId)?.status;
      // see packages/commands/src/families/process.ts (protectiveRetentionNote) — only the same row's own worktree claim
      // survives the reopened lifecycle as a non-terminal protection; an operation record left behind does not require
      // the second close, so it never earns that step in the note.
      const mixed = closedClaims.some((candidate) => candidate.workflowId === claim.workflowId && candidate.kind !== "protective");
      const rowWorktreeClaim = closedClaims.some((candidate) => candidate.workflowId === claim.workflowId && candidate.planId === claim.planId && candidate.kind === "worktree");
      attributions.push({
        path: record.path,
        note: protectiveRetentionNote(claim.workflowId, claim.planId, status, mixed, rowWorktreeClaim, record.path, harnessArgument, input.workflow),
      });
    }
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — an older released record is history, not ownership,
  // and the note is emitted even when this plan removes the checkout so the stale record is never read as a retention.
  for (const record of records) {
    const superseded = supersededReleases(recordedCheckouts.get(pathKey(record.path)) ?? []);
    if (superseded === undefined) continue;
    const holder = superseded.current.state === "active"
      ? `the current active ownership of workflow ${superseded.current.workflowIds.join(", ")}`
      : `the current released record of workflow ${superseded.current.workflowIds.join(", ")} at ${superseded.current.recordedAt}`;
    probeNotes.push(`checkout "${record.path}" carries released operation records from workflow ${superseded.workflowIds.join(", ")}, superseded by ${holder}, so those released records neither own nor retain the checkout.`);
  }
  // see packages/commands/src/families/process.ts (planWorktreeCleanup rule 4) — a closed lifecycle's claim decides
  // nothing, so its attribution is commentary on a retention and is withheld for a checkout this plan removes.
  for (const attribution of attributions) {
    if (plan.some((row) => row.kind === "worktree" && row.verdict === "remove" && pathKey(row.ref) === pathKey(attribution.path))) continue;
    probeNotes.push(attribution.note);
  }
  if (!input.apply) return ok("worktree.cleanup", { workflow: input.workflow, dryRun: true, decisions: plan, probeNotes });
  const evidenceBaseBranches = new Set(snapshots.flatMap((snapshot) => [snapshot.delivery?.head_ref, snapshot.branch?.target]).filter((value): value is string => Boolean(value)).map(shortBranchName));
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the first destructive wave re-plans from a fresh read,
  // so the workflow state and protection behind every removal it performs is the state answering that read, not the
  // dry-run answer. Rows this refresh no longer proves removable are simply not removed.
  // see packages/commands/src/families/process.ts (assertRemovalIdentity) — each wave that removes a checkout keeps the
  // inventory its own authorizing plan read, so this invocation's first read never decides a later wave's identity.
  const openingRecords: CleanupRecord[] = [];
  const openingRefresh = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0 || probeOpenPrs, openingRecords);
  if (openingRefresh.status !== "ok") return openingRefresh;
  const openingData = openingRefresh.data;
  const openingPlan = isPlainObject(openingData) && Array.isArray(openingData.decisions) ? openingData.decisions as CleanupDecision[] : [];
  if (isPlainObject(openingData) && Array.isArray(openingData.probeNotes)) probeNotes.push(...openingData.probeNotes.filter((note): note is string => typeof note === "string"));
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — branch
  // deletions are judged against the checkout that sits on the merge-evidence
  // base: a branch-attached checkout of that base, or the recorded DETACHED
  // delivery or operation checkout. Defer those worktrees until the branch
  // waves are done, classified by the opening plan's own inventory: a checkout
  // that switched onto that base before this read is deferred, while the
  // invocation's first read only says where it sat when the command started.
  const deferred = new Set(openingPlan.filter((row) => row.kind === "worktree" && row.verdict === "remove" && (detachedPathKeys.has(pathKey(row.ref)) || openingRecords.some((wt) => wt.path === row.ref && wt.branch !== null && evidenceBaseBranches.has(wt.branch)))).map(({ ref }) => ref));
  const openingInventory = await probeWorktreeBranches("opening");
  for (const row of openingPlan) if (row.kind === "worktree" && row.verdict === "remove" && !deferred.has(row.ref) && !openingRecords.find((wt) => wt.path === row.ref)?.isMain) {
    await removeWorktree(row, openingInventory, openingRecords);
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — `git
  // branch -d` judges merge evidence against the checkout it runs in, so a
  // branch merged only into a recorded target checkout must be deleted from
  // THAT checkout: the anchor's short branch name finds the worktree still
  // checked out on it (the raw qualified anchor never matches Git's short
  // names). Merge evidence itself stays on the raw anchor. A remote-tracking
  // anchor (`refs/remotes/origin/<name>`) has no checkout of its own: its
  // same-named local checkout only earns the deletion when its HEAD contains
  // the candidate tip — a stale namesake makes `git branch -d` refuse a
  // branch the recorded base proves merged, so the main checkout decides.
  // `planned` is the inventory of the plan deleting this row: a checkout that
  // switched onto the base before that read is the one this deletion uses,
  // while the invocation's first read may still report the branch it left.
  const deleteBranchRow = async (row: { ref: string }, planned: readonly CleanupRecord[]): Promise<true> => {
    const target = targets.find((candidate) => candidate.kind === "local-branch" && candidate.ref === row.ref);
    if (target === undefined) {
      throw cleanupRefused(`cleanup discovered branch "${row.ref}" after the candidate inventory was captured, so it carries no current merge proof; rerun mstar worktree cleanup with fresh facts to re-prove and clean it.`);
    }
    const owner = target?.owner;
    const ownerSnapshot = snapshots.find((snapshot) => snapshot.id === owner?.workflowId);
    const evidenceBase = owner?.planId !== undefined && ownerSnapshot?.type === "iteration" ? ownerSnapshot.delivery?.head_ref ?? null : ownerSnapshot?.branch?.target ?? null;
    const squashProven = owner !== null && target !== undefined && evidenceBase !== null && evidenceBase !== ""
      && localEvidence.some((entry) => entry.branch === target.branch && entry.tip === target.tip && entry.base === evidenceBase && entry.prMerged);
    const deleteSquashBranch = async (tip: string): Promise<boolean> => {
      if (!squashProven) return false;
      const inventory = await probeWorktreeBranches("branch-deletion");
      if ([...inventory.values()].some((entry) => entry.branch === row.ref)) {
        throw cleanupRefused(`cannot delete branch ${row.ref}: it is now checked out in a worktree, so cleanup retained it; detach or remove that checkout, then rerun mstar worktree cleanup.`);
      }
      const reply = await processReply(invocation, ["git", "update-ref", "-d", `refs/heads/${row.ref}`, tip], main.root);
      return reply.exitCode === 0;
    };
    if (owner?.planId !== undefined && ownerSnapshot?.type === "iteration") {
      const headRef = typeof ownerSnapshot.delivery?.head_ref === "string" ? ownerSnapshot.delivery.head_ref : "";
      const checkout = typeof ownerSnapshot.delivery_worktree_path === "string" ? ownerSnapshot.delivery_worktree_path : "";
      if (headRef === "" || checkout === "" || !fs.existsSync(checkout)) {
        throw cleanupRefused(`cannot delete branch ${row.ref}: workflow ${owner.workflowId} has no readable recorded delivery checkout for its delivery head ref; restore the detached delivery worktree and its layer ref, then rerun mstar worktree cleanup.`);
      }
      const record = planned.find((wt) => pathKey(wt.path) === pathKey(checkout));
      if (record === undefined || record.isMain) {
        throw cleanupRefused(`cannot delete branch ${row.ref}: the recorded delivery checkout ${checkout} is not a non-main linked worktree of this repository; recreate it with git worktree add --detach, then rerun mstar worktree cleanup.`);
      }
      const resolveCommonDir = async (cwd: string): Promise<string> => {
        const raw = await gitProbe(invocation, ["rev-parse", "--git-common-dir"], cwd);
        return raw === "" ? "" : pathKey(path.resolve(cwd, raw));
      };
      const controlCommon = await resolveCommonDir(main.root);
      const checkoutCommon = await resolveCommonDir(checkout);
      if (controlCommon === "" || checkoutCommon !== controlCommon) {
        throw cleanupRefused(`cannot delete branch ${row.ref}: the recorded delivery checkout ${checkout} belongs to a different repository (common Git dir ${checkoutCommon || "unreadable"}); restore the linked delivery worktree of this repository, then rerun mstar worktree cleanup.`);
      }
      const detachedProbe = await processReply(invocation, ["git", "symbolic-ref", "--quiet", "HEAD"], checkout);
      if (detachedProbe.exitCode !== 1) {
        throw cleanupRefused(`cannot prove the merge evidence for branch ${row.ref}: the recorded delivery checkout ${checkout} must be detached at the delivery head ref ${headRef}; inspect it with ${gitCommand(["-C", checkout, "symbolic-ref", "HEAD"])}, then rerun mstar worktree cleanup.`);
      }
      const baseOid = await gitProbe(invocation, ["rev-parse", "--verify", `${headRef}^{commit}`], main.root);
      const checkoutOid = await gitProbe(invocation, ["rev-parse", "--verify", "HEAD^{commit}"], checkout);
      if (baseOid === "" || checkoutOid !== baseOid) {
        throw cleanupRefused(`cannot prove the merge evidence for branch ${row.ref}: the recorded delivery checkout ${checkout} must be detached at the delivery head ref ${headRef || "(unrecorded)"} (resolved ${baseOid || "unreadable"}), but its HEAD is ${checkoutOid || "unreadable"}; restore it, then rerun mstar worktree cleanup.`);
      }
      const reply = await processReply(invocation, ["git", "branch", "-d", row.ref], checkout);
      if (reply.exitCode !== 0 && !(await deleteSquashBranch(target.tip))) throw cleanupRefused(reply.stderr.trim() || `${gitCommand(["branch", "-d", row.ref])} exited ${reply.exitCode}`);
      return true;
    }
    const base = ownerSnapshot?.branch?.target;
    const sameNamed = base === undefined ? undefined : planned.find((wt) => wt.branch === shortBranchName(base) && fs.existsSync(wt.path))?.path;
    const deletionCwd = sameNamed !== undefined && base !== undefined && base.startsWith("refs/remotes/")
      ? ((await processReply(invocation, ["git", "merge-base", "--is-ancestor", target?.tip ?? row.ref, "HEAD"], sameNamed)).exitCode === 0 ? sameNamed : main.root)
      : sameNamed ?? main.root;
    const reply = await processReply(invocation, ["git", "branch", "-d", row.ref], deletionCwd);
    if (reply.exitCode !== 0 && !(await deleteSquashBranch(target.tip))) throw cleanupRefused(reply.stderr.trim() || `${gitCommand(["branch", "-d", row.ref])} exited ${reply.exitCode}`);
    return true;
  };
  const deleteRemoteRow = async (row: { ref: string }): Promise<true> => {
    const target = targets.find((candidate) => candidate.kind === "remote-branch" && candidate.ref === row.ref);
    if (target === undefined) {
      throw cleanupRefused(`cleanup discovered remote branch "${row.ref}" after the candidate inventory was captured, so it carries no current merge proof; rerun mstar worktree cleanup with fresh facts to re-prove and clean it.`);
    }
    // The lease pins the tip this plan observed. Only git's own stale-lease
    // rejection ("(stale info)") is that expected blocker; a network, auth or
    // permission failure stays uncoded and reaches the classifier as an
    // unexpected fault. see packages/commands/src/families/process.ts (failure)
    const reply = await processReply(invocation, ["git", "push", `--force-with-lease=refs/heads/${target.branch}:${target.tip}`, "origin", `:refs/heads/${target.branch}`], main.root);
    if (reply.exitCode !== 0) {
      const message = reply.stderr.trim() || `git push --force-with-lease exited ${reply.exitCode}`;
      throw /\(stale info\)/.test(reply.stderr) ? cleanupRefused(message) : new Error(message);
    }
    return true;
  };
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — the
  // destructive waves: pass 2 removes ordinary branches and remote branches;
  // layer refs stay candidates until the final branch pass, which keeps the
  // re-probe live through the last branch wave (no base list is carried).
  // Pass 3 re-plans against a fresh probe and removes every still-removable
  // candidate; the deferred worktrees go last because branch deletions can
  // still need them as merge-evidence checkouts.
  const secondRecords: CleanupRecord[] = [];
  const refreshed = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0, secondRecords);
  if (refreshed.status !== "ok") return refreshed;
  const secondData = refreshed.data;
  const secondPlan = isPlainObject(secondData) && Array.isArray(secondData.decisions) ? secondData.decisions as CleanupDecision[] : [];
  if (isPlainObject(secondData) && Array.isArray(secondData.probeNotes)) probeNotes.push(...secondData.probeNotes.filter((note): note is string => typeof note === "string"));
  for (const row of secondPlan) if (row.kind === "local-branch" && row.verdict === "remove" && !LAYER_REF.test(row.ref)) await deleteBranchRow(row, secondRecords);
  for (const row of secondPlan) if (row.kind === "remote-branch" && row.verdict === "remove" && !LAYER_REF.test(row.ref.replace(/^origin\//, ""))) await deleteRemoteRow(row);
  const finalRecords: CleanupRecord[] = [];
  const finalRefresh = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0, finalRecords);
  if (finalRefresh.status !== "ok") return finalRefresh;
  const finalData = finalRefresh.data;
  const finalPlan = isPlainObject(finalData) && Array.isArray(finalData.decisions) ? finalData.decisions as CleanupDecision[] : [];
  if (isPlainObject(finalData) && Array.isArray(finalData.probeNotes)) probeNotes.push(...finalData.probeNotes.filter((note): note is string => typeof note === "string"));
  for (const row of finalPlan) if (row.kind === "local-branch" && row.verdict === "remove") await deleteBranchRow(row, finalRecords);
  for (const row of finalPlan) if (row.kind === "remote-branch" && row.verdict === "remove") await deleteRemoteRow(row);
  const removalRecords: CleanupRecord[] = [];
  const removalRefresh = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0, removalRecords);
  if (removalRefresh.status !== "ok") return removalRefresh;
  const removalData = removalRefresh.data;
  const removalPlan = isPlainObject(removalData) && Array.isArray(removalData.decisions) ? removalData.decisions as CleanupDecision[] : [];
  if (isPlainObject(removalData) && Array.isArray(removalData.probeNotes)) probeNotes.push(...removalData.probeNotes.filter((note): note is string => typeof note === "string"));
  const deferredRows = removalPlan.filter((row) => row.kind === "worktree" && deferred.has(row.ref));
  const phaseInventory = await probeWorktreeBranches("phase");
  const attachedRows: CleanupDecision[] = [];
  for (const row of deferredRows) {
    if (row.verdict !== "remove") continue;
    const phase = classifyPhase(row.ref, phaseInventory);
    if (phase === "absent") {
      throw cleanupRefused(`cannot prove the worktree phase for "${row.ref}": it is not in the live worktree inventory; inspect the checkout and rerun mstar worktree cleanup.`);
    }
    if (phase === "attached") attachedRows.push(row);
  }
  for (const row of attachedRows) await removeWorktree(row, phaseInventory, removalRecords);
  let postPlan: CleanupDecision[] = [];
  if (attachedRows.length > 0) {
    // see skills/mstar-branch-worktree/references/worktree-cleanup.md — a
    // deferred worktree's own branch was refused checked-out while the
    // checkout stood; apply executes only `remove` rows, so the post-removal
    // re-plan (never `git branch -d` against a stale plan) decides. Re-plan
    // until no PROVEN deletion is left; the candidate inventory is bounded
    // (only the invocation's captured targets), and a ref a re-plan discovers
    // without captured proof refuses instead of looping.
    let waves = 0;
    for (;;) {
      if (++waves > targets.length + 2) {
        throw cleanupRefused(`worktree cleanup did not converge after ${waves - 1} branch wave(s); a ref keeps reappearing without a resolvable candidate. Rerun mstar worktree cleanup with fresh facts.`);
      }
      const postRecords: CleanupRecord[] = [];
      const postRefresh = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0, postRecords);
      if (postRefresh.status !== "ok") return postRefresh;
      const postData = postRefresh.data;
      postPlan = isPlainObject(postData) && Array.isArray(postData.decisions) ? postData.decisions as CleanupDecision[] : [];
      if (isPlainObject(postData) && Array.isArray(postData.probeNotes)) probeNotes.push(...postData.probeNotes.filter((note): note is string => typeof note === "string"));
      let progressed = false;
      const inventory = await probeWorktreeBranches("post-removal");
      for (const row of postPlan) if (row.kind === "worktree" && row.verdict === "remove") {
        const phase = classifyPhase(row.ref, inventory);
        if (phase === "absent") {
          throw cleanupRefused(`cannot prove the worktree phase for "${row.ref}": it is not in the live worktree inventory; inspect the checkout and rerun mstar worktree cleanup.`);
        }
        if (phase !== "attached") continue;
        progressed = (await removeWorktree(row, inventory, postRecords)) || progressed;
      }
      for (const row of postPlan) if (row.kind === "local-branch" && row.verdict === "remove") { await deleteBranchRow(row, postRecords); progressed = true; }
      for (const row of postPlan) if (row.kind === "remote-branch" && row.verdict === "remove") { await deleteRemoteRow(row); progressed = true; }
      if (!progressed) break;
    }
  }
  const detachedRecords: CleanupRecord[] = [];
  const detachedRefresh = await cleanupWorktrees({ ...input, apply: false }, { ...invocation, cwd: main.root }, assertedOwnerKeys, layerBranches.length > 0, detachedRecords);
  if (detachedRefresh.status !== "ok") return detachedRefresh;
  const detachedData = detachedRefresh.data;
  const detachedPlan = isPlainObject(detachedData) && Array.isArray(detachedData.decisions) ? detachedData.decisions as CleanupDecision[] : [];
  if (isPlainObject(detachedData) && Array.isArray(detachedData.probeNotes)) probeNotes.push(...detachedData.probeNotes.filter((note): note is string => typeof note === "string"));
  const detachedInventory = await probeWorktreeBranches("detached");
  const detachedRows: CleanupDecision[] = [];
  for (const row of detachedPlan) {
    if (row.kind !== "worktree" || !deferred.has(row.ref) || !detachedPathKeys.has(pathKey(row.ref))) continue;
    detachedRows.push(row);
    if (row.verdict !== "remove") continue;
    const entry = detachedInventory.get(pathKey(row.ref));
    if (entry === undefined) {
      throw cleanupRefused(`cannot remove the detached checkout "${row.ref}": it is no longer in the live worktree inventory; inspect the checkout and rerun mstar worktree cleanup.`);
    }
    if (entry.branch !== null) {
      throw cleanupRefused(`cannot remove the detached checkout "${row.ref}": it is now attached to "${entry.branch}" after a detached removal was proven; rerun mstar worktree cleanup.`);
    }
    const containing = (await gitProbe(invocation, ["for-each-ref", "--contains", entry.head, "--format=%(refname)"], main.root)).split(/\r?\n/).filter(Boolean);
    if (entry.head === "" || containing.length === 0) {
      throw cleanupRefused(`cannot remove the detached checkout "${row.ref}": its HEAD ${entry.head || "(unreadable)"} is no longer reachable from any ref; retained — restore the line it carries and rerun mstar worktree cleanup.`);
    }
    const liveHead = await gitProbe(invocation, ["rev-parse", "--verify", "HEAD^{commit}"], row.ref);
    if (liveHead !== entry.head) {
      throw cleanupRefused(`cannot remove the detached checkout "${row.ref}": its HEAD moved after the proof (${entry.head || "unreadable"} -> ${liveHead || "unreadable"}); rerun mstar worktree cleanup.`);
    }
    await assertRemovalIdentity(row, entry, detachedRecords);
    await cleanupGit(invocation, ["worktree", "remove", row.ref], main.root);
  }
  // see skills/mstar-branch-worktree/references/worktree-cleanup.md — `deferred` is fixed from the opening plan, so a
  // detached checkout that only becomes removable after this apply's branch waves is kept for the next invocation; say so
  // instead of dropping it silently.
  for (const row of detachedPlan) if (row.kind === "worktree" && row.verdict === "remove" && !deferred.has(row.ref) && detachedPathKeys.has(pathKey(row.ref))) {
    probeNotes.push(`detached checkout "${row.ref}" became removable only after this apply's branch waves, so cleanup left it for the next invocation; rerun mstar worktree cleanup to remove it.`);
  }
  return ok("worktree.cleanup", { workflow: input.workflow, dryRun: false, decisions: [...plan, ...openingPlan, ...secondPlan, ...finalPlan, ...deferredRows, ...postPlan, ...detachedRows], probeNotes: [...new Set(probeNotes)] });
}

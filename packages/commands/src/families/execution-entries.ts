import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import { mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import { findingsCleanupGate } from "@mstar-harness/engine/collaboration";
import { DocumentFrontmatterError, WORKFLOW_COMPOUND_OUTCOMES, WORKFLOW_DELIVERY_KINDS, extractFrontmatterAndBody, parseDocumentFrontmatterEntries, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ExecutionIdentity, WorkflowSnapshot } from "@mstar-harness/engine/kernel";
import { assertPlanAdmission, canonicalRegisteredPlanPath, decodeExecutionSessionRef, derivePlanRegistration, evaluatePostMergeCloseFromExecutionAuthority, executionContextFor, isMissingPlanDocumentError, lookupRegistrationRetry, readRegistrationIntent, readExecutionAuthority, readExecutionCleanupState, readExecutionPlanAdmission, readExecutionState, readLatestTransitionReceipt, readOperationReceipt } from "@mstar-harness/engine/workflow";
import type { DerivedPlanRegistration, RegistrationRetryLookup } from "@mstar-harness/engine/workflow";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { engineErrorFacts } from "./family-refusal.js";
import { executeWorkflowNoteCoverage } from "./execution-ledgers.js";
import { executeSessionRecover } from "./session.js";
import { executeStatusWorkflowClose } from "./status.js";
import { executePlan } from "./plan.js";
import { withLeafSeat } from "../identity-supplies.js";
import { committedRegistrationReceipt, deriveFeatureCheckoutScope, deriveMatchingBranchCheckoutScope, executeWorkflow, workflowRefusalNext } from "./workflow.impl.js";
import type { WorkflowInput } from "./workflow.js";
import { scopedNext, withNavigation, type NavigationOutcome, type NavigationScope } from "./navigation.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

function errorCodeOf(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

function planRegistrationErrorCode(error: unknown): string {
  return errorCodeOf(error) ?? (error instanceof DocumentFrontmatterError ? "plan.run-quality" : "workflow.register.title-constraint");
}

type DerivedGitState = { branch: string | null; head_sha: string | null };
type DerivedEvidenceState = { open_memos: string[]; attempts: number };

const DERIVED_GIT_TIMEOUT_MS = 10_000;

function isSafeSegment(value: string): boolean {
  return value.trim() !== "" && value !== "." && value !== ".." && !value.includes("/") && !value.includes("\\") && !value.includes("\0");
}

function isContainedPath(target: string, root: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function runReadOnlyGit(cwd: string, args: readonly string[]): string | null {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: DERIVED_GIT_TIMEOUT_MS,
    env: { ...process.env, LC_ALL: "C", LANG: "C", GIT_OPTIONAL_LOCKS: "0" },
  });
  if (result.error !== undefined || result.status !== 0) return null;
  const trimmed = (result.stdout ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

function readDerivedGit(worktreePath: unknown): DerivedGitState | null {
  if (typeof worktreePath !== "string" || worktreePath.trim() === "") return null;
  try {
    if (!statSync(worktreePath).isDirectory()) return null;
  } catch {
    return null;
  }
  if (runReadOnlyGit(worktreePath, ["rev-parse", "--show-toplevel"]) === null) return null;
  const branch = runReadOnlyGit(worktreePath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const headSha = runReadOnlyGit(worktreePath, ["rev-parse", "--verify", "HEAD"]);
  return { branch, head_sha: headSha };
}

function isSteeringMemoOpen(content: string): { open: boolean; memoId: string | null } {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
  const header = fenced ? frontmatter : body.split(/\r?\n##\s+/)[0] ?? "";
  const open = /^(?:[-*+]\s+)?(?:\*\*)?status(?:\*\*)?\s*:\s*["']?open["']?\s*$/im.test(header);
  if (!open) return { open: false, memoId: null };
  const idMatch = /^(?:[-*+]\s+)?(?:\*\*)?memo_id(?:\*\*)?\s*:\s*["']?([^"'\r\n]+?)["']?\s*$/im.exec(header);
  return { open: true, memoId: idMatch?.[1]?.trim() ?? null };
}

const RESERVED_EVIDENCE_SEGMENTS = new Set(["packets", "steering"]);

function readEvidenceDirState(
  evidenceDir: string,
  realHarness: string,
  openIds: Set<string>,
): { readable: boolean; attempts: number } {
  let realEvidence: string;
  try {
    if (!statSync(evidenceDir).isDirectory()) return { readable: false, attempts: 0 };
    realEvidence = realpathSync(evidenceDir);
    if (!isContainedPath(realEvidence, realHarness)) return { readable: false, attempts: 0 };
  } catch {
    return { readable: false, attempts: 0 };
  }

  let attempts = 0;
  let manifestReadable = false;
  let steeringReadable = false;

  const manifestPath = join(evidenceDir, "manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const realManifest = realpathSync(manifestPath);
      if (isContainedPath(realManifest, realEvidence) && statSync(realManifest).isFile()) {
        const parsed = JSON.parse(readFileSync(realManifest, "utf8")) as unknown;
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          const record = parsed as Record<string, unknown>;
          manifestReadable = true;
          attempts = Array.isArray(record.attempts) ? record.attempts.length : 0;
          if (Array.isArray(record.memos)) {
            for (const memo of record.memos) {
              if (memo !== null && typeof memo === "object" && !Array.isArray(memo)) {
                const row = memo as Record<string, unknown>;
                if (row.status === "open" && typeof row.memo_id === "string" && row.memo_id.trim() !== "") {
                  openIds.add(row.memo_id);
                }
              }
            }
          }
        }
      }
    } catch {
      manifestReadable = false;
    }
  }

  const steeringDir = join(evidenceDir, "steering");
  if (existsSync(steeringDir)) {
    try {
      const realSteering = realpathSync(steeringDir);
      if (isContainedPath(realSteering, realEvidence) && statSync(realSteering).isDirectory()) {
        steeringReadable = true;
        for (const entry of readdirSync(realSteering)) {
          if (!entry.endsWith(".md")) continue;
          const memoPath = join(realSteering, entry);
          try {
            const realMemo = realpathSync(memoPath);
            if (!isContainedPath(realMemo, realSteering) || !statSync(realMemo).isFile()) continue;
            const check = isSteeringMemoOpen(readFileSync(realMemo, "utf8"));
            if (check.open) {
              openIds.add(check.memoId || entry.slice(0, -3));
            }
          } catch {
            continue;
          }
        }
      }
    } catch {
      steeringReadable = false;
    }
  }

  return { readable: manifestReadable || steeringReadable, attempts };
}

function readDerivedEvidence(harnessDir: string, workflowId: string, planId?: string): DerivedEvidenceState | null {
  if (!isSafeSegment(workflowId)) return null;
  let realHarness: string;
  try {
    realHarness = realpathSync(harnessDir);
  } catch {
    return null;
  }
  const trimmedPlanId = typeof planId === "string" ? planId.trim() : "";
  const usePlanSubdir =
    trimmedPlanId !== "" &&
    trimmedPlanId !== workflowId &&
    isSafeSegment(trimmedPlanId) &&
    !RESERVED_EVIDENCE_SEGMENTS.has(trimmedPlanId);
  const openIds = new Set<string>();
  const workflowRootDir = join(harnessDir, "evidence", workflowId);
  if (usePlanSubdir) {
    const scoped = readEvidenceDirState(join(workflowRootDir, trimmedPlanId), realHarness, openIds);
    return scoped.readable ? { open_memos: [...openIds].sort(), attempts: scoped.attempts } : null;
  }

  const root = readEvidenceDirState(workflowRootDir, realHarness, openIds);
  if (trimmedPlanId !== "") {
    return root.readable ? { open_memos: [...openIds].sort(), attempts: root.attempts } : null;
  }

  let readable = root.readable;
  let attempts = root.attempts;
  try {
    if (statSync(workflowRootDir).isDirectory()) {
      const realRoot = realpathSync(workflowRootDir);
      if (isContainedPath(realRoot, realHarness)) {
        for (const entry of readdirSync(workflowRootDir)) {
          if (!isSafeSegment(entry) || RESERVED_EVIDENCE_SEGMENTS.has(entry)) continue;
          const child = readEvidenceDirState(join(workflowRootDir, entry), realHarness, openIds);
          if (child.readable) {
            readable = true;
            attempts += child.attempts;
          }
        }
      }
    }
  } catch {
  }
  return readable ? { open_memos: [...openIds].sort(), attempts } : null;
}

function readDerivedSddPresence(harnessDir: string, planId: string): { present: boolean } | null {
  if (!isSafeSegment(planId)) return null;
  const sddDir = join(harnessDir, "sdd", planId);
  try {
    const realHarness = realpathSync(harnessDir);
    if (!statSync(sddDir).isDirectory()) return null;
    const realSdd = realpathSync(sddDir);
    if (!isContainedPath(realSdd, realHarness)) return null;
    return { present: true };
  } catch {
    return null;
  }
}

function readDerivedSddPlanIds(harnessDir: string, planIds: readonly string[]): string[] {
  const present = new Set<string>();
  for (const planId of planIds) {
    if (readDerivedSddPresence(harnessDir, planId)?.present === true) present.add(planId);
  }
  return [...present].sort();
}

function statusReadRecovery(code: string): string {
  if (code === "coordination.workflow-not-found") return "Read the registered workflows with mstar status validate, then pass the owning --workflow and --plan.";
  if (code === "store.corrupt") return "Preserve the store.db exactly where it is; inspect the cause with mstar status validate and continue in a fresh clone when work must go on.";
  if (code === "store.busy") return "Wait for the competing store writer to finish, then retry mstar plan status --plan <plan-id>.";
  if (code === "store.not-initialized") return "Create the ACTIVE execution authority with mstar harness init then mstar store init, then retry mstar plan status --plan <plan-id>.";
  if (code === "store.not-active") return "Complete a staged file-era store on the 5.x release line described in docs/migration-6.0.md, or create the ACTIVE execution authority with mstar harness init then mstar store init, then retry mstar plan status --plan <plan-id>.";
  if (code === "execution.not-active") return "Create the ACTIVE execution authority with mstar harness init then mstar store init (complete or abandon a staged file-era discard on the 5.x release line described in docs/migration-6.0.md first), then retry mstar plan status --plan <plan-id>.";
  if (code === "store.runtime-unsupported") return "Run mstar plan status with a runtime that provides native node:sqlite (Node.js >=24.18.0 on PATH); a retry that changes nothing reproduces this refusal.";
  if (code === "store.schema-unsupported") return "Preserve the store file and its sidecars, publish any collaboration rows through the release that wrote the store and verify the handoff, then initialize a fresh execution store and retry mstar plan status --plan <plan-id>.";
  if (code === "store.schema-drift") return "Use the harness build that owns the applied schema, then retry mstar plan status --plan <plan-id>.";
  return "Correct the store or runtime condition, then retry mstar plan status --plan <plan-id>.";
}

function leafRefusal(id: string, action: string): CommandEnvelope<never> {
  return refusalEnvelope({ command: id, status: "refused", code: "coordination.leaf-seat", exitCode: 1,
    message: `known leaf sessions cannot hold a workflow coordinator seat: ${action}`,
    details: { leaf_seat: true },
    recovery: "Run mstar workflow status in the leaf, then retry this entry in the non-leaf coordinating session." });
}


/*
 * The execution group's owner-approved entries. Every entry COMPOSES an existing
 * domain operation: registration, preparation, completion, the read projection,
 * binding/recovery/reopen/adoption, the terminal close and the discard. No
 * second state machine or store is introduced.
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 */

function ok<T>(id: string, data: T, next?: string[][]): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data, ...(next === undefined ? {} : { next }) };
}

function usage(id: string, message: string, recovery?: string): CommandEnvelope<never> {
  return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message, ...(recovery === undefined ? {} : { recovery }) });
}

function refused(id: string, code: string, message: string, recovery: string, details: Record<string, unknown> = {}): CommandEnvelope<never> {
  return refusalEnvelope({ command: id, status: "refused", code, exitCode: 1, message, details, recovery });
}

/** see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The public resume owns its attestation repair: the same verb rerun without the rejected document. */
function publicResumeRefusal(id: string, refusal: CommandEnvelope, input: Record<string, unknown>, workflow: string): CommandEnvelope {
  const published = publicEnvelope(id, refusal);
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The public resume owns its code family; the engine's reopen/discard codes stay internal.
  const translated = published.status === "ok"
    ? published
    : published.code.startsWith("workflow.reopen-")
      ? { ...published, code: published.code.replace("workflow.reopen-", "workflow.resume-") }
      : published.code.startsWith("session.recover.")
        ? { ...published, code: published.code.replace("session.recover.", "workflow.resume.") }
        : published;
  if (translated.status === "ok") return translated;
  if (translated.code === "workflow.resume-retired-anchor") {
    return { ...translated, next: [["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>", ...(typeof input.harness === "string" ? ["--harness", input.harness] : [])]] };
  }
  if (translated.code === "ENOENT") {
    if (input.adopt === true && Array.isArray(translated.next) && translated.next.length > 0) return translated;
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The attestation document could not be read: the store read plus the corrected input is the repair.
    return { ...translated, next: [["mstar", "status", "validate", ...(typeof input.harness === "string" ? ["--harness", input.harness] : [])]] };
  }
  if (!/attestation/.test(translated.code)) return translated;
  if (input.adopt === true) return translated;
  const prior = typeof input.priorSession === "string" ? input.priorSession : "<holder-session-id>";
  const next = [["mstar", "workflow", "resume", "--workflow", workflow, "--recover", "--prior-session", prior, "--reason", "<text>", "--operation", "<id>", ...(typeof input.harness === "string" ? ["--harness", input.harness] : [])]];
  return { ...translated, next };
}

/** see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The public close owns its envelope: the transition supplies the facts, this entry supplies id and the safe continuation. */
async function publicCloseRefusal(id: string, refusal: CommandEnvelope, workflow: string, input: Record<string, unknown>, context: InvocationContext): Promise<CommandEnvelope> {
  const published = publicEnvelope(id, refusal);
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The public resume owns its code family; the engine's reopen/discard codes stay internal.
  const translated = published.status === "ok"
    ? published
    : published.code.startsWith("workflow.reopen-")
      ? { ...published, code: published.code.replace("workflow.reopen-", "workflow.resume-") }
      : published.code.startsWith("session.recover.")
        ? { ...published, code: published.code.replace("session.recover.", "workflow.resume.") }
        : published;
  if (translated.status === "ok") return translated;
  if (translated.code === "workflow.resume-retired-anchor") {
    return { ...translated, next: [["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>", ...(typeof input.harness === "string" ? ["--harness", input.harness] : [])]] };
  }
  const next = await workflowRefusalNext(translated.code, translated.details, workflow, input, context);
  return next === undefined ? translated : { ...translated, next };
}

/** see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — A composed internal operation keeps its code, details and recovery; only the owning public id is published. */
function publicEnvelope(id: string, envelope: CommandEnvelope): CommandEnvelope {
  return envelope.command === id ? envelope : { ...envelope, command: id };
}

/** The one invocation scope: a continuation carries the root and identity this call resolved. see packages/commands/src/families/navigation.ts */
function scopeOf(context: InvocationContext, harness: string | undefined): NavigationScope {
  return { cwd: context.cwd, sessionId: context.sessionId, sessionIdSource: context.sessionIdSource, harness };
}

/** Results expose ids, state and evidence handles, never transport tokens. see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md */
function withoutTokens(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTokens);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "token" || key === "workflowToken" || key === "planTokens") continue;
    out[key] = withoutTokens(entry);
  }
  return out;
}

async function root(context: InvocationContext, harness: string | undefined, id: string): Promise<{ root: string } | CommandEnvelope<never>> {
  const resolved = resolveProcessHarnessDir(context.cwd, harness);
  return resolved === null
    ? usage(id, "no control harness resolved; supply an absolute harness")
    : { root: resolved };
}

type Workflows = ReadonlyArray<{
  state: Pick<WorkflowSnapshot, "id" | "status" | "type"> & Partial<WorkflowSnapshot>;
  plans: ReadonlyArray<{ plan: Record<string, unknown>; coordination?: Record<string, unknown> | null; deliveryRoute?: string }>;
  coordinator: { sessionId?: string } | null;
}>;

/** Every ACTIVE lifecycle whose rows carry this plan id; the target is never the newest one. see packages/engine/src/domains/workflow/execution-read.ts */
async function workflowsHoldingPlan(harnessDir: string, planId: string): Promise<Workflows> {
  const authority = await readExecutionAuthority({ harnessDir });
  const data = authority.data;
  const workflows = "workflows" in data ? (data.workflows as Workflows) : [];
  return workflows.filter((workflow) => workflow.plans.some((row) => String(row.plan.id) === planId));
}

function planRowOf(workflow: Workflows[number], planId: string): Record<string, unknown> | undefined {
  return workflow.plans.find((row) => String(row.plan.id) === planId)?.plan;
}

function coordinationOf(workflow: Workflows[number], planId: string): Record<string, unknown> | undefined {
  return workflow.plans.find((row) => String(row.plan.id) === planId)?.coordination ?? undefined;
}

/** The repair each close-check violation code names; one argv per distinct cause. see packages/engine/src/domains/workflow/iteration.ts */
function closeCheckNext(codes: readonly string[], workflow: string): string[][] | undefined {
  const close = codes.includes("PHASE6_ROOT_ENTRY_PRESENT") || codes.includes("PHASE6_NOT_TERMINAL");
  const lease = codes.includes("PHASE6_DANGLING_LEASE");
  const plan = codes.includes("PHASE6_PLAN_ROW_NOT_DONE");
  const invalid = codes.includes("PHASE6_INVALID_ROOT") || codes.includes("PHASE6_INVALID_SNAPSHOT");
  if (!close && !lease && !plan && !invalid) return undefined;
  const steps = [
    lease || invalid
      ? ["mstar", "status", "validate"]
      : close
        ? ["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"]
        : ["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"],
    ...(lease ? [["mstar", "workflow", "resume", "--workflow", workflow, "--recover", "--prior-session", "<holder>", "--reason", "<text>", "--attestation", "<absolute-json>", "--operation", "<id>"]] : []),
    ...(close && (lease || invalid) ? [["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"]] : []),
    ...(plan && (lease || invalid || close) ? [["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]] : []),
  ];
  return steps;
}

/**
 * The terminal-aware close-check verdict projected for `workflow status
 * --close-check`: a clean gate rides the status data, and any violation is one
 * `workflow.close-check-failed` refusal that retains every engine `PHASE6_*`
 * code. The gate opens the store read-only; nothing here writes a row, a lease
 * or a token.
 * see packages/engine/src/domains/workflow/iteration.ts (evaluatePostMergeCloseFromExecutionAuthority)
 */
async function closeCheckVerdict(
  id: string,
  harnessDir: string,
  workflow: string,
  scope: NavigationScope,
): Promise<{ closeCheck: { ok: true; violations: [] } } | CommandEnvelope<never>> {
  let gate;
  try {
    gate = await evaluatePostMergeCloseFromExecutionAuthority({ harnessDir }, workflow);
  } catch (error) {
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — a non-ACTIVE or unreadable authority keeps the status read's own refusal.
    return refused(id, "workflow.status-authority-unreadable", error instanceof Error ? error.message : String(error), "Correct the store or runtime condition with mstar status validate, then retry mstar workflow status --workflow <id> --close-check.");
  }
  if (gate.ok) return { closeCheck: { ok: true, violations: [] } };
  const violations = gate.violations.map((entry) => ({
    severity: entry.severity,
    code: entry.code,
    message: entry.message,
    ...(entry.fix === undefined ? {} : { recovery: entry.fix }),
  }));
  const codes = [...new Set(violations.map((entry) => entry.code))];
  const next = closeCheckNext(codes, workflow);
  return withNavigation(refusalEnvelope({
    command: id,
    status: "refused",
    code: "workflow.close-check-failed",
    exitCode: 1,
    message: `post-merge close check failed for workflow ${workflow}: ${codes.join(", ")}`,
    recovery: "Resolve every listed violation, then rerun mstar workflow status --workflow <workflow-id> --close-check.",
    details: { workflow_id: workflow, violations },
  }), next === undefined
    ? { terminal: { reason: "external-action-required", detail: "resolve the listed close-check violations; no single local argv repairs every violation" } }
    : { next }, scope);
}

/** The terminal identity row an unregistered lifecycle still publishes in one authority read. see packages/engine/src/domains/workflow/execution-store.ts */
function terminalOf(data: {
  terminalUnregistered?: ReadonlyArray<{ id: string; status: string }>;
  terminalAdoptions?: ReadonlyArray<{ id: string; status: string }>;
}, workflowId: string): { id: string; status: string } | undefined {
  return [...(data.terminalUnregistered ?? []), ...(data.terminalAdoptions ?? [])].find((entry) => entry.id === workflowId);
}

/** The scalar declarations a linted plan document states in its own frontmatter. see packages/engine/src/domains/workflow/plan-path.ts */
function declaredScalars(file: string): Map<string, string> {
  const extraction = extractFrontmatterAndBody(readFileSync(file, "utf8"));
  if (!extraction.fenced || extraction.frontmatter === "") return new Map();
  const entries = parseDocumentFrontmatterEntries(extraction.frontmatter, file);
  const scalars = new Map<string, string>();
  for (const [key, entry] of entries) {
    if (entry.kind !== "scalar" || entry.rawText === "") continue;
    const raw = entry.rawText;
    scalars.set(key, raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0] ? raw.slice(1, -1) : raw);
  }
  return scalars;
}

/** The lawful next step after a recorded completion: the terminal close is separate. see packages/engine/src/domains/workflow/workflow.ts */
function closeNext(workflowId: string | undefined, integration = false): NavigationOutcome {
  const workflow = workflowId ?? "<workflow-id>";
  return {
    next: [
      ["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"],
      ...(integration ? [["mstar", "plan", "done", "--workflow", workflow, "--plan", "<plan-id>", "--file", "<absolute-evidence.json>",
        "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>"]] : []),
    ],
  };
}

function planStatusNext(workflowId: string, planId: string, status: unknown, integration = false): string[][] {
  if (status === "InReview") {
    return [["mstar", "plan", "done", "--workflow", workflowId, "--plan", planId, "--file", "<absolute-evidence.json>",
      ...(integration ? ["--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>"] : [])]];
  }
  if (status === "Done") {
    return [["mstar", "workflow", "close", "--workflow", workflowId, "--reason", "<text>"]];
  }
  return [["mstar", "plan", "progress", "--workflow", workflowId, "--plan", planId, "--progress", "<json-progress-object>"]];
}

const planRunInput = z.object({
  planFile: z.string().min(1),
  plan: z.string().min(1).optional(),
  deliveryKind: z.enum(WORKFLOW_DELIVERY_KINDS).optional(),
  branchBase: z.string().min(1).optional(),
  branchWork: z.string().min(1).optional(),
  branchTarget: z.string().min(1).optional(),
  completionPolicy: z.string().min(1).optional(),
  worktreePath: z.string().min(1).optional(),
  workingBranch: z.string().min(1).optional(),
  findingsCleanup: z.enum(["zero-residual", "allow-residual"]).optional(),
  harness: z.string().optional(),
  operation: z.string().min(1).optional(),
}).strict();

const planStatusInput = z.object({
  plan: z.string().min(1),
  workflow: z.string().min(1).optional(),
  harness: z.string().optional(),
  mode: z.enum(["zero-residual", "allow-residual"]).optional(),
}).strict();

const planDoneInput = z.object({
  plan: z.string().min(1),
  workflow: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  deliveryBaseSha: z.string().min(1).optional(),
  deliveryResultSha: z.string().min(1).optional(),
  deliveryLayerRef: z.string().min(1).optional(),
  harness: z.string().optional(),
  operation: z.string().min(1).optional(),
  sessionRef: z.string().min(1).optional(),
}).strict();

const workflowStatusInput = z.object({
  workflow: z.string().min(1),
  plan: z.string().min(1).optional(),
  harness: z.string().optional(),
  closeCheck: z.boolean().optional(),
}).strict();

const workflowResumeInput = z.object({
  workflow: z.string().min(1).optional(),
  resumeRef: z.string().min(1).optional(),
  recover: z.boolean().optional(),
  adopt: z.boolean().optional(),
  reason: z.string().min(1).optional(),
  operation: z.string().min(1).optional(),
  priorSession: z.string().min(1).optional(),
  unowned: z.boolean().optional(),
  attestation: z.string().min(1).optional(),
  harness: z.string().optional(),
}).strict();

const workflowCloseInput = z.object({
  workflow: z.string().min(1).optional(),
  outcome: z.enum(["failed", "stopped"]).optional(),
  reason: z.string().min(1).optional(),
  compoundOutcome: z.enum(WORKFLOW_COMPOUND_OUTCOMES).optional(),
  compoundReason: z.string().min(1).optional(),
  harness: z.string().optional(),
  operation: z.string().min(1).optional(),
  sessionRef: z.string().min(1).optional(),
}).strict();

const workflowCleanupInput = z.object({
  workflow: z.string().min(1).optional(),
  reason: z.string().min(1).refine((value) => value.trim() !== "", "must be a non-empty string"),
  harness: z.string().optional(),
  operation: z.string().min(1).optional(),
}).strict();


const EXECUTION_OPTION_HELP: Readonly<Record<string, string>> = {
  planFile: "Path to the linted plan document under the canonical plans directory; derives plan id, title, and pointer.",
  plan: "Plan id to address or constrain against the plan document's plan_id.",
  deliveryKind: `Delivery kind (${WORKFLOW_DELIVERY_KINDS.join(" | ")}); derived from the plan document when omitted.`,
  branchBase: "Base branch anchor for the workflow.",
  branchWork: "Working feature branch anchor for the workflow.",
  branchTarget: "Target merge branch anchor for the workflow.",
  completionPolicy: "Completion policy override recorded for the workflow registration.",
  worktreePath: "Absolute path to the task worktree used for execution.",
  workingBranch: "Git branch checked out in the task worktree.",
  findingsCleanup: "Findings-cleanup policy recorded for the plan row (zero-residual | allow-residual).",
  harness: "Control harness root directory containing store.db and plans.",
  operation: "Optional replay identity for idempotent execution writes.",
  workflow: "Addressed workflow id.",
  mode: "What-if findings-cleanup gate override (zero-residual | allow-residual) without mutating the row.",
  file: "Absolute path to the UTF-8 JSON evidence file.",
  deliveryBaseSha: "Base commit SHA for the delivered change range.",
  deliveryResultSha: "Result commit SHA for the delivered change range.",
  deliveryLayerRef: "Workflow-owned layer ref publishing the delivery result.",
  sessionRef: "Active coordinator session reference (exec-session-v1 format).",
  closeCheck: "Optional close-readiness check mode for workflow status.",
  resumeRef: "Existing session reference identifying the workflow to resume.",
  recover: "Recover the coordinator binding using recorded attestation instead of ordinary resume.",
  adopt: "Adopt a terminal workflow under the current caller identity.",
  reason: "Operator-facing justification recorded with the operation.",
  priorSession: "Previous coordinator session id being replaced during recovery.",
  unowned: "Allow resuming or recovering a workflow with no active owner binding.",
  attestation: "Absolute path to the recovery attestation JSON document.",
  outcome: "Optional terminal close outcome for explicit failure or abandonment (failed | stopped); omit to record a completed close.",
  compoundOutcome: `Optional inline compound disposition for completed standalone development closes (${WORKFLOW_COMPOUND_OUTCOMES.join(" | ")}); avoids writing a temp JSON file.`,
  compoundReason: "Optional reason for --compound-outcome (required when --compound-outcome skipped).",
};

const SESSION_ID_OPTION = {
  key: "sessionId",
  flags: "--session-id <value>",
  required: false,
  context: "sessionId" as const,
  help: "Acquired coordinator session identity override (defaults to inherited env).",
};

const stableOptions = (keys: readonly string[], overrides: Readonly<Record<string, string>> = {}) => keys.map((key) => {
  const help = overrides[key] ?? EXECUTION_OPTION_HELP[key];
  return {
    key,
    flags: `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} <value>`,
    required: false,
    ...(help === undefined ? {} : { help }),
  };
});

export function getExecutionEntryCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: "plan.run",
      cli: {
        path: ["plan", "run"],
        arguments: [],
        options: [...stableOptions(Object.keys(planRunInput.shape)), SESSION_ID_OPTION],
      },
      input: planRunInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "planFile", ownership: "caller" as const, route, required: true, constraint: "the linted plan document under the canonical plans directory; its plan id, title and pointer are derived from it" },
        { name: "plan", ownership: "caller" as const, route, required: false, constraint: "optional plan id constraint; the document's own plan_id is the authority" },
        { name: "deliveryKind", ownership: "caller" as const, route, required: false, constraint: `one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}; derived from the document's delivery_kind when omitted` },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned registration replay id" },
      ]),
      description: "Admit one plan document into execution: derive its id, title and pointer, register the workflow (surfacing plan-quality findings as advisory recovery.warnings[]) and prepare the row when a worktree and branch are named or auto-derived from the checkout (auto-derive skips emit a warning). It writes no Done, merge, cleanup or issue, and a retry resolves the same workflow instead of creating a second one.",
      async execute(raw, context) {
        const id = "plan.run";
        if (context.leafSeat === true) return leafRefusal(id, "plan run registers a workflow and prepares its plan");
        const parsed = planRunInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        if ((input.worktreePath === undefined) !== (input.workingBranch === undefined)) {
          return usage(id, "--worktree-path and --working-branch are one group: supply both, or neither");
        }
        if (context.sessionId === undefined || context.sessionId.trim() === "") {
          return usage(id, "plan run requires an acquired coordinator identity; pass --session-id or launch under the coordinator binding");
        }
        const resolved = await root(context, input.harness, id);
        if ("status" in resolved) return resolved;
        // Composed steps reuse the registration's replay identity, so a retry
        // without --operation replays the same bind/prepare receipts instead of
        // minting new ones for one target.
        // see packages/engine/src/domains/workflow/execution-registration.ts
        const composeRun = async (
          planId: string,
          registration: unknown,
          options?: {
            anchors?: { branchBase?: string; branchWork?: string; branchTarget?: string };
            admissionWarnings?: ReadonlyArray<{ code: string; message: string }>;
          },
        ): Promise<CommandEnvelope> => {
          const operation = input.operation
            ?? (registration !== null && typeof registration === "object" && "operationId" in registration && typeof registration.operationId === "string" ? registration.operationId : randomUUID());
          // The registration records the creator; the coordinator binding is what
          // the same-invocation preparation acts through, and repeating it is a replay.
          // see packages/commands/src/families/plan.ts
          const binding = await executePlan("workflow.resume.bind", {
            workflow: planId,
            operation: `${operation}.bind`,
            ...(input.harness === undefined ? {} : { harness: input.harness }),
          }, context);
          if (binding.status !== "ok") return publicEnvelope(id, binding);
          let preparation: unknown;
          const explicitPreparation = input.worktreePath !== undefined || input.workingBranch !== undefined
            || input.findingsCleanup !== undefined;
          const derivedScope = !explicitPreparation && options?.anchors !== undefined
            ? (deriveFeatureCheckoutScope({
              cwd: context.cwd,
              harnessRoot: resolved.root,
              protectedBranches: [options.anchors.branchBase, options.anchors.branchTarget],
            }) ?? (options.anchors.branchWork !== undefined
              ? deriveMatchingBranchCheckoutScope({
                cwd: context.cwd,
                harnessRoot: resolved.root,
                expectedBranch: options.anchors.branchWork,
                protectedBranches: [options.anchors.branchBase, options.anchors.branchTarget],
              })
              : undefined))
            : undefined;
          const autoScope = derivedScope !== undefined && (options?.anchors?.branchWork === undefined || derivedScope.workingBranch === options.anchors.branchWork)
            ? derivedScope
            : undefined;
          const effectiveWorktreePath = input.worktreePath ?? autoScope?.worktreePath;
          const effectiveWorkingBranch = input.workingBranch ?? autoScope?.workingBranch;
          // The preparation payload is part of the operation identity: an identical
          // retry replays it, a changed payload gets a new id instead of colliding
          // with the registration-derived one.
          // see packages/engine/src/application/execution-coordination.ts
          const preparationDigest = createHash("sha256").update(JSON.stringify({
            worktreePath: effectiveWorktreePath ?? null,
            workingBranch: effectiveWorkingBranch ?? null,
            findingsCleanup: input.findingsCleanup ?? null,
          }), "utf8").digest("hex").slice(0, 16);
          const preparationOperation = input.operation === undefined ? `${operation}.prepare.${preparationDigest}` : `${operation}.prepare`;
          const hasPreparation = explicitPreparation || autoScope !== undefined;
          const autoPrepareWarnings: Array<{ code: string; message: string }> = [];
          if (hasPreparation) {
            const prepared = await executePlan("plan.prepare", {
              workflow: planId,
              plan: planId,
              ...(effectiveWorktreePath === undefined ? {} : { worktreePath: effectiveWorktreePath }),
              ...(effectiveWorkingBranch === undefined ? {} : { workingBranch: effectiveWorkingBranch }),
              ...(input.findingsCleanup === undefined ? {} : { findingsCleanup: input.findingsCleanup }),
              ...(input.harness === undefined ? {} : { harness: input.harness }),
              operation: preparationOperation,
            }, context);
            if (prepared.status !== "ok") {
              if (explicitPreparation) return publicEnvelope(id, prepared);
              autoPrepareWarnings.push({
                code: "plan.auto-prepare-skipped",
                message: `auto-derived plan.prepare refused (${prepared.code}): ${prepared.message}`,
              });
            } else {
              preparation = withoutTokens(prepared.data);
            }
          }
          const admissionWarnings = [...(options?.admissionWarnings ?? []), ...autoPrepareWarnings];
          const next = scopedNext([
            ["mstar", "plan", "status", "--workflow", planId, "--plan", planId],
          ], scopeOf(context, input.harness));
          return ok(id, {
            workflowId: planId,
            planId,
            registration: withoutTokens(registration),
            binding: withoutTokens("data" in binding ? binding.data : undefined),
            ...(preparation === undefined ? {} : { preparation }),
            ...(admissionWarnings.length === 0 ? {} : { recovery: { warnings: admissionWarnings } }),
          }, next);
        };
        let registration: DerivedPlanRegistration;
        try {
          registration = derivePlanRegistration({ harnessDir: resolved.root, plan: { ...(input.plan === undefined ? {} : { id: input.plan }), file: input.planFile } });
        } catch (error) {
          // The plan document is the intent's own input, and one committed
          // operation id is authoritative for one intent: only a DELETED document
          // falls back to its receipt, and only when the caller presents that
          // committed intent. The live header's anchors can move through a
          // supported repair, so the comparison is the engine's registration
          // fingerprint over the intent this call still holds — the caller
          // session included — and never the current projection.
          // see packages/engine/src/domains/workflow/plan-path.ts (isMissingPlanDocumentError)
          // see packages/engine/src/domains/workflow/execution-registration.ts (lookupRegistrationRetry)
          const selectedPlan = input.plan ?? basename(input.planFile).replace(/\.md$/, "");
          const stored = isMissingPlanDocumentError(error) && input.operation !== undefined
            ? await committedRegistrationReceipt(resolved.root, input.operation)
            : undefined;
          if (stored === undefined) {
            const code = planRegistrationErrorCode(error);
            return refused(id, code, error instanceof Error ? error.message : String(error), "Correct the selected plan document or its declared id/title, then retry mstar plan run --plan-file <absolute-plan.md>.");
          }
          const conflict = (why: string) => refused(id, "execution.operation-conflict", `operation '${String(input.operation)}' is committed for a different registration than the selected plan '${selectedPlan}': ${why}`, "Rerun the committed operation with mstar plan run --plan-file <absolute-plan.md> --operation <committed-operation-id>, or pass a new --operation id for a new intent.");
          if (stored.workflowId !== selectedPlan) return conflict("it is committed for another workflow id");
          // see packages/engine/src/domains/workflow/execution-registration.ts - The receipt records the intent it was
          // committed under: a deleted document cannot re-derive its facts and the live header can move through a
          // supported repair, so the retry presents the recorded plan row and delivery facts with the caller's explicit
          // inputs as given. A changed explicit input still conflicts in the fingerprint.
          const intent = input.operation === undefined ? null : await readRegistrationIntent({ harnessDir: resolved.root }, input.operation);
          if (intent === null || intent.workflow.kind !== "plan") return conflict("its receipt records no retained registration intent");
          const recorded = intent.workflow.options;
          let pointer: string;
          try {
            pointer = canonicalRegisteredPlanPath({ harnessRoot: resolved.root, planId: selectedPlan, file: input.planFile }).planPath;
          } catch {
            return conflict("the selected plan file is not that plan's registered pointer");
          }
          if (pointer !== recorded.plan.file) return conflict("the selected plan file is that row's registered pointer in another spelling");
          const identity = withLeafSeat(
            (context.executionIdentity ?? {
              source: context.host === undefined ? "local" : "host",
              sessionId: context.sessionId ?? "",
              workflowId: selectedPlan,
              role: "coordinator",
            }) satisfies ExecutionIdentity,
            context,
          );
          let retry: RegistrationRetryLookup;
          try {
            retry = await lookupRegistrationRetry(
              executionContextFor({ harnessDir: resolved.root }, identity, { allowUnsetSessionId: true }),
              {
                actor: intent.actor,
                operationId: input.operation,
                workflow: {
                  kind: "plan",
                  workflowId: stored.workflowId,
                  options: {
                    ...recorded,
                    ...(input.deliveryKind === undefined ? {} : { deliveryKind: input.deliveryKind }),
                    ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }),
                    ...(input.branchWork === undefined ? {} : { branchWork: input.branchWork }),
                    ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }),
                    ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }),
                  },
                },
              },
            );
          } catch (error) {
            const facts = engineErrorFacts(error);
            if (facts.code === undefined) throw error;
            const message = error instanceof Error ? error.message : String(error);
            // Only the request contract's own rejection is the caller's bad flag; any other coded engine error keeps its code and message.
            // see packages/engine/src/domains/workflow/execution-registration-request.ts (validateRegistrationRequest)
            if (facts.code !== "coordination.invalid-input") {
              return refused(id, facts.code, message, "Wait for the reported condition to clear, then retry mstar plan run --plan-file <absolute-plan.md> --operation <committed-operation-id>.", facts.details);
            }
            return refused(id, facts.code, message,
              "Correct or omit the invalid explicit delivery flag (--delivery-kind, --branch-base, --branch-work, --branch-target, --completion-policy), then retry mstar plan run --plan-file <absolute-plan.md> --operation <committed-operation-id>.");
          }
          if (retry.kind === "conflict") return conflict("its caller, delivery facts or plan row changed");
          if (retry.kind === "absent") {
            const code = planRegistrationErrorCode(error);
            return refused(id, code, error instanceof Error ? error.message : String(error), "Correct the selected plan document or its declared id/title, then retry mstar plan run --plan-file <absolute-plan.md>.");
          }
          return await composeRun(stored.workflowId, { operationId: retry.receipt.operationId, workflowId: retry.receipt.workflowId });
        }
        const planId = registration.plan.id;
        const declared = declaredScalars(registration.plan.file);
        const deliveryKind = input.deliveryKind ?? declared.get("delivery_kind");
        if (deliveryKind === undefined || !(WORKFLOW_DELIVERY_KINDS as readonly string[]).includes(deliveryKind)) {
          return usage(id, `the plan document declares no valid delivery_kind; pass --delivery-kind ${WORKFLOW_DELIVERY_KINDS.join(" | ")}`);
        }
        // The document is the declaration authority: a directive `create <branch>
        // from <base>` names both anchors, a plain scalar names the work branch,
        // and main_worktree_branch is the creation/merge anchor. An explicit input
        // wins; a development registration that still lacks an anchor refuses
        // BEFORE any write. see packages/engine/src/domains/workflow/plan-path.ts
        const working = declared.get("working_branch");
        const main = declared.get("main_worktree_branch");
        const directive = working === undefined ? undefined : /^create\s+(\S+)\s+from\s+(\S+)$/i.exec(working);
        const branchWork = input.branchWork ?? (directive?.[1] ?? (working !== undefined && !/\s/.test(working) ? working : undefined));
        const branchBase = input.branchBase ?? directive?.[2] ?? main;
        const branchTarget = input.branchTarget ?? main;
        if (deliveryKind === "development") {
          const missing = [
            ...(branchWork === undefined ? ["working_branch (a branch name) or --branch-work"] : []),
            ...(branchTarget === undefined ? ["main_worktree_branch or --branch-target"] : []),
          ];
          if (missing.length > 0) {
            return usage(id, `a development registration needs its delivery anchors and the plan document does not declare them: ${missing.join(", ")}`);
          }
        }
        const completionPolicy = input.completionPolicy ?? declared.get("completion_policy");
        if (deliveryKind === "verification/report-only" && completionPolicy === undefined) {
          return usage(id, "a report-only registration needs its completion policy: declare completion_policy in the plan frontmatter or pass --completion-policy");
        }
        // Target uniqueness before any write: a plan already owned by a DIFFERENT
        // workflow id refuses instead of creating a second workflow for one target.
        // The SAME derived id is left to the original registration transaction,
        // whose intent replay/conflict handling is the only replay authority.
        // see packages/engine/src/domains/workflow/execution-registration.ts
        const existing = await workflowsHoldingPlan(resolved.root, planId).catch(() => undefined);
        if (existing === undefined) {
          return refused(id, "plan.run-authority-unreadable", "the execution authority could not be read, so no registration was attempted", "Correct the store or runtime condition with mstar status validate, then retry the same plan run.");
        }
        // Only PLAN lifecycles own an executable target: iteration rows are
        // reviewed membership, not ownership, so they neither poison this plan
        // nor create a second owner.
        // see packages/engine/src/domains/workflow/execution-registration.ts
        const planHolders = existing.filter((workflow) => workflow.state.type === "plan");
        if (planHolders.length > 1) {
          return refused(id, "plan.run-ambiguous", `plan ${planId} appears in ${planHolders.length} active plan workflows`, `Select the owning workflow explicitly in the plan rows, or read them with mstar status validate; no registration was attempted.`, { workflows: planHolders.map((workflow) => workflow.state.id) });
        }
        const holder = planHolders[0]?.state.id;
        if (holder !== undefined && holder !== planId) {
          return refused(id, "plan.run-target-conflict", `plan ${planId} is already executed by workflow ${holder}, which is not the id this plan derives`, "Continue the workflow that already owns this plan with mstar plan status; registering a second workflow for one plan target is refused.", { plan_id: planId, workflow_id: holder });
        }
        const workflowId = planId;
        // A NEW registration proves the shared plan admission first: one result
        // composing the schema, the quality bar and the Goal Contract, so this
        // route and an iteration row admit and refuse the same documents. A
        // registration replay must not depend on the document's current bytes.
        // see packages/engine/src/domains/workflow/execution-registration-request.ts
        const replayExpected = existing.some((workflow) => workflow.state.id === planId);
        const admissionWarnings: Array<{ code: string; message: string }> = [];
        if (!replayExpected) {
          try {
            const warnings = assertPlanAdmission(readFileSync(registration.plan.file, "utf8"), `plan ${planId}`);
            for (const warning of warnings) {
              admissionWarnings.push({
                code: warning.code,
                message: warning.fix === undefined ? warning.message : `${warning.message} (fix: ${warning.fix})`,
              });
            }
          } catch (error) {
            const details = error !== null && typeof error === "object" && "details" in error ? error.details : undefined;
            const violations = details !== null && typeof details === "object" && "violations" in details ? details.violations : [];
            const warnings = details !== null && typeof details === "object" && "warnings" in details ? details.warnings : undefined;
            return refused(
              id,
              "plan.run-quality",
              "the selected plan document fails the plan quality bar",
              "Correct the reported plan violations, then retry mstar plan run --plan-file <absolute-plan.md>.",
              { violations, ...(Array.isArray(warnings) && warnings.length > 0 ? { warnings } : {}) },
            );
          }
        }
        // The registration's replay identity is the INTENT: a caller-supplied
        // operation pins it, an omitted one is derived by the registration seam,
        // so an ordinary retry replays the committed receipt instead of colliding
        // with the create-only row.
        // see packages/engine/src/domains/workflow/execution-registration.ts
        const registerInput: WorkflowInput = {
          workflow: workflowId,
          planId,
          planTitle: registration.plan.title,
          planFile: registration.plan.file,
          deliveryKind: deliveryKind as never,
          ...(branchBase === undefined ? {} : { branchBase }),
          ...(branchWork === undefined ? {} : { branchWork }),
          ...(branchTarget === undefined ? {} : { branchTarget }),
          ...(completionPolicy === undefined ? {} : { completionPolicy }),
          ...(input.operation === undefined ? {} : { operation: input.operation }),
          ...(input.harness === undefined ? {} : { harness: input.harness }),
        };
        const registrationResult = await executeWorkflow("plan.run.register", registerInput, context);
        if (registrationResult.status !== "ok") return publicEnvelope(id, registrationResult);
        return await composeRun(planId, registrationResult.data, {
          anchors: { branchBase, branchWork, branchTarget },
          admissionWarnings,
        });
      },
    },
    {
      id: "plan.status",
      cli: { path: ["plan", "status"], arguments: [], options: stableOptions(Object.keys(planStatusInput.shape)) },
      input: planStatusInput,
      output: commandEnvelopeSchema,
      effects: ["read"],
      requirements: (["cli", "mcp"] as const).map((route) => ({ name: "plan", ownership: "caller" as const, route, required: true, constraint: "the plan id to read; the addressed workflow is explicit or uniquely resolved from the plan rows" })),
      description: "Read one plan row's authoritative state, progress, open-findings verdict, and derived git/evidence/SDD presence plus the lawful next steps. Read-only (no CAS token published); an ambiguous plan id refuses instead of selecting the most recent workflow.",
      async execute(raw, context) {
        const id = "plan.status";
        for (const [key, flag] of [["protectWorktreePath", "--protect-worktree-path"], ["unprotectWorktreePath", "--unprotect-worktree-path"]] as const) {
          if (raw !== null && typeof raw === "object" && key in raw) {
            return usage(id, `${flag} is a keep-claim input; only plan prepare consumes it`, "Record or release the claim with mstar plan prepare --workflow <workflow-id> --plan <plan-id> --protect-worktree-path <absolute-path>, then read the row with mstar plan status --workflow <workflow-id> --plan <plan-id>.");
          }
        }
        const parsed = planStatusInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        const resolved = await root(context, input.harness, id);
        if ("status" in resolved) return resolved;
        let workflows: Workflows;
        // The ownership rule is the engine's ONE admission: an omitted workflow
        // is resolved there instead of re-implementing the selection here.
        // see packages/engine/src/domains/workflow/execution-store.ts
        let workflowFilter = input.workflow;
        if (workflowFilter === undefined) {
          let admission;
          try {
            admission = await readExecutionPlanAdmission({ harnessDir: resolved.root }, input.plan);
          } catch (error) {
            const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "plan.status-authority-unreadable";
            return refused(id, code, error instanceof Error ? error.message : String(error), statusReadRecovery(code));
          }
          if (admission.kind === "absent") {
            const notFound = refused(id, "coordination.plan-not-found", `plan ${input.plan} is not an ACTIVE plan row`, "Read the registered workflows with mstar status validate, then pass the owning --workflow and --plan.", { plan_id: input.plan });
            return { ...notFound, next: [["mstar", "status", "validate", "--harness", resolved.root]] };
          }
          if (admission.kind === "ambiguous") {
            return refused(id, "plan.status-ambiguous", `plan ${input.plan} resolves to ${admission.workflowIds.length} workflows`, "Read one of them with mstar plan status --workflow <workflow-id> --plan <plan-id>; the read never picks the most recent workflow.", { workflows: admission.workflowIds });
          }
          workflowFilter = admission.workflowId;
        }
        try {
          const authority = await readExecutionAuthority({ harnessDir: resolved.root }, { workflowId: workflowFilter });
          const data = authority.data;
          workflows = "workflows" in data ? (data.workflows as Workflows) : [];
        } catch (error) {
          const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "plan.status-authority-unreadable";
          const denied = refused(id, code, error instanceof Error ? error.message : String(error), statusReadRecovery(code));
          return code === "coordination.plan-not-found" ? { ...denied, next: [["mstar", "status", "validate", "--harness", resolved.root]] } : denied;
        }
        const matches = workflows.filter((workflow) => planRowOf(workflow, input.plan) !== undefined);
        if (matches.length === 0) {
          const unowned = refused(id, "coordination.plan-not-found", `plan ${input.plan} is not a row of any selected workflow`, "Read the registered workflows with mstar status validate, then pass the owning --workflow and --plan.", { plan_id: input.plan });
          return { ...unowned, next: [["mstar", "status", "validate", "--harness", resolved.root]] };
        }
        // A lawful iteration row beside its plan owner is not ambiguity: the read
        // selects the single plan-type owner, exactly as the shared admission
        // does. More than one plan owner, or several iteration-only matches,
        // stays a refusal.
        // see packages/engine/src/domains/workflow/execution-store.ts
        let workflow = matches.length === 1 ? matches[0]! : undefined;
        if (workflow === undefined) {
          const planOwners = matches.filter((candidate) => candidate.state.type === "plan");
          if (planOwners.length === 1) {
            workflow = planOwners[0]!;
          } else {
            const refusedIds = (planOwners.length > 1 ? planOwners : matches).map((candidate) => candidate.state.id);
            return refused(id, "plan.status-ambiguous", `plan ${input.plan} resolves to ${refusedIds.length} workflows`, "Read one of them with mstar plan status --workflow <workflow-id> --plan <plan-id>; the read never picks the most recent workflow.", { workflows: refusedIds });
          }
        }
        const plan = planRowOf(workflow, input.plan)!;
        const coordination = coordinationOf(workflow, input.plan) ?? {};
        const prepared = (coordination.prepared ?? {}) as Record<string, unknown>;
        const preparedCleanup = prepared.findings_cleanup === "zero-residual" ? "zero-residual" : "allow-residual";
        const gateMode = input.mode ?? preparedCleanup;
        const findings = await findingsCleanupGate({ harnessDir: resolved.root }, input.plan, { mode: gateMode })
          .then((gate) => gate.ok
            ? { ok: true, violations: [], collaboration: gate.collaboration }
            : { ok: false, code: gate.violations[0]?.code ?? "findings.cleanup-refused", violations: gate.violations })
          .catch((error: unknown) => ({
            ok: false,
            code: error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "findings.cleanup-unavailable",
            violations: [],
          }));
        const workflowId = workflow.state.id;
        const status = plan.status;
        const metadata = (plan.metadata ?? {}) as Record<string, unknown>;
        const scope = scopeOf(context, input.harness);
        const derived = {
          git: readDerivedGit(metadata.worktree_path),
          evidence: readDerivedEvidence(resolved.root, workflowId, input.plan),
          sdd: readDerivedSddPresence(resolved.root, input.plan),
        };
        return ok(id, {
          workflowId,
          plan: { id: plan.id, title: plan.title, file: plan.file, status, metadata: plan.metadata },
          progress: coordination.progress ?? null,
          prepared: {
            acceptanceGate: prepared.qa_gate ?? "pm-acceptance",
            findingsCleanup: prepared.findings_cleanup ?? "allow-residual",
            worktreePath: metadata.worktree_path ?? null,
            workingBranch: metadata.working_branch ?? null,
          },
          findings: input.mode === undefined
            ? { ...findings, mode: preparedCleanup, effectiveMode: preparedCleanup }
            : { ...findings, whatIf: true, mode: input.mode, effectiveMode: preparedCleanup },
          workflow: { id: workflowId, status: workflow.state.status, type: workflow.state.type, phase: workflow.state.phase },
          derived,
        }, scopedNext(planStatusNext(workflowId, input.plan, status, workflow.plans.find((row) => String(row.plan.id) === input.plan)?.deliveryRoute === "integration"), scope));
      },
    },
    {
      id: "plan.done",
      cli: { path: ["plan", "done"], arguments: [], options: [...stableOptions(Object.keys(planDoneInput.shape)), SESSION_ID_OPTION] },
      input: planDoneInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "plan", ownership: "caller" as const, route, required: true },
        { name: "file", ownership: "caller" as const, route, required: false, constraint: "optional absolute completion evidence JSON holding QC reports, the consolidated QC decision and the PM Acceptance pass report; when omitted, completion proceeds with truthful advisory warnings" },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned completion replay id" },
      ]),
      description: "Record plan completion (optional --file completion evidence JSON; when omitted, completion proceeds with truthful advisory recovery.warnings[] while hard guards such as steering memos still apply), and report implementation completion and delivery completion as SEPARATE facts. It never merges, publishes, or closes the workflow.",
      async execute(raw, context) {
        const id = "plan.done";
        const parsed = planDoneInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        // A leaf never reaches a coordinator write, and a terminal replay is a
        // coordinator read of the close receipt: both refuse before any path.
        // see packages/commands/src/identity-supplies.ts
        if (context.leafSeat === true) return leafRefusal(id, "plan done records completion and reads its terminal receipt");
        // A completed close already recorded the terminal facts; re-running done
        // reports THOSE facts. The replay resolves the terminal plan owner even
        // without --workflow, and never echoes the caller's file as evidence.
        // see packages/engine/src/domains/workflow/execution-store.ts
        {
          const preRoot = resolveProcessHarnessDir(context.cwd, input.harness);
          // A current ACTIVE owner always wins over the historical terminal
          // fallback; a terminal replay must never shadow it.
          // see packages/engine/src/domains/workflow/execution-store.ts
          const activeOwners = preRoot === null ? [] : await workflowsHoldingPlan(preRoot, input.plan).then((holders) => holders.filter((holder) => holder.state.type === "plan")).catch(() => []);
          if ((activeOwners.length === 0 || input.workflow !== undefined) && preRoot !== null) {
            const state = await readExecutionState({ harnessDir: preRoot }).then((read) => read.data).catch(() => undefined);
            if (state !== undefined) {
              const candidates: Array<{ workflowId: string; plan: Record<string, unknown>; coordination: Record<string, unknown>; adopted: boolean; actorSessionId?: string }> = [];
              const terminalWithSource = [
                ...(state.terminalUnregistered ?? []).map((entry) => ({ entry, adopted: false as const })),
                ...(state.terminalAdoptions ?? []).map((entry) => ({ entry, adopted: true as const })),
              ].filter(({ entry }) => entry.status === "completed");
              for (const { entry, adopted } of terminalWithSource) {
                if (input.workflow !== undefined && entry.id !== input.workflow) continue;
                let snapshot;
                try {
                  snapshot = (await readExecutionCleanupState({ harnessDir: preRoot }, entry.id)).selected;
                } catch {
                  continue;
                }
                const row = snapshot.plans.find((candidate) => candidate.id === input.plan && candidate.status === "Done");
                if (row === undefined) continue;
                // Only an ADOPTED terminal header grants adopter authority; a
                // close actor (even a recovery session) is not an adopter.
                // see packages/engine/src/domains/workflow/execution-store.ts
                const actorSessionId = adopted && typeof (entry as { actor_session_id?: unknown }).actor_session_id === "string"
                  ? (entry as { actor_session_id: string }).actor_session_id
                  : undefined;
                candidates.push({
                  workflowId: entry.id,
                  plan: row as Record<string, unknown>,
                  coordination: (row as { coordination?: Record<string, unknown> }).coordination ?? {},
                  adopted,
                  ...(actorSessionId === undefined ? {} : { actorSessionId }),
                });
              }
              if (candidates.length > 1) {
                return refused(id, "plan.done-ambiguous", `plan ${input.plan} is recorded Done in ${candidates.length} terminal workflows`, "Read the ownership with mstar plan status --plan <plan-id>, then pass the owning --workflow.", { workflows: candidates.map((candidate) => candidate.workflowId) });
              }
              const replay = candidates[0];
              if (replay !== undefined) {
                // Scope/identity: the replay addresses the same coordinator
                // workflow as the completion, and a leaf never reaches it.
                // see packages/engine/src/domains/workflow/execution-store.ts
                if (context.sessionId === undefined || context.sessionId.trim() === "") {
                  return usage(id, "plan done requires an acquired coordinator identity; pass --session-id or launch under the coordinator binding");
                }
                if (context.executionIdentity !== undefined && context.executionIdentity.workflowId !== replay.workflowId) {
                  return usage(id, "the acquired identity addresses a different workflow than the recorded completion");
                }
                const completedBy = (replay.coordination.completion as { completed_by?: unknown } | null | undefined)?.completed_by;
                const authorizedActor = (sessionId: string | undefined): boolean =>
                  typeof sessionId === "string"
                  && (sessionId === completedBy || (replay.adopted && replay.actorSessionId !== undefined && sessionId === replay.actorSessionId));
                if (!authorizedActor(context.sessionId)) {
                  return usage(id, "the caller is not the recorded completer or adopted session of this terminal completion");
                }
                if (input.sessionRef !== undefined) {
                  const authority = await readExecutionState({ harnessDir: preRoot });
                  let ref: ReturnType<typeof decodeExecutionSessionRef>;
                  try {
                    ref = decodeExecutionSessionRef(input.sessionRef);
                  } catch (error) {
                    return usage(id, `--session-ref is not a canonical session reference: ${error instanceof Error ? error.message : String(error)}`);
                  }
                  if (ref.workflowId !== replay.workflowId || ref.storeId !== authority.storeId || ref.epoch !== authority.epoch
                    || ref.sessionId !== context.sessionId || !authorizedActor(ref.sessionId)) {
                    return usage(id, "sessionRef does not address this store/epoch and the recorded completing or adopted session of the terminal completion");
                  }
                }
                if (input.operation !== undefined) {
                  // An exact Done operation is still an AUTHORIZED replay: the
                  // caller identity itself must be the completer or the selected
                  // adopter, with or without an explicit sessionRef.
                  // see packages/engine/src/domains/workflow/execution-store.ts
                  const recordedCompletion = replay.coordination.completion as { operation_id?: unknown } | null | undefined;
                  const recordedDoneOperation = typeof recordedCompletion?.operation_id === "string" ? recordedCompletion.operation_id : undefined;
                  if (recordedDoneOperation !== input.operation) {
                    return usage(id, "operation is not the recorded completion of this terminal workflow; omit it or pass the completed operation id");
                  }
                }
                const recorded = replay.coordination.completion ?? null;
                const findings = (replay.plan.metadata as { completion_findings?: unknown } | undefined)?.completion_findings ?? replay.coordination.progress ?? null;
                const authorizedReplay = input.sessionRef !== undefined || input.operation !== undefined;
                return withNavigation(ok(id, {
                  workflowId: replay.workflowId,
                  planId: input.plan,
                  status: "completed",
                  replayed: authorizedReplay,
                  historicalRead: !authorizedReplay,
                  terminal: true,
                  completion: {
                    implementation: {
                      complete: true,
                      recorded: true,
                      // see packages/engine/src/kernel/coordination-primitives.ts (CompletionRecord)
                      evidence: recorded !== null && typeof recorded === "object" && "evidence_file" in recorded
                        && typeof recorded.evidence_file === "string"
                        ? recorded.evidence_file
                        : recorded !== null && typeof recorded === "object" && "qc" in recorded
                          && typeof recorded.qc === "object" && recorded.qc !== null && "consolidated" in recorded.qc
                          && typeof recorded.qc.consolidated === "object" && recorded.qc.consolidated !== null
                          && "path" in recorded.qc.consolidated && typeof recorded.qc.consolidated.path === "string"
                          ? recorded.qc.consolidated.path : null,
                    },
                    delivery: { complete: true, terminal: true, unknown: false, recorded: recorded !== null, source: "terminal close receipt" },
                  },
                  recorded: { completion: recorded, findings, progress: replay.coordination.progress ?? null },
                }), closeNext(replay.workflowId), scopeOf(context, input.harness));
              }
            }
          }
        }
        // An omitted workflow is uniquely resolved from the active plan row; an
        // absent or ambiguous row lets the completion verb state its own refusal.
        // see packages/engine/src/domains/workflow/execution-store.ts
        let completionWorkflow = input.workflow;
        const resolutionRoot = resolveProcessHarnessDir(context.cwd, input.harness);
        if (completionWorkflow === undefined && resolutionRoot !== null) {
          try {
            const admission = await readExecutionPlanAdmission({ harnessDir: resolutionRoot }, input.plan);
            if (admission.kind === "row") completionWorkflow = admission.workflowId;
          } catch {
            completionWorkflow = undefined;
          }
        }
        const scopeDerivedWarnings: Array<{ code: string; message: string }> = [];
        if (completionWorkflow !== undefined && resolutionRoot !== null) {
          try {
            const authority = await readExecutionAuthority({ harnessDir: resolutionRoot }, { workflowId: completionWorkflow });
            const matched = "workflows" in authority.data
              ? (authority.data.workflows as Workflows).find((entry) => entry.state.id === completionWorkflow)
              : undefined;
            const row = matched === undefined ? undefined : planRowOf(matched, input.plan);
            const metadata = row !== undefined && row.metadata !== null && typeof row.metadata === "object"
              ? row.metadata as Record<string, unknown>
              : {};
            const hasScope = typeof metadata.worktree_path === "string" && metadata.worktree_path.trim() !== ""
              && typeof metadata.working_branch === "string" && metadata.working_branch.trim() !== "";
            const branch = matched?.state.branch as { base?: unknown; work?: unknown; target?: unknown } | undefined;
            const branchWork = typeof branch?.work === "string" && branch.work.trim() !== "" ? branch.work : undefined;
            if (!hasScope && matched?.state.type === "plan" && matched.state.delivery_kind === "development" && branchWork !== undefined) {
              const protectedBranches = [
                typeof branch?.base === "string" ? branch.base : undefined,
                typeof branch?.target === "string" ? branch.target : undefined,
              ];
              const derived = deriveMatchingBranchCheckoutScope({
                cwd: context.cwd,
                harnessRoot: resolutionRoot,
                expectedBranch: branchWork,
                protectedBranches,
              }) ?? deriveMatchingBranchCheckoutScope({
                cwd: dirname(resolutionRoot),
                harnessRoot: resolutionRoot,
                expectedBranch: branchWork,
                protectedBranches,
              });
              if (derived !== undefined) {
                const prepOp = input.operation === undefined ? undefined : `${input.operation}.auto-prepare`;
                const prepared = await executePlan("plan.prepare", {
                  workflow: completionWorkflow,
                  plan: input.plan,
                  worktreePath: derived.worktreePath,
                  workingBranch: derived.workingBranch,
                  ...(input.harness === undefined ? {} : { harness: input.harness }),
                  ...(input.sessionRef === undefined ? {} : { sessionRef: input.sessionRef }),
                  ...(prepOp === undefined ? {} : { operation: prepOp }),
                }, context);
                if (prepared.status === "ok") {
                  scopeDerivedWarnings.push({
                    code: "plan.scope-derived",
                    message: `plan ${input.plan} had no recorded prepare scope; derived ${derived.workingBranch} from ${derived.worktreePath}`,
                  });
                }
              }
            }
          } catch {
            // see packages/engine/src/application/execution-coordination.ts (planScopeOf) - fall through to plan.done.record
          }
        }
        const completed = await executePlan("plan.done.record", {
          workflow: completionWorkflow,
          plan: input.plan,
          ...(input.file === undefined ? { evidence: {} } : { file: input.file }),
          ...(input.deliveryBaseSha === undefined ? {} : { deliveryBaseSha: input.deliveryBaseSha }),
          ...(input.deliveryResultSha === undefined ? {} : { deliveryResultSha: input.deliveryResultSha }),
          ...(input.deliveryLayerRef === undefined ? {} : { deliveryLayerRef: input.deliveryLayerRef }),
          ...(input.harness === undefined ? {} : { harness: input.harness }),
          ...(input.operation === undefined ? {} : { operation: input.operation }),
          ...(input.sessionRef === undefined ? {} : { sessionRef: input.sessionRef }),
        }, context);
        if (completed.status !== "ok") return publicEnvelope(id, completed);
        // The completion receipt names the workflow it wrote; the delivery fact is
        // the workflow's OWN terminal receipt, never a presence check.
        // see packages/engine/src/kernel/contracts.ts
        const receiptData = "data" in completed && typeof completed.data === "object" && completed.data !== null ? completed.data as Record<string, unknown> : undefined;
        const receiptRecovery = receiptData !== undefined && "recovery" in receiptData && typeof receiptData.recovery === "object" && receiptData.recovery !== null
          ? receiptData.recovery as Record<string, unknown>
          : undefined;
        const existingDoneWarnings = Array.isArray(receiptRecovery?.warnings) ? receiptRecovery.warnings : [];
        const mergedDoneWarnings = [...existingDoneWarnings, ...scopeDerivedWarnings];
        const completionEnvelope = (body: Record<string, unknown>, nav: NavigationOutcome): CommandEnvelope => {
          const withWarnings = mergedDoneWarnings.length === 0
            ? body
            : { ...body, recovery: { ...(receiptRecovery ?? {}), warnings: mergedDoneWarnings } };
          return withNavigation(ok(id, withWarnings), nav, scopeOf(context, input.harness));
        };
        const receiptView = receiptData !== undefined && "data" in receiptData && typeof receiptData.data === "object" && receiptData.data !== null
          && "workflow" in receiptData.data && typeof receiptData.data.workflow === "object" && receiptData.data.workflow !== null
          && "id" in receiptData.data.workflow && typeof receiptData.data.workflow.id === "string"
          ? receiptData.data.workflow.id
          : undefined;
        const workflowId = input.workflow ?? receiptView;
        const completion = (delivery: Record<string, unknown>) => ({
          implementation: { complete: true, evidence: input.file ?? null },
          delivery,
        });
        const resolved = resolveProcessHarnessDir(context.cwd, input.harness);
        if (resolved === null) {
          return completionEnvelope({ ...withoutTokens(receiptData) as Record<string, unknown>, completion: completion({ complete: null, terminal: null, unknown: true, reason: "no control harness resolved, so the terminal receipt is unread" }) }, closeNext(workflowId, receiptData !== undefined && "data" in receiptData && typeof receiptData.data === "object" && receiptData.data !== null && "deliveryRoute" in receiptData.data && receiptData.data.deliveryRoute === "integration"));
        }
        try {
          const state = (await readExecutionState({ harnessDir: resolved })).data;
          const active = workflowId === undefined ? undefined : state.workflows.find((entry) => entry.state.id === workflowId)?.state;
          const terminal = workflowId === undefined ? undefined : terminalOf(state, workflowId);
          return completionEnvelope({
            ...withoutTokens(receiptData) as Record<string, unknown>,
            completion: completion({
              complete: terminal?.status === "completed",
              terminal: terminal !== undefined,
              unknown: false,
              kind: active?.delivery_kind ?? null,
              status: terminal?.status ?? active?.status ?? null,
              note: "delivery completion is the workflow's terminal close receipt; plan done never closes and never merges",
            }),
          }, closeNext(workflowId, receiptData !== undefined && "data" in receiptData && typeof receiptData.data === "object" && receiptData.data !== null && "deliveryRoute" in receiptData.data && receiptData.data.deliveryRoute === "integration"));
        } catch {
          // A failed read leaves the delivery fact UNKNOWN: a successful completion
          // is never downgraded to "not delivered" by an unreadable store.
          // see packages/engine/src/domains/workflow/execution-store.ts
          return completionEnvelope({
            ...withoutTokens(receiptData) as Record<string, unknown>,
            completion: completion({ complete: null, terminal: null, unknown: true, reason: "the execution authority could not be read; re-read it with mstar workflow status" }),
          }, closeNext(workflowId, receiptData !== undefined && "data" in receiptData && typeof receiptData.data === "object" && receiptData.data !== null && "deliveryRoute" in receiptData.data && receiptData.data.deliveryRoute === "integration"));
        }
      },
    },
    {
      id: "workflow.status",
      cli: { path: ["workflow", "status"], arguments: [], options: stableOptions(Object.keys(workflowStatusInput.shape)) },
      input: workflowStatusInput,
      output: commandEnvelopeSchema,
      effects: ["read"],
      requirements: (["cli", "mcp"] as const).map((route) => ({ name: "workflow", ownership: "caller" as const, route, required: true })),
      description: "Read one workflow's lifecycle, plan rows, coordinator and retained-note coverage plus the lawful next steps. Read-only and leaf-readable (the one leaf-readable action in the workflow family; workflow note and other workflow writes are coordinator-only); it publishes no CAS token. With --close-check it reports the terminal-aware post-merge close verdict (iteration checks emit PHASE6_*; standalone plan close uses PLAN_DELIVERY_*).",
      async execute(raw, context) {
        const id = "workflow.status";
        const parsed = workflowStatusInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — the close verdict is workflow-scoped, so --plan is a usage refusal.
        if (input.closeCheck === true && input.plan !== undefined) return usage(id, "--close-check reads the whole workflow's close state: omit --plan");
        const resolved = await root(context, input.harness, id);
        if ("status" in resolved) return resolved;
        let state;
        try {
          // The terminal-aware read publishes both ACTIVE membership and the
          // terminal identity rows, so a closed workflow stays readable here.
          // see packages/engine/src/domains/workflow/execution-store.ts
          state = (await readExecutionState({ harnessDir: resolved.root })).data;
        } catch (error) {
          return refused(id, "workflow.status-authority-unreadable", error instanceof Error ? error.message : String(error), "Correct the store or runtime condition with mstar status validate, then retry mstar workflow status --workflow <id>.");
        }
        const workflow = state.workflows.find((entry) => entry.state.id === input.workflow);
        if (workflow === undefined) {
          const terminal = terminalOf(state, input.workflow);
          if (terminal !== undefined) {
            // The retained terminal row still carries the plan rows the close
            // left behind, so a filtered terminal read answers from them.
            // see packages/engine/src/domains/workflow/execution-store.ts
            let retained;
            try {
              retained = (await readExecutionCleanupState({ harnessDir: resolved.root }, input.workflow)).selected;
            } catch (error) {
              const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "workflow.status-authority-unreadable";
              if (code !== "coordination.workflow-not-found") {
                return refused(id, code, error instanceof Error ? error.message : String(error), "Correct the store or runtime condition with mstar status validate, then retry mstar workflow status --workflow <id>.");
              }
            }
            const rows = (retained?.plans ?? [])
              .filter((row) => input.plan === undefined || row.id === input.plan)
              .map((row) => ({ id: row.id, title: row.title, file: row.file, status: row.status, deliveryRoute: null }));
            if (input.plan !== undefined && rows.length === 0) {
              return refused(id, "coordination.plan-not-found", `plan ${input.plan} is not a row of terminal workflow ${input.workflow}`, "Read the workflow's rows with mstar workflow status --workflow <workflow-id>, or select the owning workflow.", { workflow_id: input.workflow, plan_id: input.plan });
            }
            const terminalNext = scopedNext([
              ...(terminal.status === "completed" ? [["mstar", "workflow", "cleanup", "--workflow", input.workflow, "--reason", "<text>"]] : []),
              ...(terminal.status === "failed" || terminal.status === "stopped" ? [["mstar", "workflow", "resume", "--workflow", input.workflow, "--reason", "<text>"]] : []),
              ["mstar", "status", "validate"],
            ], scopeOf(context, input.harness));
            const terminalCheck = input.closeCheck === true ? await closeCheckVerdict(id, resolved.root, input.workflow, scopeOf(context, input.harness)) : undefined;
            if (terminalCheck !== undefined && "status" in terminalCheck) return terminalCheck;
            const terminalDeliveryCheckout = (retained as { delivery_worktree_path?: unknown } | undefined)?.delivery_worktree_path;
            const terminalPlanCheckout = (retained?.plans ?? [])
              .map((row) => (row.metadata !== null && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>).worktree_path : undefined))
              .find((value): value is string => typeof value === "string" && value.trim() !== "");
            const derived = {
              git: readDerivedGit(terminalDeliveryCheckout) ?? readDerivedGit(terminalPlanCheckout),
              evidence: readDerivedEvidence(resolved.root, input.workflow, input.plan),
              sdd_plan_ids: readDerivedSddPlanIds(resolved.root, rows.map((row) => String(row.id))),
            };
            return ok(id, {
              workflow: { id: terminal.id, status: terminal.status },
              terminal: true,
              coordinator: null,
              plans: rows,
              coverage: null,
              derived,
              ...(terminalCheck === undefined ? {} : terminalCheck),
            }, terminalNext);
          }
          return refused(id, "coordination.workflow-not-found", `workflow ${input.workflow} is not registered in this execution authority`, "Read the registered workflows with mstar status validate, then select one of them.", { workflow_id: input.workflow });
        }
        const coverageEnvelope = await executeWorkflowNoteCoverage({ workflow: input.workflow, ...(input.harness === undefined ? {} : { harness: input.harness }) }, context);
        const coverage = coverageEnvelope.status === "ok"
          ? coverageEnvelope.data
          : { available: false, code: coverageEnvelope.code };
        const rows = workflow.plans
          .filter((row) => input.plan === undefined || String(row.plan.id) === input.plan)
          .map((row) => ({ id: row.plan.id, title: row.plan.title, file: row.plan.file, status: row.plan.status, deliveryRoute: row.deliveryRoute ?? null }));
        if (input.plan !== undefined && rows.length === 0) {
          return refused(id, "coordination.plan-not-found", `plan ${input.plan} is not a row of workflow ${input.workflow}`, "Read the workflow's rows with mstar workflow status --workflow <workflow-id>, or select the owning workflow.", { workflow_id: input.workflow, plan_id: input.plan });
        }
        const status = workflow.state.status;
        const closeCheck = input.closeCheck === true ? await closeCheckVerdict(id, resolved.root, input.workflow, scopeOf(context, input.harness)) : undefined;
        if (closeCheck !== undefined && "status" in closeCheck) return closeCheck;
        const next = scopedNext([
          ...(status === "running" ? [["mstar", "plan", "status", "--workflow", input.workflow, "--plan", input.plan ?? "<plan-id>"]] : []),
          ...(status === "paused" ? [["mstar", "workflow", "resume", "--workflow", input.workflow, "--reason", "<text>"]] : []),
          ...(status === "failed" || status === "stopped" ? [["mstar", "workflow", "resume", "--workflow", input.workflow, "--reason", "<text>"]] : []),
          ...(status === "completed" ? [["mstar", "workflow", "cleanup", "--workflow", input.workflow, "--reason", "<text>"]] : []),
          ["mstar", "status", "validate"],
        ], scopeOf(context, input.harness));
        const activeDeliveryCheckout = (workflow.state as { delivery_worktree_path?: unknown }).delivery_worktree_path;
        const activePlanCheckout = workflow.plans
          .map((row) => (row.plan.metadata !== null && typeof row.plan.metadata === "object" ? (row.plan.metadata as Record<string, unknown>).worktree_path : undefined))
          .find((value): value is string => typeof value === "string" && value.trim() !== "");
        const derived = {
          git: readDerivedGit(activeDeliveryCheckout) ?? readDerivedGit(activePlanCheckout),
          evidence: readDerivedEvidence(resolved.root, input.workflow, input.plan),
          sdd_plan_ids: readDerivedSddPlanIds(resolved.root, rows.map((row) => String(row.id))),
        };
        return ok(id, {
          workflow: { id: workflow.state.id, status, type: workflow.state.type, phase: workflow.state.phase ?? null, deliveryKind: workflow.state.delivery_kind ?? null },
          coordinator: workflow.coordinator?.sessionId ?? null,
          plans: rows,
          coverage,
          terminal: false,
          derived,
          ...(closeCheck === undefined ? {} : closeCheck),
        }, next);
      },
    },
    {
      id: "workflow.resume",
      cli: { path: ["workflow", "resume"], arguments: [], options: [...stableOptions(Object.keys(workflowResumeInput.shape)), SESSION_ID_OPTION] },
      input: workflowResumeInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "workflow", ownership: "caller" as const, route, required: false, constraint: "the addressed workflow; --resume-ref names it instead" },
        { name: "resumeRef", ownership: "caller" as const, route, required: false, constraint: "an existing session reference; the workflow it addresses is the target" },
        { name: "reason", ownership: "caller" as const, route, required: false, constraint: "required by a reopen, a paused-lifecycle resume or a recovery" },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned replay base; each composed step derives its own id" },
      ]),
      description: "Resume one workflow through its existing operations: bind a running lifecycle, reopen a failed or stopped one, return a paused one to running, adopt a terminal header or run the audited recovery. A live foreign holder is never taken over.",
      async execute(raw, context) {
        const id = "workflow.resume";
        if (context.leafSeat === true) return leafRefusal(id, "workflow resume binds or reopens the coordinator lifecycle");
        const parsed = workflowResumeInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        const modes = Number(input.recover === true) + Number(input.adopt === true);
        if (modes > 1) return usage(id, "--recover and --adopt select different operations: pass one");
        // A reference names the target; an explicit selector must agree with it.
        // see packages/commands/src/families/plan.ts
        let decoded: ReturnType<typeof decodeExecutionSessionRef> | undefined;
        if (input.resumeRef !== undefined) {
          try {
            decoded = decodeExecutionSessionRef(input.resumeRef);
          } catch (error) {
            return usage(id, `--resume-ref is not a canonical session reference: ${error instanceof Error ? error.message : String(error)}`);
          }
          if (input.workflow !== undefined && input.workflow !== decoded.workflowId) {
            return usage(id, `--workflow addresses ${input.workflow} but --resume-ref addresses ${decoded.workflowId}; no write was attempted`);
          }
        }
        const workflow = input.workflow ?? decoded?.workflowId;
        if (input.recover === true) {
          if (input.resumeRef !== undefined) return usage(id, "--recover addresses --workflow and takes no --resume-ref");
          if (input.workflow === undefined || input.operation === undefined || input.reason === undefined) return usage(id, "--recover keeps the recovery contract: workflow, operation and reason are required");
          const source = Number(input.priorSession !== undefined) + Number(input.unowned === true);
          if (source !== 1) return usage(id, "--recover takes exactly one of --prior-session or --unowned");
          const recovered = await executeSessionRecover({
            workflow: input.workflow,
            reason: input.reason,
            operation: input.operation,
            ...(input.priorSession === undefined ? {} : { priorSession: input.priorSession }),
            ...(input.unowned === undefined ? {} : { unowned: input.unowned }),
            ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
            ...(input.harness === undefined ? {} : { harness: input.harness }),
          }, context);
          if (recovered.status !== "ok") return publicResumeRefusal(id, recovered, input, workflow ?? "<workflow-id>");
          return ok(id, { mode: "recover", workflowId: input.workflow, receipt: withoutTokens("data" in recovered ? recovered.data : undefined) }, recovered.next);
        }
        if (input.adopt === true) {
          if (input.priorSession !== undefined || input.unowned !== undefined) return usage(id, "--adopt takes no recovery field: it addresses a terminal header");
          if (input.reason === undefined) return usage(id, "--adopt requires --reason");
          if (workflow === undefined) return usage(id, "--adopt requires --workflow or --resume-ref");
          const adopted = await executeWorkflow("workflow.resume.adopt", {
            workflow,
            reason: input.reason,
            ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
            ...(input.operation === undefined ? {} : { operation: input.operation }),
            ...(input.harness === undefined ? {} : { harness: input.harness }),
          }, context);
          if (adopted.status !== "ok") {
            const translated = publicResumeRefusal(id, adopted, input, workflow ?? "<workflow-id>");
            return translated.code === "coordination.workflow-not-found" || translated.code === "workflow.resume-not-found"
              ? { ...translated, next: [["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>", ...(typeof input.harness === "string" ? ["--harness", input.harness] : [])]] }
              : translated;
          }
          return ok(id, { mode: "adopt", workflowId: workflow, receipt: withoutTokens("data" in adopted ? adopted.data : undefined) }, adopted.next);
        }
        if (input.priorSession !== undefined || input.unowned !== undefined || input.attestation !== undefined) {
          return usage(id, "--prior-session, --unowned and --attestation belong to --recover; none is lawful on an ordinary resume");
        }
        if (workflow === undefined) return usage(id, "workflow or resumeRef is required");
        const resolved = await root(context, input.harness, id);
        if ("status" in resolved) return resolved;
        let state;
        let terminal;
        try {
          const read = (await readExecutionState({ harnessDir: resolved.root })).data;
          state = read.workflows.find((entry) => entry.state.id === workflow)?.state;
          terminal = terminalOf(read, workflow);
        } catch (error) {
          return refused(id, "workflow.resume-authority-unreadable", error instanceof Error ? error.message : String(error), "Correct the store or runtime condition with mstar status validate, then retry the same resume.");
        }
        const operation = input.operation ?? randomUUID();
        const lifecycle = state?.status ?? terminal?.status;
        if (lifecycle === undefined) {
          return refused(id, "coordination.workflow-not-found", `workflow ${workflow} is not registered in this execution authority`, "Register it with mstar plan run --plan-file <absolute-plan.md>, then retry the resume.", { workflow_id: workflow });
        }
        if (lifecycle === "completed") {
          const closed = refused(id, "workflow.resume-completed", `workflow ${workflow} is completed and is never reopened or rebound`, "Register a replacement workflow with mstar plan run --plan-file <absolute-plan.md>, then resume the new workflow.", { workflow_id: workflow, status: lifecycle });
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The replacement restates the closed header's own route so the new registration keeps the delivery shape.
          const branch = state?.branch as { base?: unknown; work?: unknown; target?: unknown } | undefined;
          const anchor = (flag: string, value: unknown): string[] => (typeof value === "string" && value !== "" ? [flag, value] : []);
          const policy = state?.completion_policy;
          const deliveryKind = state?.delivery_kind;
          const replacement = [...anchor("--delivery-kind", deliveryKind), ...anchor("--branch-base", branch?.base), ...anchor("--branch-work", branch?.work), ...anchor("--branch-target", branch?.target), ...anchor("--completion-policy", policy)];
          return { ...closed, next: [["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>", ...(resolved.root === undefined ? [] : ["--harness", resolved.root]), ...replacement]] };
        }
        const steps: Record<string, unknown> = {};
        let replayedBindReceipt = false;
        if (lifecycle === "running" && input.reason !== undefined) {
          // A retry of a recorded reopen or paused-lifecycle transition is
          // recognized from its committed receipt READ-ONLY; a fresh running
          // bind with --reason binds cleanly and persists its reason on the
          // `<op>.bind` receipt so pinned retries replay idempotently while
          // changed or newly added reasons stay refused.
          // see packages/engine/src/domains/workflow/execution-store.ts
          if (input.operation === undefined) {
            if (decoded !== undefined) {
              const authority = await readExecutionState({ harnessDir: resolved.root });
              if (decoded.workflowId !== workflow || decoded.storeId !== authority.storeId || decoded.epoch !== authority.epoch
                || decoded.sessionId !== context.sessionId) {
                return refused(id, "workflow.resume-ref-mismatch", "resumeRef does not address this workflow, store/epoch and caller session", "Run mstar workflow resume --help, then pass the canonical --resume-ref for this workflow and caller, or omit it to bind without one.", { workflow_id: workflow });
              }
            }
            let latest;
            try {
              latest = await readLatestTransitionReceipt({ harnessDir: resolved.root }, workflow);
            } catch (error) {
              const code = errorCodeOf(error) ?? "workflow.resume-receipt-unreadable";
              return refused(id, code, error instanceof Error ? error.message : String(error), code === "store.corrupt"
                ? "Restore the execution store before replaying the resume; inspect the authority with mstar status validate."
                : "Correct the store or runtime condition with mstar status validate, then retry the same resume.");
            }
            const recordedReason = latest !== null && typeof latest.result === "object" && latest.result !== null && "reason" in latest.result ? latest.result.reason : undefined;
            if (latest !== null && latest.workflowId === workflow && recordedReason === input.reason) {
              return ok(id, {
                workflowId: workflow,
                status: "running",
                steps: { replayedTransition: { kind: latest.kind, replayed: true, receipt: withoutTokens(latest.result) } },
                replayed: true,
              }, scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]], scopeOf(context, input.harness)));
            }
            steps.bindReason = input.reason;
          } else {
            let lifecycleReceipt;
            let reopenReceipt;
            let bindReceipt;
            try {
              lifecycleReceipt = await readOperationReceipt({ harnessDir: resolved.root }, `${input.operation}.running`);
              reopenReceipt = lifecycleReceipt === null ? await readOperationReceipt({ harnessDir: resolved.root }, `${input.operation}.reopen`) : null;
              bindReceipt = lifecycleReceipt === null && reopenReceipt === null ? await readOperationReceipt({ harnessDir: resolved.root }, `${input.operation}.bind`) : null;
            } catch (error) {
              const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "workflow.resume-receipt-unreadable";
              return refused(id, code, error instanceof Error ? error.message : String(error), code === "store.corrupt"
                ? "Restore the execution store before replaying the resume; inspect the authority with mstar status validate."
                : "Correct the store or runtime condition with mstar status validate, then retry the same resume.");
            }
            const recorded = lifecycleReceipt ?? reopenReceipt;
            const recordedReason = recorded !== null && typeof recorded.result === "object" && recorded.result !== null
              && "reason" in recorded.result ? recorded.result.reason : undefined;
            if (recorded !== null) {
              if (recorded.workflowId !== workflow || recordedReason !== input.reason) {
                return usage(id, "--reason does not match the recorded transition's intent; a changed reason needs a new operation", "The lifecycle is already running; read the row with mstar plan status --workflow <workflow-id> --plan <plan-id>, or express the new effect under a fresh --operation.");
              }
              steps.replayedTransition = { kind: lifecycleReceipt !== null ? "lifecycle" : "reopen", replayed: true, receipt: withoutTokens(recorded.result) };
            } else if (bindReceipt !== null) {
              const recordedBindReason = typeof bindReceipt.result === "object" && bindReceipt.result !== null
                && "reason" in bindReceipt.result ? bindReceipt.result.reason : undefined;
              if (bindReceipt.workflowId !== workflow || recordedBindReason !== input.reason) {
                return usage(id, "--reason does not match the recorded transition's intent; a changed reason needs a new operation", "The lifecycle is already running; read the row with mstar plan status --workflow <workflow-id> --plan <plan-id>, or express the new effect under a fresh --operation.");
              }
              steps.bindReason = input.reason;
              replayedBindReceipt = true;
            } else {
              steps.bindReason = input.reason;
            }
          }
        }
        if (lifecycle === "paused") {
          if (input.reason === undefined) return usage(id, "a paused lifecycle needs --reason to return to running");
          const resumed = await executeWorkflow("workflow.lifecycle.transition", { workflow, status: "running", reason: input.reason, operation: `${operation}.running`, ...(input.harness === undefined ? {} : { harness: input.harness }) }, context);
          if (resumed.status !== "ok") return publicResumeRefusal(id, resumed, input, workflow ?? "<workflow-id>");
          steps.lifecycle = withoutTokens(resumed.data);
        }
        if (lifecycle === "failed" || lifecycle === "stopped") {
          if (input.reason === undefined) return usage(id, `a ${lifecycle} lifecycle needs --reason to reopen`);
          const reopened = await executeWorkflow("workflow.resume.reopen", { workflow, reason: input.reason, operation: `${operation}.reopen`, ...(input.harness === undefined ? {} : { harness: input.harness }) }, context);
          if (reopened.status !== "ok") return publicResumeRefusal(id, reopened, input, workflow ?? "<workflow-id>");
          steps.reopen = withoutTokens(reopened.data);
        }
        // The bind uses the caller's own reference when one was supplied, so the
        // original plan.bind --resume-ref validation stays the authority.
        // see packages/commands/src/families/plan.ts
        const bound = decoded === undefined
          ? await executePlan("workflow.resume.bind", {
              workflow,
              operation: `${operation}.bind`,
              ...(typeof steps.bindReason === "string" ? { reason: steps.bindReason } : {}),
              ...(input.harness === undefined ? {} : { harness: input.harness }),
            }, context)
          : await executePlan("workflow.resume.bind", { resumeRef: input.resumeRef!, operation: `${operation}.bind`, ...(input.harness === undefined ? {} : { harness: input.harness }) }, context);
        if (bound.status !== "ok") return publicResumeRefusal(id, bound, input, workflow ?? "<workflow-id>");
        steps.bind = withoutTokens(bound.data);
        const replayed = decoded !== undefined
          || replayedBindReceipt
          || ("data" in bound && typeof bound.data === "object" && bound.data !== null && "replayed" in bound.data && bound.data.replayed === true);
        return ok(id, { workflowId: workflow, status: "running", steps, replayed }, scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]], scopeOf(context, input.harness)));
      },
    },
    {
      id: "workflow.close",
      cli: {
        path: ["workflow", "close"],
        arguments: [],
        options: [
          ...stableOptions(Object.keys(workflowCloseInput.shape)),
          SESSION_ID_OPTION,
        ],
      },
      input: workflowCloseInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "workflow", ownership: "caller" as const, route, required: false, constraint: "the addressed workflow; its acquired identity may name it instead" },
        { name: "reason", ownership: "caller" as const, route, required: false, constraint: "required with --outcome failed or stopped, which record the explicit failure and abandonment terminal" },
        { name: "compoundOutcome", ownership: "caller" as const, route, required: false, constraint: `optional inline compound disposition (${WORKFLOW_COMPOUND_OUTCOMES.join(" | ")}) recorded without a temp JSON file; when omitted, close still succeeds with a delivery.compound-advisory warning` },
        { name: "compoundReason", ownership: "caller" as const, route, required: false, constraint: "optional reason accompanying --compound-outcome (required when --compound-outcome skipped)" },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned close replay id" },
      ]),
      description: "Close one workflow to its terminal state: a completed close records completion (accepting optional inline --compound-outcome/--compound-reason and surfacing omitted delivery.compound or deleted merged worktrees as advisory recovery.warnings[]), while --outcome failed or stopped records explicit failure or abandonment. It never authorizes a merge and never disguises failure as completed.",
      async execute(raw, context) {
        const id = "workflow.close";
        if (context.leafSeat === true) return leafRefusal(id, "workflow close records the terminal lifecycle");
        const parsed = workflowCloseInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        const workflow = input.workflow ?? context.executionIdentity?.workflowId;
        if (workflow === undefined) return usage(id, "workflow selector or acquired workflow identity is required");
        if (input.compoundReason !== undefined && input.compoundOutcome === undefined) {
          return usage(id, "--compound-reason requires --compound-outcome <created|updated|skipped>");
        }
        if (input.compoundOutcome === "skipped" && (input.compoundReason === undefined || input.compoundReason.trim() === "")) {
          return usage(id, "--compound-outcome skipped requires a non-empty --compound-reason <text>");
        }
        if (input.outcome !== undefined) {
          if (input.compoundOutcome !== undefined || input.compoundReason !== undefined) {
            return usage(id, "--compound-outcome and --compound-reason apply only to a completed close, not --outcome failed|stopped");
          }
          if (input.reason === undefined) return usage(id, `--outcome ${input.outcome} requires --reason`);
          const closed = await executeWorkflow("workflow.lifecycle.transition", {
            workflow,
            status: input.outcome,
            reason: input.reason,
            ...(input.operation === undefined ? {} : { operation: input.operation }),
            ...(input.harness === undefined ? {} : { harness: input.harness }),
            ...(input.sessionRef === undefined ? {} : { sessionRef: input.sessionRef }),
          }, context);
          if (closed.status !== "ok") return publicCloseRefusal(id, closed, workflow, input, context);
          return ok(id, { workflowId: workflow, status: input.outcome, outcome: input.outcome, receipt: withoutTokens(closed.data) }, scopedNext([["mstar", "status", "validate"]], scopeOf(context, input.harness)));
        }
        if (input.compoundOutcome !== undefined) {
          const resolved = await root(context, input.harness, id);
          if ("status" in resolved) return resolved;
          let matched: Workflows[number] | undefined;
          try {
            const authority = await readExecutionAuthority({ harnessDir: resolved.root }, { workflowId: workflow });
            matched = "workflows" in authority.data
              ? (authority.data.workflows as Workflows).find((entry) => entry.state.id === workflow)
              : undefined;
          } catch (error) {
            const facts = engineErrorFacts(error);
            const code = facts.code ?? "workflow.close-refused";
            const recovery = code === "coordination.workflow-not-found"
              ? "Check the workflow id with mstar status validate, or omit --compound-outcome/--compound-reason when retrying a closed workflow."
              : "Correct the reported execution-authority read failure, then rerun mstar workflow close.";
            return publicCloseRefusal(
              id,
              refused(id, code, error instanceof Error ? error.message : String(error), recovery, facts.details),
              workflow,
              input,
              context,
            );
          }
          if (matched === undefined) {
            return publicCloseRefusal(
              id,
              refused(
                id,
                "coordination.workflow-not-found",
                `No ACTIVE workflow '${workflow}' was found to record --compound-outcome.`,
                "Check the workflow id with mstar status validate, or omit --compound-outcome/--compound-reason when retrying a closed workflow.",
                { workflow_id: workflow },
              ),
              workflow,
              input,
              context,
            );
          }
          if (matched.state.type !== "plan" || matched.state.delivery_kind !== "development") {
            return publicCloseRefusal(
              id,
              refused(
                id,
                "coordination.invalid-input",
                `--compound-outcome and --compound-reason apply only to a standalone development plan workflow; workflow '${workflow}' is type '${matched.state.type}' with delivery_kind '${matched.state.delivery_kind ?? "none"}'.`,
                `Omit --compound-outcome and --compound-reason, then rerun mstar workflow close --workflow ${workflow}.`,
                { workflow_id: workflow, type: matched.state.type, delivery_kind: matched.state.delivery_kind ?? null },
              ),
              workflow,
              input,
              context,
            );
          }
          if (matched.state.status !== "running") {
            return publicCloseRefusal(
              id,
              refused(
                id,
                "coordination.invalid-transition",
                `--compound-outcome and --compound-reason apply only to a running workflow; workflow '${workflow}' is '${matched.state.status}'.`,
                `Omit --compound-outcome and --compound-reason, or reopen first with mstar workflow resume --workflow ${workflow}.`,
                { workflow_id: workflow, status: matched.state.status },
              ),
              workflow,
              input,
              context,
            );
          }
          const notDone = matched.plans.filter((row) => row.plan.status !== "Done");
          if (matched.plans.length === 0 || notDone.length > 0) {
            const detail = matched.plans.length === 0
              ? "it holds no plan rows"
              : `non-Done row(s): ${notDone.map((row) => `${String(row.plan.id ?? "<unknown>")}=${String(row.plan.status ?? "<unknown>")}`).join(", ")}`;
            return publicCloseRefusal(
              id,
              refused(
                id,
                "coordination.invalid-transition",
                `--compound-outcome and --compound-reason require all plan rows in workflow '${workflow}' to be Done; ${detail}.`,
                `Finish the open plan rows first (or omit --compound-outcome and --compound-reason), then rerun mstar workflow close --workflow ${workflow}.`,
                {
                  workflow_id: workflow,
                  ...(notDone.length === 0 ? {} : { not_done: notDone.map((row) => ({ id: String(row.plan.id ?? ""), status: String(row.plan.status ?? "") })) }),
                },
              ),
              workflow,
              input,
              context,
            );
          }
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refused(
              id,
              "coordination.identity-missing",
              "This close needs an acquired coordinator identity: launch `mstar session run --workflow <id> -- <argv>` for a minted identity, or pass an explicit acquired `--session-id`; a launch does not bind, so first establish the binding with `mstar workflow resume --workflow <id>`.",
              "Acquire a coordinator identity for this workflow, then rerun mstar workflow close.",
            );
          }
          const compound = {
            outcome: input.compoundOutcome,
            ...(input.compoundReason === undefined ? {} : { reason: input.compoundReason }),
          };
          const existingCompound = matched.state.delivery?.compound;
          const compoundMatches = existingCompound !== undefined
            && existingCompound.outcome === compound.outcome
            && existingCompound.reason === compound.reason;
          if (!compoundMatches) {
            const acquired = context.executionIdentity;
            const executionContext = executionContextFor(
              { harnessDir: resolved.root },
              withLeafSeat(
                (acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId: workflow, role: "coordinator" }) satisfies ExecutionIdentity,
                context,
              ),
            );
            // see packages/engine/src/application/execution-workflow.ts - payload-scoped id avoids execution.operation-conflict on a revised retry.
            const compoundDigest = createHash("sha256")
              .update(JSON.stringify({ outcome: compound.outcome, reason: compound.reason ?? null }), "utf8")
              .digest("hex")
              .slice(0, 16);
            try {
              const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
              await mutateExecutionWorkflow(executionContext, {
                workflowId: workflow,
                ...(ref === undefined ? {} : { session: ref }),
                operationId: input.operation === undefined ? `${randomUUID()}.compound.${compoundDigest}` : `${input.operation}.compound.${compoundDigest}`,
                operation: { kind: "delivery", delivery: { compound } },
              });
            } catch (error) {
              const facts = engineErrorFacts(error);
              const code = facts.code ?? "workflow.close-refused";
              return publicCloseRefusal(
                id,
                refused(id, code, error instanceof Error ? error.message : String(error), "Correct the reported compound disposition or workflow state, then rerun mstar workflow close.", facts.details),
                workflow,
                input,
                context,
              );
            }
          }
        }
        const closed = await executeStatusWorkflowClose({
          workflow,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
          ...(input.operation === undefined ? {} : { operation: input.operation }),
          ...(input.harness === undefined ? {} : { harness: input.harness }),
          ...(input.sessionRef === undefined ? {} : { sessionRef: input.sessionRef }),
        }, context);
        if (closed.status !== "ok") return publicCloseRefusal(id, closed, workflow, input, context);
        const data = closed.data !== null && typeof closed.data === "object" ? closed.data as Record<string, unknown> : {};
        const closedData = withoutTokens(data) as Record<string, unknown>;
        const closedRecovery = closedData.recovery !== null && typeof closedData.recovery === "object"
          ? closedData.recovery as Record<string, unknown>
          : undefined;
        const closeWarnings = Array.isArray(closedRecovery?.warnings) ? closedRecovery.warnings : [];
        const receiptData = closedRecovery !== undefined && closeWarnings.length > 0
          ? {
              ...closedData,
              recovery: Object.fromEntries(Object.entries(closedRecovery).filter(([key]) => key !== "warnings")),
            }
          : closedData;
        return ok(id, {
          workflowId: workflow,
          status: data.status ?? "completed",
          outcome: "completed",
          alreadyClosed: data.alreadyClosed === true,
          receipt: receiptData,
          ...(closeWarnings.length === 0 ? {} : { recovery: { warnings: closeWarnings } }),
        }, scopedNext([["mstar", "status", "validate"]], scopeOf(context, input.harness)));
      },
    },
    {
      id: "workflow.cleanup",
      cli: { path: ["workflow", "cleanup"], arguments: [], options: [...stableOptions(Object.keys(workflowCleanupInput.shape)), SESSION_ID_OPTION] },
      input: workflowCleanupInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "workflow", ownership: "caller" as const, route, required: false, constraint: "the terminal workflow whose execution rows are deleted" },
        { name: "reason", ownership: "caller" as const, route, required: true, constraint: "the operator-facing justification of the irreversible row deletion" },
      ]),
      description: "Delete one terminal workflow's EXECUTION rows after the existing promotion checks: its execution rows, its workflow-keyed host-state ledger and disposable read projections, and its `prepared` collaboration intents, while `confirmed`/`declined` intents stay as cross-authority replay history. It deletes no Git, planboard or document state.",
      async execute(raw, context) {
        const id = "workflow.cleanup";
        if (context.leafSeat === true) return leafRefusal(id, "workflow cleanup discards a terminal workflow");
        const parsed = workflowCleanupInput.safeParse(raw);
        if (!parsed.success) return usage(id, parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
        const input = parsed.data;
        const workflow = input.workflow ?? context.executionIdentity?.workflowId;
        if (workflow === undefined) return usage(id, "workflow selector or acquired workflow identity is required");
        const discarded = await executeWorkflow("workflow.cleanup.discard", {
          workflow,
          reason: input.reason,
          ...(input.operation === undefined ? {} : { operation: input.operation }),
          ...(input.harness === undefined ? {} : { harness: input.harness }),
        }, context);
        if (discarded.status !== "ok") {
          const translated = publicEnvelope(id, discarded);
// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The public entry owns the published code family; the internal discard keeps its own.
          if (translated.status !== "ok" && translated.code.startsWith("workflow.discard-")) {
            const renamed = { ...translated, code: translated.code.replace("workflow.discard-", "workflow.cleanup-") };
            const next = await workflowRefusalNext(renamed.code, renamed.details, workflow, input, context);
            return next === undefined ? renamed : { ...renamed, next };
          }
          const next = await workflowRefusalNext(translated.code, translated.details, workflow, input, context);
          return next === undefined ? translated : { ...translated, next };
        }
        const scope = scopeOf(context, input.harness);
        return withNavigation(
          ok(id, { workflowId: workflow, deleted: true, receipt: withoutTokens(discarded.data) }),
          { next: [["mstar", "status", "validate"]] },
          scope,
        );
      },
    },
  ];
}

import { dirname, resolve } from "node:path";
import {
  composeDispatchGate,
  evaluateHostWriteGate,
  eventTargetPaths,
  assignmentFrontmatterEntries,
  normalizeAssignmentRole,
  parseAssignmentFieldsFromFrontmatter,
  readAssignmentSource,
  resolveRepoEnforcement,
  PRE_ACTIVATION_CODES,
  STORE_DIRECT_WRITE_CODE,
  violationLine,
  type HostWriteGateEdit,
  type HostWriteGateLog,
} from "@mstar-harness/engine/workflow";
import {
  ROOT_CALLER_ALIASES,
  isReadOnlyAssignmentRole,
  parseDispatchIdentity,
  resolveDispatchCaller,
  resolveHarnessDir,
} from "@mstar-harness/engine/kernel";
import { resolveExecutionReadRoute } from "@mstar-harness/engine/application";
import type { ValidationResult } from "@mstar-harness/engine/kernel";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const STATUS_SKILL_POINTER = "skill: mstar-artifacts/references/status-and-residuals.md";
const DISPATCH_SKILL_POINTER = "skill: mstar-dispatch-gates";

type DispatchEntry = { name: string; agent: string; task: string };

function taskDispatchEntries(input: unknown): DispatchEntry[] {
  if (typeof input !== "object" || input === null) return [];
  const record = input as Record<string, unknown>;
  const toEntry = (raw: unknown): DispatchEntry | null => {
    if (typeof raw !== "object" || raw === null) return null;
    const entry = raw as Record<string, unknown>;
    return {
      name: typeof entry.name === "string" ? entry.name : "",
      agent: typeof entry.agent === "string" ? entry.agent : "",
      task: typeof entry.task === "string" ? entry.task : "",
    };
  };
  if (Array.isArray(record.tasks)) {
    const entries: DispatchEntry[] = [];
    for (const raw of record.tasks) {
      const entry = toEntry(raw);
      if (entry !== null) entries.push(entry);
    }
    return entries;
  }
// Flat form: the input itself is the entry (`input.task` single string); see docs/adr/implemented/architecture/2026-12-06-capability-first-host-adapter.md.
  const flat = toEntry(record);
  return flat !== null && flat.task !== "" ? [flat] : [];
}

/** Stable code + message of a thrown refusal (engine `StoreError` /
 * `StoreReadError` carry `code`; anything else is reported as itself).
 * see docs/specs/architecture/store-authority.md */
function refusalOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "";
  return { code: code === "" ? "store.authority-unreadable" : code, message };
}

function authorityRefusal(code: string, message: string): { block: true; reason: string } {
  const violation: ValidationResult = { ok: false, severity: "high", code, message };
  return { block: true, reason: `${violationLine(violation)} (${STATUS_SKILL_POINTER})` };
}

function storeDirectWriteRefusal(rawPath: string): { block: true; reason: string } {
  return authorityRefusal(
    STORE_DIRECT_WRITE_CODE,
    `${resolve(rawPath)} is the collaboration/execution authority database and is owned by the runtime — a ` +
      "direct hand write is refused (the schema and its WAL are managed in-process). Schema changes go through " +
      "`mstar store init|upgrade`, findings through `mstar issue add|close`",
  );
}

/** The ACTIVE execution authority's effect on a coordination-document write.
 * An absent or non-active store is not an execution file route: these files
 * are not read as execution authority. The distinct inactive state only means
 * that this gate has no ACTIVE-authority veto to apply.
 * see docs/specs/architecture/store-authority.md */
type ExecutionWriteRoute =
  | { kind: "active" }
  | { kind: "unavailable"; code: string; message: string };

async function readExecutionWriteRoute(harnessDir: string): Promise<ExecutionWriteRoute> {
  try {
    await resolveExecutionReadRoute({ harnessDir });
    return { kind: "active" };
  } catch (error) {
    return { kind: "unavailable", ...refusalOf(error) };
  }
}

/** Extract the omp edit replacement payload (snake_case schema plus camelCase aliases).
 * see docs/specs/architecture/store-authority.md */
function editPayloadOf(input: Record<string, unknown>): HostWriteGateEdit | undefined {
  const oldString = input.old_string ?? input.oldString;
  const newString = input.new_string ?? input.newString;
  const replaceAll = input.replace_all ?? input.replaceAll;
  if (oldString === undefined && newString === undefined && replaceAll === undefined) return undefined;
  return { oldString, newString, replaceAll };
}

/**
 * Refuse writes to ACTIVE-owned authority paths unconditionally, resolve
 * execution-document targets through the ACTIVE DB route, then apply the
 * shared content validator only to eligible coordination documents.
 * see docs/knowledge/architecture-patterns/host-gate-post-state-validation.md
 */
async function gateStatusWrite(
  eventInput: unknown,
  toolName: string,
  log: (entry: HostWriteGateLog) => void,
): Promise<{ block: true; reason: string } | undefined> {
  const input = eventInput as Record<string, unknown>;
  const edit = toolName === "edit" ? editPayloadOf(input) : undefined;
  // see docs/specs/architecture/store-authority.md — a deterministic replacement carries a post-state document, so the shared gate validates the synthesized state on a pre-activation harness instead of failing closed on the missing store.
  const synthesizesPostState =
    edit !== undefined &&
    typeof edit.oldString === "string" &&
    edit.oldString !== "" &&
    typeof edit.newString === "string";
  for (const rawPath of eventTargetPaths(input)) {
    const decision = await evaluateHostWriteGate(
      {
        tool: toolName,
        targets: [{ path: resolve(rawPath), content: input.content }],
        ...(edit === undefined ? {} : { edit }),
      },
      {
        resolveExecutionWriteRoute: async (harnessDir) => {
          const route = await readExecutionWriteRoute(harnessDir);
          if (synthesizesPostState && route.kind === "unavailable" && PRE_ACTIVATION_CODES.includes(route.code)) {
            throw Object.assign(new Error(route.message), { code: route.code });
          }
          return route;
        },
      },
    );
    for (const entry of decision.logs) log(entry);
    if (!decision.blocked) continue;
    if (decision.code === STORE_DIRECT_WRITE_CODE) return storeDirectWriteRefusal(rawPath);
    return authorityRefusal(decision.code, decision.violations[0]?.message ?? decision.message);
  }
  return undefined;
}

const ROOT_ONLY_SUBAGENT_IDENTITIES: ReadonlySet<string> = new Set(["pm", "orche", "pm+orche"]);

function callerOf(ctx: ExtensionContext | undefined): { caller: string; callerRequired: true; envIdentity: string | undefined } {
  const envIdentity = process.env.MSTAR_SESSION_IDENTITY;
  if (ctx?.agent?.kind === "sub") {
    const rawName = typeof ctx.agent.name === "string" ? ctx.agent.name : "";
    const normalized = parseDispatchIdentity(rawName) ?? normalizeAssignmentRole(rawName);
    // see skills/mstar-dispatch-gates/SKILL.md — subagents never inherit env identity, and blank, clone (`"sub"`), root-alias, or root-only delegating names fail closed with `empty-binding`.
    const blockedSubagentCaller =
      normalized === "" ||
      normalized === "sub" ||
      Object.hasOwn(ROOT_CALLER_ALIASES, normalized) ||
      ROOT_ONLY_SUBAGENT_IDENTITIES.has(normalized);
    return { caller: blockedSubagentCaller ? "" : normalized, callerRequired: true, envIdentity: undefined };
  }
  if (ctx?.agent?.kind === "main") {
    const rawMain = typeof ctx.agent.name === "string" && ctx.agent.name.trim() !== "" ? ctx.agent.name.trim() : "main";
    const resolved = resolveDispatchCaller(rawMain, envIdentity);
    const caller = resolved.known ? resolved.identity : rawMain;
    return { caller, callerRequired: true, envIdentity };
  }
  // see skills/mstar-dispatch-gates/SKILL.md — absent or unrecognized agent context fails closed with `empty-binding` instead of synthesizing `"main"`.
  return { caller: "", callerRequired: true, envIdentity: undefined };
}

/**
 * Validate one dispatch entry via the engine's single shared composition
 * `dispatch.composeDispatchGate` (the same composition every host gate uses,
 * incl. the `$MSTAR_WORKING_BRANCH` env fallback):
 * target-role parity (`entry.agent` vs normalized `execute_as`, terminal
 * `dispatch.target-role-mismatch`), field validation with `writable: false`
 * for read-only roles, anti-recursion when `ctx.agent.kind === "sub"`
 * (`caller` + `callerRequired: true`), and the default-branch gate for
 * writable roles. Returns the entry's violations and its OWN header
 * enforcement flag (an example `**Enforcement**: hard` line in the task body
 * never hardens).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function validateDispatchEntry(
  entry: DispatchEntry,
  harnessDir: string | null,
  ctx?: ExtensionContext,
): { violations: ValidationResult[]; hard: boolean } {
// resolve the Assignment source ONCE through the engine
// resolver (inline front-matter passthrough or the `Assignment file:
// <abs>` pointer, containment-checked against the control harness root;
// a null root refuses the pointer — containment is never skipped). A
// refusal is itself the verdict: validating the pointer text would
// report field violations on the wrong body. A source-resolution
// refusal is `terminal` by contract (unreadable / out-of-home / unrooted
// / ambiguous pointer): there is no verified assignment to dispatch on,
// so it is hard independently of document or repo enforcement — the
// call fails closed on every compass setting.
// see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const source = readAssignmentSource(entry.task, { harnessDir });
  if (!source.ok) {
    return {
      violations: [{
        ok: false,
        severity: source.severity as ValidationResult["severity"],
        code: source.code,
        message: source.message,
        fix: source.fix,
        terminal: source.terminal === true,
      }],
      hard: source.terminal === true,
    };
  }
  const text = source.text;
  // File provenance: a resolved `Assignment file:` pointer
  // commits to the Assignment contract, so its bytes validate as one even
  // without a recognized core key. Inline prompts keep the silent path.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const carrier = source.path;
  // One parse per decision: the role read and the composition share this
  // parse (the composition also owns the D16 refusal).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const entries = assignmentFrontmatterEntries(text);
  const fields = parseAssignmentFieldsFromFrontmatter(entries);
  const declaredRole = normalizeAssignmentRole(fields.executeAs ?? "");
  const targetRole = normalizeAssignmentRole(entry.agent);
  // see skills/mstar-host/references/hosts/omp.md - omitting tasks[].agent silently drops role binding to generic task, so missing agent refuses as dispatch.target-role-mismatch.
  if (declaredRole !== "" && targetRole !== declaredRole) {
    return {
      violations: [{
        ok: false,
        severity: "critical",
        code: "dispatch.target-role-mismatch",
        message: targetRole === ""
          ? `task entry omits agent; Assignment execute_as is "${fields.executeAs}"`
          : `task agent "${entry.agent}" does not match Assignment execute_as "${fields.executeAs}"`,
        fix: targetRole === ""
          ? `set agent to "${declaredRole}"; no subagent was spawned`
          : `align execute_as with agent "${entry.agent}", or fix agent to "${declaredRole}"; no subagent was spawned`,
        terminal: true,
      }],
      hard: true,
    };
  }
// Read-only roles (`verifier`) skip the branch-form/default-branch gates; see skills/mstar-dispatch-gates/SKILL.md.
  const writable = isReadOnlyAssignmentRole(fields.executeAs ?? "") ? false : undefined;
  const { caller, callerRequired, envIdentity } = callerOf(ctx);
  const cwd = typeof ctx?.cwd === "string" && ctx.cwd !== "" ? ctx.cwd : undefined;
  const composed = composeDispatchGate(text, {
    caller,
    target: entry.agent,
    callerRequired,
    envIdentity,
    writable,
    cwd,
    entries,
    fileCarrier: carrier !== undefined,
    // Source-relative `worktree_path` resolves from the pointed file's own
    // directory (CLI parity); Git discovery stays on the session checkout
    // (`cwd`), so an out-of-repo assignment home never changes the inspected
    // repository.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    assignmentDir: carrier === undefined ? undefined : dirname(carrier),
  });
  return {
    violations: composed.violations,
    // The composition's own enforcement flag, plus TERMINAL violations (a
    // source refusal or the retired-format one): a terminal verdict blocks
    // on every compass setting — soft mode never downgrades it.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    hard: composed.enforcement.hard || composed.violations.some((violation) => violation.terminal === true),
  };
}

/**
 * Block a `task` tool_call when any Assignment-shaped entry has violations
 * AND hard enforcement governs it: the entry's OWN header
 * `Enforcement: hard`, or the repo-level setting (`.mstarc` → compass via
 * `resolveRepoEnforcement`, resolved once per event from the session cwd —
 * Gate 1 and dsh `resolveDispatchHard` parity; the pre-#156 header-only
 * read let a hard compass leave Gate 2 unhardened). Soft-governed
 * violations never block but ARE warn-logged through `logSoft`
 * (warn-channel parity — silent drops hide gate/model drift).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
async function gateTaskDispatch(
  eventInput: unknown,
  ctx: ExtensionContext | undefined,
  logSoft: (line: string) => void,
): Promise<{ block: true; reason: string } | undefined> {
  const cwd = typeof ctx?.cwd === "string" && ctx.cwd !== "" ? ctx.cwd : undefined;
  const harnessDir = resolveHarnessDir(cwd);
  const repoHard = harnessDir !== null && resolveRepoEnforcement(harnessDir).hard;
  // Allocated on the first blocked entry: the clean path allocates nothing.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  let blocked: string[] | undefined;
  for (const entry of taskDispatchEntries(eventInput)) {
    const { violations, hard } = validateDispatchEntry(entry, harnessDir, ctx);
    if (violations.length === 0) continue;
    const label = entry.name !== "" ? `"${entry.name}"` : entry.agent !== "" ? `agent "${entry.agent}"` : "(unnamed)";
    if (!hard && !repoHard) {
      for (const violation of violations) {
        logSoft(`task dispatch entry ${label}: ${violationLine(violation)} (${DISPATCH_SKILL_POINTER})`);
      }
      continue;
    }
    blocked ??= [];
    for (const violation of violations) {
      blocked.push(`task dispatch entry ${label}: ${violationLine(violation)} (${DISPATCH_SKILL_POINTER})`);
    }
  }
  if (blocked === undefined) return undefined;
  return { block: true, reason: blocked.join("\n") };
}

export default function mstarGates(pi: ExtensionAPI): void {
  const logSafely = (level: "warn" | "error", line: string): void => {
    try {
      const logger = pi.logger as
        | {
            warn?: (message: string, context?: Record<string, unknown>) => void;
            error?: (message: string, context?: Record<string, unknown>) => void;
          }
        | undefined;
      (level === "error" ? logger?.error : logger?.warn)?.call(logger, line);
    } catch {
      // see docs/specs/architecture/store-authority.md — the log channel must never throw into the fail-closed host path
    }
  };
  const runGate = async (
    name: string,
    gate: () => Promise<{ block: true; reason: string } | undefined>,
  ): Promise<{ block: true; reason: string } | undefined> => {
    try {
      return await gate();
    } catch (error) {
      let summary: string;
      try {
        summary = error instanceof Error ? error.message : String(error);
      } catch {
        summary = "unprintable error";
      }
      try {
        return { block: true, reason: `Unexpected error in ${name} gate: ${summary}` };
      } catch (envelopeError) {
        throw envelopeError;
      }
    }
  };
  pi.on("tool_call", async (event, ctx) => {
    const toolName = event?.toolName ?? "";
    if (toolName === "write" || toolName === "edit") {
      return runGate("status-write", () =>
        gateStatusWrite(event?.input, toolName, (entry) => logSafely(entry.level, entry.message)),
      );
    }
    if (toolName === "task") {
      return runGate("task-dispatch", () =>
        gateTaskDispatch(event?.input, ctx, (line) => logSafely("warn", line)),
      );
    }
    return undefined;
  });
}

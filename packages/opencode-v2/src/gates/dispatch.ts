import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";
import type { ToolHooks } from "@opencode/plugin/effect/tool";
import { dirname } from "node:path";

import { parseDispatchIdentity, resolveDispatchCaller, resolveHarnessDir } from "@mstar-harness/engine/kernel";
import {
 assignmentFrontmatterEntries,
 composeDispatchGate,
 isReadOnlyAssignmentRole,
 normalizeAssignmentRole,
 parseAssignmentFieldsFromFrontmatter,
 readAssignmentSource,
 resolveRepoEnforcement,
} from "@mstar-harness/engine/workflow";

import { defaultStatusLogger, type StatusLogger } from "../log";

/**
 * SDK pin receipt: `@opencode/plugin@2.5.1/dist/effect/tool.d.ts:1` imports
 * `Tool` from `@opencode/schema/tool`; the pinned schema's
 * `dist/tool.d.ts:76` declares `Tool.Error`. `execute.before` receives
 * `event.agent` as the caller and leaves tool arguments in `input: unknown`.
 */
export type DispatchBeforeEvent = ToolHooks["execute.before"];
/** The engine exports this gate calls; the bundled build inlines them. */
export const DEFAULT_DISPATCH_GATE_API = {
 assignmentFrontmatterEntries,
 composeDispatchGate,
 isReadOnlyAssignmentRole,
 normalizeAssignmentRole,
 parseAssignmentFieldsFromFrontmatter,
 parseDispatchIdentity,
 readAssignmentSource,
 resolveDispatchCaller,
 resolveHarnessDir,
 resolveRepoEnforcement,
};
type DispatchGateApi = typeof DEFAULT_DISPATCH_GATE_API;
export type DispatchGateServices = {
 /** Test substitution: the real engine is the default. */
 engine?: DispatchGateApi;
 logger?: StatusLogger;
};

type InputRecord = Record<string, unknown>;
type GateViolation = { severity: string; code: string; message: string; fix?: string; terminal?: boolean };

function record(value: unknown): InputRecord | null {
 return typeof value === "object" && value !== null && !Array.isArray(value) ? value as InputRecord : null;
}

function toolError(code: string, details: string): Tool.Error {
 return new Tool.Error({ message: `[${code}] ${details}` });
}

function refusalForViolations(violations: readonly GateViolation[]): Tool.Error {
 const details = violations.map((violation) => {
 const recovery = violation.fix ? ` Recovery: ${violation.fix}` : "";
 return `[${violation.code}] ${violation.message}.${recovery}`;
 }).join("\n");
 return toolError(
 violations[0]?.code ?? "dispatch.assignment-invalid",
 `${details}\nCorrect the Assignment fields or branch form and retry; the subagent was not spawned.`,
 );
}

function malformedPrompt(): Tool.Error {
 return toolError(
 "dispatch.input-prompt-invalid",
 "input.prompt must be a string containing the Assignment text. Align the OpenCode 2.5.1 subagent schema and retry; no subagent was spawned.",
 );
}
/**
 * Resolve `event.agent` through the engine dispatch-caller rules (`ROOT_CALLER_ALIASES`
 * and `parseDispatchIdentity` over `MSTAR_SESSION_IDENTITY`). When `event.agent` is
 * empty, only the zero-delegation `drt` identity is read from env so an unreported
 * caller never inherits delegating authority (`pm+orche`/`orche`/`pm`/`mgr`) and
 * otherwise fails closed with `empty-binding`.
 * see packages/engine/src/kernel/contracts.ts
 */
function dispatchCallerOf(eventAgent: unknown, api: DispatchGateApi, envIdentity: string | undefined): string {
 const raw = typeof eventAgent === "string" ? eventAgent.trim() : "";
 if (raw === "") return api.parseDispatchIdentity(envIdentity) === "drt" ? "drt" : "";
 const resolved = api.resolveDispatchCaller(raw, envIdentity);
 return resolved.known ? resolved.identity : raw;
}

function dispatchEffect(event: DispatchBeforeEvent, api: DispatchGateApi, logger: StatusLogger): Effect.Effect<void, Tool.Error> {
 const input = record(event.input);
 if (input === null || typeof input.prompt !== "string") return Effect.fail(malformedPrompt());
 if (typeof input.agent !== "string" || input.agent.trim() === "") {
 return Effect.fail(toolError(
 "dispatch.target-role-missing",
 "input.agent must name the requested target role. Supply the intended target role and retry; no subagent was spawned.",
 ));
 }

 try {
 const prompt = input.prompt;
 // compass D14 — resolve the Assignment source ONCE through the engine
 // resolver (inline front-matter passthrough or the `Assignment file:
 // <abs>` pointer, containment-checked against the control harness root;
 // a null root refuses the pointer — containment is never skipped). A
 // refusal is itself the verdict: validating the pointer text would
 // report field violations on the wrong body. A source-resolution
 // refusal is CRITICAL by contract (unreadable / out-of-home / unrooted /
 // ambiguous pointer): there is no verified assignment to dispatch on,
 // so it is hard independently of document or repo enforcement — the
 // tool body is never reached.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 const harnessDir = api.resolveHarnessDir();
 const source = api.readAssignmentSource(prompt, { harnessDir });
 let violations: readonly GateViolation[];
 let enforcementHard = false;
 let terminal = false;
 if (!source.ok) {
 violations = [source];
 terminal = source.terminal === true;
 } else {
 const text = source.text;
 // File provenance (compass D14): a resolved `Assignment file:` pointer
 // commits to the Assignment contract, so its bytes validate as one even
 // without a recognized core key — an empty or unrelated pointed file
 // refuses instead of passing silently as an ordinary prompt. Inline
 // prompts keep the silent path.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 const carrier = source.path;
 const fileCarrier = carrier !== undefined;
 // One parse per decision: the target-role read and the composition share
 // this parse (the composition also owns the D16 refusal).
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 const entries = api.assignmentFrontmatterEntries(text);
 const fields = api.parseAssignmentFieldsFromFrontmatter(entries);
 // see packages/engine/src/kernel/contracts.ts - normalize both sides with the engine helper so qualifiers, casing, and leading @ stay symmetric between input.agent and execute_as.
 const declaredRole = fields.executeAs === undefined ? "" : api.normalizeAssignmentRole(fields.executeAs);
 if (declaredRole !== "" && api.normalizeAssignmentRole(input.agent) !== declaredRole) {
 return Effect.fail(toolError(
 "dispatch.target-role-mismatch",
 `input.agent target "${input.agent}" does not match Assignment Execute as "${fields.executeAs}". Align the prompt's declared Execute as role with input.agent, or correct input.agent to the intended target; no subagent was spawned.`,
 ));
 }
 const writable = api.isReadOnlyAssignmentRole(fields.executeAs ?? "") ? false : undefined;
 const envIdentity = process.env.MSTAR_SESSION_IDENTITY;
 const caller = dispatchCallerOf(event.agent, api, envIdentity);
 const composed = api.composeDispatchGate(text, {
 caller,
 target: input.agent,
 envIdentity,
 callerRequired: true,
 writable,
 entries,
 fileCarrier,
 // Source-relative `worktree_path` resolves from the pointed file's own
 // directory (CLI parity); Git discovery stays on the checkout (`cwd`
 // unset), so an out-of-repo assignment home never changes the inspected
 // repository.
 // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
 assignmentDir: carrier === undefined ? undefined : dirname(carrier),
 });
 violations = composed.violations;
 enforcementHard = composed.enforcement.hard;
 // A TERMINAL violation (source refusal or the retired-format one) has no
 // verdict enforcement could soften: the subagent is never spawned.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 terminal = violations.some((violation) => violation.terminal === true);
 }
 const hard = terminal || enforcementHard || (harnessDir !== null && api.resolveRepoEnforcement(harnessDir).hard);
 const hardBlocked = hard && violations.length > 0;

 for (const violation of violations) {
 const fix = violation.fix ? ` (fix: ${violation.fix})` : "";
 const level = hardBlocked ? "error" : "warn";
 logger(level, `subagent Assignment validation: [${violation.severity}] ${violation.code}: ${violation.message}${fix}`);
 }

 if (hardBlocked) return Effect.fail(refusalForViolations(violations));
 return Effect.void;
 } catch (error) {
 return Effect.fail(toolError(
 "dispatch.engine-unavailable",
 `The Assignment gate failed while evaluating the subagent request (${error instanceof Error ? error.message : String(error)}). Check the pinned engine exports and retry; no subagent was spawned.`,
 ));
 }
}

export function dispatchBefore(event: DispatchBeforeEvent, services: DispatchGateServices = {}): Effect.Effect<void, Tool.Error> {
 if (event.tool !== "subagent") return Effect.void;

 return dispatchEffect(event, services.engine ?? DEFAULT_DISPATCH_GATE_API, services.logger ?? defaultStatusLogger);
}

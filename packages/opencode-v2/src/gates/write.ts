import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
/** Native tool.execute.before coverage is limited to write/edit; patch, shell,
 * and Code Mode remain outside this gate. SDK pin receipt: the installed
 * @opencode/plugin@2.4.2/dist/effect/tool.d.ts:1 imports Tool from
 * @opencode/schema/tool, whose pinned dist/tool.d.ts:76 declares Tool.Error.
 * https://github.com/anomalyco/opencode/blob/v2.4.2/packages/plugin/src/effect/tool.ts */
import type { ToolHooks } from "@opencode/plugin/effect/tool";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";

import { applyEnforcement, probeCollaborationAuthority } from "@mstar-harness/engine/kernel";
import {
 caseFoldedDocKind,
 harnessDocKindOfTarget,
 isStoreAuthorityTarget,
 landedPathOf,
 resolveRepoEnforcement,
 validateStatusWriteDoc,
 type HarnessDocKind,
} from "@mstar-harness/engine/workflow";
import { resolveExecutionReadRoute } from "@mstar-harness/engine/application";

import { defaultStatusLogger, type StatusLogger } from "../log";

export type WriteBeforeEvent = ToolHooks["execute.before"];

/** The engine exports this gate calls. The bundled build inlines the engine,
 * so the set is fixed at build time and nothing here models a degraded load. */
export const DEFAULT_WRITE_GATE_API = {
 applyEnforcement,
 caseFoldedDocKind,
 harnessDocKindOfTarget,
 isStoreAuthorityTarget,
 landedPathOf,
 probeCollaborationAuthority,
 resolveExecutionReadRoute,
 resolveRepoEnforcement,
 validateStatusWriteDoc,
};

export type WriteGateEngineApi = typeof DEFAULT_WRITE_GATE_API;

type WriteGateServices = {
 engine?: WriteGateEngineApi;
 logger?: StatusLogger;
};

type GatedDocument = { harnessDir: string; kind: HarnessDocKind };
type AuthorityRefusal = { code: string; message: string };

const PRE_ACTIVATION_CODES = new Set(["store.not-initialized", "store.not-active"]);
const AUTHORITY_RECOVERY = "Use supported mstar plan prepare|progress|complete, mstar workflow phase|lifecycle|execution-policy|delivery-worktree transitions, or mstar status workflow-close for lifecycle changes; use mstar issue commands for record changes; initialize a fresh execution store with mstar store init or mstar store init --discard-legacy (its execution-only history is retired beside a fresh or reused ACTIVE collaboration lane), and carry register facts only through the reviewed migration (mstar store migrate --out <path>, review it, then mstar store migrate --apply --manifest <path>, then mstar store activate --manifest <path> --operator <name>); advance an existing collaboration lane with mstar store upgrade --operator <name>. Raw database-byte edits have no supported direct-write verb, so escalate repairs to the project maintainer.";


function asRecord(value: unknown): Record<string, unknown> | null {
 return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function errorCode(error: unknown): string | undefined {
 const record = asRecord(error);
 return typeof record?.code === "string" ? record.code : undefined;
}

function refusal(code: string, message: string): Tool.Error {
 return new Tool.Error({ message: `[${code}] ${message}` });
}

function malformedPath(field: "filePath" | "path"): Tool.Error {
 return refusal(
 "write.input-path-invalid",
 `input.${field} must be a non-empty string. Align the OpenCode 2.4.2 tool input schema and retry; no write was authorized.`,
 );
}

function classifyOne(api: WriteGateEngineApi, path: string): GatedDocument | null {
 return api.harnessDocKindOfTarget(path) ?? api.caseFoldedDocKind(path);
}

function authorityError(code: string, message: string): AuthorityRefusal {
 return {
 code,
 message: `${message} — the write is refused unconditionally. ${AUTHORITY_RECOVERY}`,
 };
}

async function authorityRefusalFor(api: WriteGateEngineApi, target: GatedDocument): Promise<AuthorityRefusal | null> {
 if (target.kind === "status" || target.kind === "snapshot") {
 try {
 await api.resolveExecutionReadRoute({ harnessDir: target.harnessDir });
 return authorityError("execution.direct-write-refused", "The ACTIVE execution authority retires this file as a persistence route");
 } catch (error) {
 const code = errorCode(error);
 if (code !== undefined && PRE_ACTIVATION_CODES.has(code)) return null;
 return authorityError("store.authority-unavailable", `The execution authority could not be read (${code ?? "unknown"}: ${error instanceof Error ? error.message : String(error)})`);
 }
 }

 try {
 const probe = await api.probeCollaborationAuthority({ harnessDir: target.harnessDir });
 if (probe.kind === "active") {
 return authorityError("project.register.retired", "The ACTIVE collaboration authority retires project residual registers");
 }
 return authorityError("store.authority-unavailable", `The collaboration authority is ${probe.kind} (${probe.code}: ${probe.message})`);
 } catch (error) {
 return authorityError("store.authority-unavailable", `The collaboration authority could not be read (${errorCode(error) ?? "unknown"}: ${error instanceof Error ? error.message : String(error)})`);
 }
}

function countOccurrences(text: string, needle: string): number {
 if (needle === "") return 0;
 let count = 0;
 let offset = 0;
 for (;;) {
 const at = text.indexOf(needle, offset);
 if (at < 0) return count;
 count++;
 offset = at + needle.length;
 }
}

function prospectiveEdit(current: string, input: Record<string, unknown>): string | undefined {
 const { oldString, newString, replaceAll } = input;
 if (
 typeof oldString !== "string" ||
 oldString === "" ||
 typeof newString !== "string" ||
 (replaceAll !== undefined && typeof replaceAll !== "boolean")
 ) return undefined;
 const replaceEveryMatch = replaceAll === true;
 const hits = countOccurrences(current, oldString);
 if (hits === 0 || (hits !== 1 && !replaceEveryMatch)) return undefined;
 return current.split(oldString).join(newString);
}

async function validateDocument(
 api: WriteGateEngineApi,
 event: WriteBeforeEvent,
 input: Record<string, unknown>,
 path: string,
 target: GatedDocument,
 logger: StatusLogger,
): Promise<void> {
 let content: unknown = input.content;
 if (event.tool === "edit") {
 try {
 if (!existsSync(path)) content = undefined;
 else {
 const current = readFileSync(path, "utf8");
 content = prospectiveEdit(current, input) ?? undefined;
 }
 } catch (error) {
 logger("warn", `Could not synthesize edit post-state for ${basename(path)}; validating pre-edit disk state instead (${error instanceof Error ? error.message : String(error)}).`);
 content = undefined;
 }
 }

 const violations = api.validateStatusWriteDoc(content, path, target.kind);
 if (violations.length === 0) return;
 const enforcement = api.resolveRepoEnforcement(target.harnessDir);
 const result = api.applyEnforcement({ ok: false, violations }, { hard: enforcement.hard });
 for (const violation of result.violations) {
 const line = `[${violation.severity}] ${violation.code}: ${violation.message}${violation.fix ? ` (fix: ${violation.fix})` : ""}`;
 logger(enforcement.hard ? "error" : "warn", `${basename(path)} validation: ${line}`);
 }
 if (result.hardBlocked) {
 const details = result.violations.map((violation) => `[${violation.code}] ${violation.message}${violation.fix ? ` Recovery: ${violation.fix}` : ""}`).join("\n");
 throw refusal(result.violations[0]?.code ?? "status.invalid", `${details}\nCorrect the coordination document and retry; the write was not applied.`);
 }
}

async function executeBefore(event: WriteBeforeEvent, services: WriteGateServices): Promise<void> {
 if (event.tool !== "write" && event.tool !== "edit") return;
 const input = asRecord(event.input);
 if (input === null) throw malformedPath("filePath");
 const filePath = typeof input.filePath === "string" && input.filePath.trim() !== ""
 ? input.filePath
 : typeof input.path === "string" && input.path.trim() !== ""
 ? input.path
 : undefined;
 if (filePath === undefined) throw malformedPath(input.filePath === undefined ? "path" : "filePath");

 const api: WriteGateEngineApi = services.engine ?? DEFAULT_WRITE_GATE_API;

 const requested = resolve(filePath);
 let landed: string;
 try {
 landed = api.landedPathOf(requested);
 } catch (error) {
 // The engine's chained resolver refuses a symlink cycle/overflow
 // fail-closed; keep its code + message in this host's envelope.
 const code = errorCode(error);
 if (code !== "write.symlink-resolution-refused") throw error;
 throw refusal(code, error instanceof Error ? error.message : String(error));
 }
 const logger = services.logger ?? defaultStatusLogger;
 if (api.isStoreAuthorityTarget(requested) || api.isStoreAuthorityTarget(landed)) {
 throw refusal(
 "store.direct-write-refused",
 `store.db and its WAL/SHM files are store authority and cannot be written by a tool. ${AUTHORITY_RECOVERY}`,
 );
 }

 const requestedDoc = classifyOne(api, requested);
 const landedDoc = landed === requested ? null : classifyOne(api, landed);
 const documents: GatedDocument[] = [];
 for (const doc of [landedDoc, requestedDoc]) {
 if (doc === null) continue;
 if (documents.some((seen) => seen.harnessDir === doc.harnessDir && seen.kind === doc.kind)) continue;
 documents.push(doc);
 }
 if (documents.length === 0) return;

 const ordered = [
 ...documents.filter((doc) => doc.kind === "register"),
 ...documents.filter((doc) => doc.kind !== "register"),
 ];
 for (const doc of ordered) {
 const authorityRefusal = await authorityRefusalFor(api, doc);
 if (authorityRefusal !== null) throw refusal(authorityRefusal.code, authorityRefusal.message);
 }

 const target = requestedDoc ?? landedDoc;
 if (target === null) return;
 await validateDocument(api, event, input, requested, target, logger);
}

export function writeBefore(event: WriteBeforeEvent, services: WriteGateServices = {}): Effect.Effect<void, Tool.Error> {
 return Effect.tryPromise({
 try: () => executeBefore(event, services),
 catch: (error) => error instanceof Tool.Error
 ? error
 : refusal("write.gate-failed", `The write gate could not safely evaluate this request (${error instanceof Error ? error.message : String(error)}). Inspect the harness and retry; no authorization was granted.`),
 });
}

import { basename, resolve } from "node:path";
/** Native tool.execute.before coverage is limited to write/edit; patch, shell,
 * and Code Mode remain outside this gate. SDK pin receipt: the installed
 * @opencode/plugin@2.5.1/dist/effect/tool.d.ts:1 imports Tool from
 * @opencode/schema/tool, whose pinned dist/tool.d.ts:76 declares Tool.Error.
 * https://github.com/anomalyco/opencode/blob/v2.5.1/packages/plugin/src/effect/tool.ts */
import type { ToolHooks } from "@opencode/plugin/effect/tool";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";

import {
  STORE_DIRECT_WRITE_CODE,
  evaluateHostWriteGate,
  type HostWriteGateDecision,
} from "@mstar-harness/engine/run";

import { defaultStatusLogger, type StatusLogger } from "../log";

export type WriteBeforeEvent = ToolHooks["execute.before"];

/** The engine exports this gate calls. The bundled build inlines the engine,
 * so the set is fixed at build time and nothing here models a degraded load. */
export const DEFAULT_WRITE_GATE_API = {
  evaluateHostWriteGate,
};

export type WriteGateEngineApi = typeof DEFAULT_WRITE_GATE_API;

type WriteGateServices = {
  engine?: WriteGateEngineApi;
  logger?: StatusLogger;
};

const AUTHORITY_RECOVERY = "Use supported mstar plan prepare|progress|done, mstar iteration next|run|status, or mstar workflow close|cleanup for lifecycle changes; use mstar issue commands for record changes; initialize a fresh execution store with mstar store init, or complete a file-era migration on the published 5.x release line bridge described in docs/migration-6.0.md before upgrading; advance an existing collaboration lane with mstar store upgrade --operator <name>. Raw database-byte edits have no supported direct-write verb, so escalate repairs to the project maintainer.";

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
    `input.${field} must be a non-empty string. Align the OpenCode 2.5.1 tool input schema and retry; no write was authorized.`,
  );
}

function refusalFor(
  decision: Extract<HostWriteGateDecision, { blocked: true }>,
): Tool.Error {
  if (decision.code === STORE_DIRECT_WRITE_CODE) {
    return refusal(
      STORE_DIRECT_WRITE_CODE,
      `store.db and its WAL/SHM files are store authority and cannot be written by a tool. ${AUTHORITY_RECOVERY}`,
    );
  }
  if (decision.code === "write.symlink-resolution-refused") {
    return refusal(decision.code, decision.message);
  }
  return refusal(
    decision.code,
    `${decision.message}\nCorrect the coordination document and retry; the write was not applied.`,
  );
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
  const logger = services.logger ?? defaultStatusLogger;
  const decision = await api.evaluateHostWriteGate({
    tool: event.tool,
    targets: [{ path: requested, content: input.content }],
    edit: event.tool === "edit"
      ? { oldString: input.oldString, newString: input.newString, replaceAll: input.replaceAll }
      : undefined,
  });
  for (const log of decision.logs) {
    logger(log.level, `${basename(requested)} validation: ${log.message}`);
  }
  if (decision.blocked) throw refusalFor(decision);
}

export function writeBefore(event: WriteBeforeEvent, services: WriteGateServices = {}): Effect.Effect<void, Tool.Error> {
  return Effect.tryPromise({
    try: () => executeBefore(event, services),
    catch: (error) => error instanceof Tool.Error
      ? error
      : refusal("write.gate-failed", `The write gate could not safely evaluate this request (${error instanceof Error ? error.message : String(error)}). Inspect the harness and retry; no authorization was granted.`),
  });
}

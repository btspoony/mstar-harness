/**
 * execution-ledgers.ts (command family) — the thin public routes for the two
 * agent CONTENT operations of the retained workflow-notes ledger.
 *
 * `appendWorkflowNote` (write) and `normalizeWorkflowNotesCoverage` (pure
 * projection) are engine-supported agent operations with no CLI/MCP entry
 * until now. Both routes stay thin: they resolve the control harness, build the
 * caller/session facts the engine already requires, and call the ONE engine
 * implementation — no second ledger reader, no rewritten message. The engine's
 * own authorization decides: a stale epoch, a revoked session, a foreign caller
 * or a mismatched scope refuses with the store's or the ledger module's own
 * code, details and recovery, and the wrapper preserves them verbatim.
 *
 * The ledger is a plain append log, so these routes promise no replay: an
 * identical retry appends a second record, and coverage reports the physical
 * records a reader can see.
 *
 * ## Boundary rationale (why these routes exist and others do not)
 *
 * The classification rule is DOMAIN, not consumer count. An engine export earns
 * a public route when its existing semantics make it an agent content operation:
 * a note is caller-authored content the agent appends and inspects, so both
 * ledger operations route here.
 *
 * The remaining engine exports of this area stay internal by their own domain
 * rationale — they are reader derivations with no caller-authored content:
 *
 * - projection refresh / capture / publish — internal cache maintenance the
 *   authority performs for its own readers; exposing it would let a caller
 *   mutate derived state directly, bypassing the writer that owns it.
 * - `workflowExecutionPolicyViolations` — a validation-derivation helper whose
 *   facts already travel inside the refusals of the transitions that apply the
 *   policy; a separate route would publish a second, drift-prone copy.
 * - catalog-registration selectors — create-only catalog bookkeeping owned by
 *   the register/reconcile verbs; a selector route would expose producer
 *   internals, not an agent operation.
 *
 * This rationale lives with the module that owns the route boundary; it is NOT
 * duplicated into command metadata of unrelated exports.
 */
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { ExecutionLedgerError, WORKFLOW_NOTES_LEDGER_READ_BYTES, appendWorkflowNote, decodeExecutionSessionRef, executionContextFor, normalizeWorkflowNotesCoverage, workflowNotesLedgerPath } from "@mstar-harness/engine/workflow";
import type { WorkflowNotesReadWindow } from "@mstar-harness/engine/workflow";
import { commandEnvelopeSchema } from "../envelope.js";
import { redactSessionIds } from "../session-redaction.js";
import { refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const APPEND_ID = "workflow-note.append";
const COVERAGE_ID = "workflow-note.coverage";

function ok<T>(id: string, data: T): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

/** Preserve one engine error's code, details and recovery verbatim. */
function engineRefusal(id: string, error: unknown): CommandEnvelope<never> {
  const { code, details, recovery } = engineErrorFacts(error);
  // Preserve the engine's authored recovery; otherwise give a supported operation-level correction.
  const supportedRecovery = recovery ?? "Correct the reported input or state, then retry the same operation with current values.";
  const message = error instanceof Error ? error.message : String(error);
  return refusalEnvelope({
    command: id, status: "refused", code: code ?? `${id}.refused`, exitCode: 1,
    message,
    details: details ?? {},
    recovery: supportedRecovery,
  });
}

function usage(id: string, message: string, path?: string): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message,
    ...(path === undefined ? {} : { diagnostics: [{ path, code: "required", message }] }),
  });
}

/** One usage refusal carrying every schema issue, in the shared shape. */
function decodeUsage(id: string, error: z.ZodError, input: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: "Invalid input.",
    diagnostics: decodeInputDiagnostics(error, input),
  });
}

const sessionOption = { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" } as const;

const appendInput = z.object({
  workflow: z.string().min(1),
  sessionRef: z.string().min(1),
  id: z.string().min(1),
  text: z.string(),
  ts: z.string().min(1).optional(),
  harness: z.string().optional(),
});

const coverageInput = z.object({
  workflow: z.string().min(1),
  file: z.string().min(1).optional(),
  harness: z.string().optional(),
});

/** One bounded coverage read: the bytes disclosed and the window they came from. */
export type LedgerRead = Readonly<{ bytes: Uint8Array | null; readWindow: WorkflowNotesReadWindow }>;

const EMPTY_READ_WINDOW: WorkflowNotesReadWindow = { offset: 0, totalBytes: 0, truncated: false };

/**
 * The one byte immediately before `offset`, or `-1` when the read returns none.
 * Used to tell a window that starts on a record boundary from one that starts
 * inside a record: the LF that terminates the previous record is the marker.
 */
function precedingByte(fd: number, offset: number): number {
  const buffer = Buffer.alloc(1);
  return readSync(fd, buffer, 0, 1, offset - 1) === 1 ? buffer[0]! : -1;
}

/**
 * The no-follow, nonblocking open prevents leaf-link races without waiting on
 * a FIFO; fstat validates the opened object. Explicit files are intentionally
 * not confined beneath root.
 *
 * The read is a TAIL WINDOW, never the whole ledger: at most
 * `WORKFLOW_NOTES_LEDGER_READ_BYTES` from the end, and the first, partial line
 * the window starts in is dropped so no half record becomes a fact. The window
 * it saw travels with the bytes, so coverage discloses a truncation instead of
 * reporting a slice as the whole file.
 *
 * The trim is boundary-aware: when the byte preceding the window is the LF that
 * ends the previous record, the window already starts on a record boundary and
 * nothing is dropped — including the case where a single record exactly fills
 * the window.
 */
export function readLedgerBytes(file: string): LedgerRead {
  let fd: number;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new ExecutionLedgerError(
        "execution-ledgers.target-untrusted",
        `the retained notes ledger at ${file} is a symbolic link.`,
      );
    }
    if (code !== "ENOENT") throw error;
    let info;
    try {
      info = lstatSync(file);
    } catch (statError) {
      if ((statError as NodeJS.ErrnoException).code === "ENOENT") return { bytes: null, readWindow: EMPTY_READ_WINDOW };
      throw statError;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new ExecutionLedgerError(
        "execution-ledgers.target-untrusted",
        `the retained notes ledger at ${file} is not a regular file.`,
      );
    }
    throw error;
  }
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) {
      throw new ExecutionLedgerError(
        "execution-ledgers.target-untrusted",
        `the retained notes ledger at ${file} is not a regular file.`,
      );
    }
    const totalBytes = opened.size;
    const windowBytes = Math.min(totalBytes, WORKFLOW_NOTES_LEDGER_READ_BYTES);
    const windowOffset = totalBytes - windowBytes;
    const buffer = Buffer.alloc(windowBytes);
    let read = 0;
    while (read < windowBytes) {
      const step = readSync(fd, buffer, read, windowBytes - read, windowOffset + read);
      if (step <= 0) break;
      read += step;
    }
    const window = buffer.subarray(0, read);
    // A window that starts mid-file starts mid-line UNLESS the byte before it is
    // an LF: then the window already begins on a record boundary and trimming
    // through the next LF would discard a complete record. The preceding byte is
    // read from the same descriptor, ahead of the window.
    const startsOnRecord = windowOffset === 0 || precedingByte(fd, windowOffset) === 0x0a;
    const boundary = startsOnRecord ? 0 : window.indexOf(0x0a) + 1;
    const bytes = window.subarray(boundary);
    return {
      bytes,
      readWindow: { offset: windowOffset + boundary, totalBytes, truncated: windowOffset > 0 },
    };
  } finally {
    closeSync(fd);
  }
}

export function getExecutionLedgerCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: APPEND_ID,
      cli: {
        path: ["workflow-note", "append"],
        aliases: [],
        arguments: [],
        options: [
          { key: "workflow", flags: "--workflow <id>", required: true },
          { key: "sessionRef", flags: "--session-ref <wire>", required: true, help: "The active coordinator session reference from the `plan bind` receipt; wire format exec-session-v1:<base64url JSON>." },
          { key: "id", flags: "--id <id>", required: true, help: "Record identity carried on the appended line for correlation; retrying the same id appends another record." },
          { key: "text", flags: "--text <text>", required: true },
          { key: "ts", flags: "--ts <rfc3339>", required: false, help: "RFC3339 timestamp; omitted timestamps default to current time." },
          { key: "harness", flags: "--harness <path>", required: false },
          { ...sessionOption, help: "Acquired coordinator identity; CLI flag or MSTAR_HOST_SESSION_ID. MCP requires sessionId on each call." },
        ],
      },
      input: appendInput,
      output: commandEnvelopeSchema,
      effects: ["write"],
      requirements: [
        ...(["workflow", "sessionRef", "id", "text"] as const).flatMap((name) => [
          { name, ownership: "caller" as const, route: "cli" as const, required: true },
          { name, ownership: "caller" as const, route: "mcp" as const, required: true },
        ]),
        { name: "ts", ownership: "caller", route: "cli", required: false, constraint: "defaults to current time when omitted" },
        { name: "ts", ownership: "caller", route: "mcp", required: false, constraint: "defaults to current time when omitted" },
        { name: "sessionId", ownership: "caller", route: "cli", required: true, constraint: "acquired coordinator identity via flag or MSTAR_HOST_SESSION_ID" },
        { name: "sessionId", ownership: "caller", route: "mcp", required: true, constraint: "acquired coordinator identity: sessionId on a connection launched with --trust-caller-session-id (the shipped dsh and omp rows pass it), the dsh native tool, or the CLI" },
      ],
      description: "Append one note to the addressed workflow's retained notes ledger. Requires acquired coordinator identity and a matching active coordinator session reference; the engine proves the bound session is current immediately before the fsynced append, so a stale, revoked or foreign session refuses and no byte is written. The ledger is a plain append log, so a repeated id is a new record, not a replay.",
      async execute(raw, context) {
        if (context.sessionId === undefined || context.sessionId.trim() === "") {
          return usage(APPEND_ID, "appending a workflow note requires an acquired coordinator identity (CLI: pass --session-id or set MSTAR_HOST_SESSION_ID; MCP: sessionId on a --trust-caller-session-id connection, otherwise run this command from the session's shell).", "sessionId");
        }
        const parsed = appendInput.safeParse(raw);
        if (!parsed.success) return decodeUsage(APPEND_ID, parsed.error, raw);
        const input = parsed.data;
        try {
          const root = resolveProcessHarnessDir(context.cwd, input.harness);
          if (root === null) return usage(APPEND_ID, "no control harness resolved; supply an absolute harness", "harness");
          const ref = decodeExecutionSessionRef(input.sessionRef);
          if (ref.workflowId !== input.workflow || ref.role !== "coordinator") {
            return usage(APPEND_ID, "sessionRef must address the selected workflow's coordinator seat", "sessionRef");
          }
          const identity: ExecutionIdentity = {
            source: context.host === undefined ? "local" : "host",
            sessionId: context.sessionId,
            workflowId: input.workflow,
            role: "coordinator",
          };
          // Provenance is the BOUND session's own scope, never a caller-supplied
          // field: the note's workflowId/sessionId are taken from the addressed
          // scope and the decoded reference, not from separate inputs.
          return ok(APPEND_ID, await appendWorkflowNote(executionContextFor({ harnessDir: root }, identity), ref, {
            version: 1,
            id: input.id,
            workflowId: input.workflow,
            sessionId: ref.sessionId,
            kind: "note",
            ...(input.ts === undefined ? {} : { ts: input.ts }),
            text: input.text,
          }));
        } catch (error) {
          return engineErrorFacts(error).code === undefined
            ? unexpectedThrowFailure(APPEND_ID, error, context)
            : engineRefusal(APPEND_ID, error);
        }
      },
    },
    {
      id: COVERAGE_ID,
      cli: {
        path: ["workflow-note", "coverage"],
        aliases: [],
        arguments: [],
        options: [
          { key: "workflow", flags: "--workflow <id>", required: true },
          { key: "file", flags: "--file <absolutePath>", required: false, help: "Read this absolute ledger path instead of the workflow's canonical notes.jsonl; omitted means the canonical path." },
          { key: "harness", flags: "--harness <path>", required: false },
        ],
      },
      input: coverageInput,
      output: commandEnvelopeSchema,
      effects: ["read"],
      requirements: [
        { name: "workflow", ownership: "caller", route: "cli", required: true },
        { name: "workflow", ownership: "caller", route: "mcp", required: true },
        { name: "file", ownership: "caller", route: "cli", required: false, constraint: "must be absolute when supplied; defaults to the workflow's canonical notes.jsonl" },
        { name: "file", ownership: "caller", route: "mcp", required: false, constraint: "must be absolute when supplied; defaults to the workflow's canonical notes.jsonl" },
      ],
      description: "Project one workflow's retained notes ledger into normalized coverage facts (canonical path, format, file hash, ordered historical and new-format records, partial tail, counts). Optional file must be absolute; omitted means workflow's canonical ledger path. Read-only; nothing is written.",
      async execute(raw, context) {
        const parsed = coverageInput.safeParse(raw);
        if (!parsed.success) return decodeUsage(COVERAGE_ID, parsed.error, raw);
        const input = parsed.data;
        try {
          const root = resolveProcessHarnessDir(context.cwd, input.harness);
          if (root === null) return usage(COVERAGE_ID, "no control harness resolved; supply an absolute harness", "harness");
          if (input.file !== undefined && !path.isAbsolute(input.file)) {
            return usage(COVERAGE_ID, "file must be an absolute path", "file");
          }
          const file = input.file ?? workflowNotesLedgerPath({ harnessDir: root }, input.workflow);
          const { bytes, readWindow } = readLedgerBytes(file);
          // A note records the session that appended it, and this command needs
          // no identity to run, so the raw record would hand out a bearer id for
          // coordinator-scoped writes on an opted-in connection.
          return ok(
            COVERAGE_ID,
            redactSessionIds(normalizeWorkflowNotesCoverage({ workflowId: input.workflow, path: file, bytes, readWindow })),
          );
        } catch (error) {
          return engineErrorFacts(error).code === undefined
            ? unexpectedThrowFailure(COVERAGE_ID, error, context)
            : engineRefusal(COVERAGE_ID, error);
        }
      },
    },
  ];
}

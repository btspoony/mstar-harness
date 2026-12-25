import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { initializeStore } from "@mstar-harness/engine/kernel";
import type { ExecutionSessionRef, ExecutionToken, ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { WORKFLOW_NOTES_LEDGER_READ_BYTES, bindExecutionSession, createExecutionWorkflow, encodeExecutionSessionRef, executionContextFor, normalizeWorkflowNotesCoverage, readExecutionState } from "@mstar-harness/engine/workflow";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { executeWorkflowNoteCoverage, readLedgerBytes } from "../src/families/execution-ledgers.js";
import type { InvocationContext } from "../src/types.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const WORKFLOW = "wf-notes-cli";
const COORDINATOR = "coordinator-notes";

/**
 * A real ACTIVE authority with one created+bound coordinator workflow: the
 * append route must be exercised against the engine's own current-session
 * assertion, never a mock.
 */
async function activeFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "execution-ledgers-command-"));
  roots.push(root);
  const harnessDir = path.join(root, ".mstar");
  // The store is created by its own producer, so its explicit harness directory
  // must exist first: `initializeStore` refuses a missing control root rather
  // than inventing one, and a fixture that skips this never reaches a route.
  mkdirSync(harnessDir, { recursive: true });
  const storeContext = { harnessDir };
  const store = await initializeStore(storeContext);
  // `initializeStore` activates the execution authority (issue #428); read its
  // root creation token back instead of re-initializing.
  const initialized = { token: (await readExecutionState(storeContext)).token };
  store.close();
  const identity: ExecutionIdentity = { source: "local", sessionId: COORDINATOR, workflowId: WORKFLOW, role: "coordinator" };
  const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: WORKFLOW, type: "plan", status: "running", started_at: "2026-10-08T00:00:00Z", dir: `workflows/${WORKFLOW}` } as never,
    snapshot: {
      schema_version: 1,
      id: WORKFLOW,
      type: "plan",
      status: "running",
      started_at: "2026-10-08T00:00:00Z",
      updated_at: "2026-10-08T00:00:00Z",
      plans: [{ id: "p-1", title: "Plan One", file: "plans/p-1.md", status: "InProgress" }],
    } as never,
    expected: initialized.token,
    operationId: "create-notes-workflow",
  });
  const workflowToken = (created.data as unknown as { workflows: Array<{ workflowToken: ExecutionToken }> }).workflows[0]!.workflowToken;
  const bound = await bindExecutionSession(executionContextFor(storeContext, identity), {
    workflowId: WORKFLOW,
    expected: workflowToken,
    operationId: "bind-notes-coordinator",
  });
  const sessionRef = encodeExecutionSessionRef(bound.data as ExecutionSessionRef);
  return { root, harnessDir, sessionRef };
}

function context(cwd: string, sessionId?: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    ...(sessionId === undefined ? {} : { sessionId }),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("ledger commands must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function ledgerPathOf(harnessDir: string): string {
  return path.join(harnessDir, "workflows", WORKFLOW, "notes.jsonl");
}

/**
 * The coverage payload validated at this boundary before it is read: the asserted
 * fields are checked and unknown keys are preserved, so a comparison below is
 * against the actual envelope data rather than a fabricated partial shape.
 */
const coverageFactsSchema = z.object({
  format: z.string(),
  bytes: z.number(),
  fileSha256: z.string().nullable(),
  records: z.array(z.object({ id: z.string() }).passthrough()),
  counts: z.object({ historical: z.number(), records: z.number(), unrecognized: z.number() }).passthrough(),
  tail: z.object({ sha256: z.string(), bytes: z.number() }).passthrough().nullable(),
}).passthrough();

let uncodedAppendFlag = false;
let uncodedAppendProbeInstalled = false;
async function installUncodedAppendProbe(): Promise<void> {
  if (uncodedAppendProbeInstalled) return;
  const engine = await import("@mstar-harness/engine/workflow");
  const realAppend = engine.appendWorkflowNote;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...engine,
    appendWorkflowNote: (...args: Parameters<typeof realAppend>) => {
      // see packages/commands/src/families/execution-ledgers.ts (engineRefusal)
      if (uncodedAppendFlag) throw new Error("boom");
      return realAppend(...args);
    },
  }));
  uncodedAppendProbeInstalled = true;
}

describe("workflow.note public routes", () => {
  test("append writes the record, appends again on an identical retry, and never echoes a foreign scope", async () => {
    const fx = await activeFixture();
    const ctx = context(fx.root);
    // The real public route: shared admission composes the coordinator session
    // selector and only then runs the family handler, so this case exercises
    // the actual consumer path rather than the handler alone.
    const input = { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "note-1", text: "first note", ts: "2026-10-08T01:00:00.000Z", harness: fx.harnessDir, sessionId: COORDINATOR };

    const first = await executeCommand("workflow.note", input, ctx);
    expect(first).toMatchObject({ status: "ok", data: { id: "note-1" } });
    // The receipt is the record id alone: the ledger never reports a replay.
    expect(first.status === "ok" ? Object.keys(first.data as object).sort() : []).toEqual(["id"]);
    const ledger = readFileSync(ledgerPathOf(fx.harnessDir), "utf8");
    expect(ledger).toContain('"id":"note-1"');
    expect(ledger).toContain('"text":"first note"');

    // An identical retry is an ordinary append: two records, not a replay.
    const retried = await executeCommand("workflow.note", input, ctx);
    expect(retried).toMatchObject({ status: "ok", data: { id: "note-1" } });
    expect(readFileSync(ledgerPathOf(fx.harnessDir), "utf8").match(/"id":"note-1"/g)).toHaveLength(2);

    // A sessionRef addressing another workflow is a usage refusal naming the
    // seat, never a write into that other workflow.
    const foreign = encodeExecutionSessionRef({ storeId: "00000000-0000-4000-8000-000000000000", epoch: 1, workflowId: "wf-other", role: "coordinator", sessionId: "other" });
    const refused = await executeCommand("workflow.note", { ...input, sessionRef: foreign }, ctx);
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });

  test("append without an acquired identity refuses with its owner and supply, not a generic block", async () => {
    const fx = await activeFixture();
    const result = await executeCommand(
      "workflow.note",
      { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "note-2", text: "x", harness: fx.harnessDir },
      context(fx.root),
    );
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(result.details?.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "sessionId", code: "required" }),
    ]));
  });

  test("public executeCommand accepts a resolved context identity without an explicit selector", async () => {
    const fx = await activeFixture();
    const input = { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "note-context", text: "context identity", harness: fx.harnessDir };
    const acquired = context(fx.root, COORDINATOR);
    const accepted = await executeCommand("workflow.note", input, acquired);
    expect(accepted).toMatchObject({ status: "ok", data: { id: "note-context" } });

    const before = readFileSync(ledgerPathOf(fx.harnessDir));
    const malformedExplicit = await executeCommand(
      "workflow.note", { ...input, id: "note-malformed", sessionId: "   " }, acquired,
    );
    expect(malformedExplicit).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(readFileSync(ledgerPathOf(fx.harnessDir))).toEqual(before);
  });

  test("append omits sessionRef and derives the active coordinator session from the acquired identity", async () => {
    const fx = await activeFixture();
    const result = await executeCommand("workflow.note", {
      workflow: WORKFLOW, id: "note-derived", text: "derived session", harness: fx.harnessDir, sessionId: COORDINATOR,
    }, context(fx.root, COORDINATOR));
    expect(result).toMatchObject({ status: "ok", data: { id: "note-derived" } });
    expect(readFileSync(ledgerPathOf(fx.harnessDir), "utf8")).toContain('"id":"note-derived"');
  });

  test("coverage projects absent, then the appended records, as distinct facts", async () => {
    const fx = await activeFixture();
    const ctx = context(fx.root);

    const absent = await executeCommand("workflow.status", { workflow: WORKFLOW, harness: fx.harnessDir }, ctx);
    expect(absent.status).toBe("ok");
    if (absent.status !== "ok") throw new Error("expected an ok status envelope");
    const absentFacts = coverageFactsSchema.parse((absent.data as { coverage: unknown }).coverage);
    expect(absentFacts).toMatchObject({ format: "absent", bytes: 0, fileSha256: null, records: [] });

    for (const id of ["note-3", "note-3"]) {
      await executeCommand(
        "workflow.note",
        { workflow: WORKFLOW, sessionRef: fx.sessionRef, id, text: "coverage note", ts: "2026-10-08T02:00:00.000Z", harness: fx.harnessDir, sessionId: COORDINATOR },
        ctx,
      );
    }

    const present = await executeCommand("workflow.status", { workflow: WORKFLOW, harness: fx.harnessDir }, ctx);
    expect(present.status).toBe("ok");
    if (present.status !== "ok") throw new Error("expected an ok status envelope");
    const facts = coverageFactsSchema.parse((present.data as { coverage: unknown }).coverage);
    expect(facts.format).toBe("versioned");
    // The repeated id is reported as the two physical records a reader sees.
    expect(facts.records.map((record) => record.id)).toEqual(["note-3", "note-3"]);
    expect(facts.counts.records).toBe(2);
    // Appending a note records the coordinator session that wrote it, and this
    // command needs no identity to run: the id must never come back out.
    expect(JSON.stringify((present.data as { coverage: unknown }).coverage)).not.toContain(COORDINATOR);
  });

  test("coverage continues past blank and partial lines to a later record", async () => {
    const fx = await activeFixture();
    const file = path.join(fx.root, "partial.jsonl");
    const line = `${JSON.stringify({ version: 1, id: "note-real", workflowId: WORKFLOW, sessionId: COORDINATOR, kind: "note", ts: "2026-10-08T00:00:00.000Z", text: "real" })}\n`;
    writeFileSync(file, `\n{"version":1,"id":"peer-par\n${line}`);
    const result = await executeWorkflowNoteCoverage({ workflow: WORKFLOW, file, harness: fx.harnessDir }, context(fx.root));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected an ok coverage envelope");
    const facts = coverageFactsSchema.parse(result.data);
    expect(facts.records.map((record) => record.id)).toEqual(["note-real"]);
    expect(facts.counts.unrecognized).toBe(1);
    expect(facts.tail).toBeNull();
  });

  test("invalid append input returns shared input-aware diagnostics", async () => {
    const fx = await activeFixture();
    const result = await executeCommand(
      "workflow.note",
      { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "bad-note", text: 42, harness: fx.harnessDir, sessionId: COORDINATOR },
      context(fx.root),
    );
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(result.details?.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "text", code: "invalid_type", expected: "string", received: "42" }),
    ]));
  });

  test("same-workflow foreign invocation refuses without changing retained bytes", async () => {
    const fx = await activeFixture();
    const ledgerPath = ledgerPathOf(fx.harnessDir);
    const accepted = await executeCommand(
      "workflow.note",
      { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "note-owner", text: "retained", ts: "2026-10-08T03:00:00.000Z", harness: fx.harnessDir, sessionId: COORDINATOR },
      context(fx.root),
    );
    expect(accepted.status).toBe("ok");
    const before = readFileSync(ledgerPath);
    const refused = await executeCommand(
      "workflow.note",
      { workflow: WORKFLOW, sessionRef: fx.sessionRef, id: "note-foreign", text: "must not append", harness: fx.harnessDir, sessionId: "foreign-session" },
      context(fx.root),
    );
    expect(refused).toMatchObject({ status: "refused", code: "execution.scope-mismatch", exitCode: 1 });
    expect(readFileSync(ledgerPath)).toEqual(before);
  });

  test("coverage refuses symlinked and dangling retained leaves instead of reporting absence", async () => {
    const fx = await activeFixture();
    const outside = path.join(fx.root, "outside.jsonl");
    const link = path.join(fx.root, "linked.jsonl");
    const dangling = path.join(fx.root, "dangling.jsonl");
    const nonRegular = path.join(fx.root, "directory-leaf");
    writeFileSync(outside, '{"text":"outside-secret"}\n');
    symlinkSync(outside, link);
    symlinkSync(path.join(fx.root, "missing.jsonl"), dangling);
    mkdirSync(nonRegular);
    for (const file of [link, dangling, nonRegular]) {
      const result = await executeWorkflowNoteCoverage({ workflow: WORKFLOW, file, harness: fx.harnessDir }, context(fx.root));
      expect(result).toMatchObject({ status: "refused", code: "execution-ledgers.target-untrusted", exitCode: 1 });
      expect(JSON.stringify(result)).not.toContain("outside-secret");
    }
  });

  test("coverage preserves explicit regular-file behavior", async () => {
    const fx = await activeFixture();
    const file = path.join(fx.root, "explicit.jsonl");
    writeFileSync(file, "");
    const result = await executeWorkflowNoteCoverage(
      { workflow: WORKFLOW, file, harness: fx.harnessDir },
      context(fx.root),
    );
    expect(result).toMatchObject({ status: "ok", data: { format: "empty", bytes: 0, fileSha256: expect.any(String) } });
  });

  test("an uncoded append throw publishes the classifier failure facts", async () => {
    const fixture = await activeFixture();
    const ctx = context(fixture.root);
    await installUncodedAppendProbe();
    uncodedAppendFlag = true;
    let envelope;
    try {
      envelope = await executeCommand("workflow.note", {
        workflow: WORKFLOW, sessionRef: fixture.sessionRef, id: "note-uncoded", text: "first note", harness: fixture.harnessDir, sessionId: COORDINATOR,
      }, ctx);
    } finally {
      uncodedAppendFlag = false;
    }
    // see packages/commands/src/families/execution-ledgers.ts (engineRefusal)
    expect(envelope).toMatchObject({
      status: "error", code: "command.internal",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("an aborted uncoded append throw is command.cancelled with the carried commit state", async () => {
    const fixture = await activeFixture();
    const ctx = context(fixture.root);
    await installUncodedAppendProbe();
    uncodedAppendFlag = true;
    let envelope;
    try {
      envelope = await executeCommand("workflow.note", {
        workflow: WORKFLOW, sessionRef: fixture.sessionRef, id: "note-aborted", text: "first note", harness: fixture.harnessDir, sessionId: COORDINATOR,
      }, { ...ctx, signal: AbortSignal.abort() });
    } finally {
      uncodedAppendFlag = false;
    }
    // see packages/commands/src/families/execution-ledgers.ts (engineRefusal)
    expect(envelope).toMatchObject({
      status: "error", code: "command.cancelled",
      category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled",
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

});

function scratchLedger(name: string, bytes: Buffer | string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "execution-ledgers-read-window-"));
  roots.push(root);
  const file = path.join(root, name);
  writeFileSync(file, bytes);
  return file;
}

function noteLine(index: number, text: string): string {
  return `${JSON.stringify({
    version: 1,
    id: `note-${index}`,
    workflowId: "wf-notes-window",
    sessionId: "coordinator-notes",
    kind: "note",
    ts: "2026-10-08T00:00:00.000Z",
    text,
  })}\n`;
}

function exactLengthNoteLine(index: number, bytes: number): string {
  return noteLine(index, "y".repeat(bytes - Buffer.byteLength(noteLine(index, ""))));
}

function compactionMarker(droppedBytes: number, droppedLines: number, digest: string): string {
  return `${JSON.stringify({
    version: 1,
    kind: "workflow-notes-compaction",
    ts: "2026-10-08T00:00:00.000Z",
    workflowId: "wf-notes-window",
    dropped: { bytes: droppedBytes, lines: droppedLines, records: droppedLines, historical: 0, unrecognized: 0 },
    prefixSha256: digest,
  })}\n`;
}

describe("execution-ledgers (command family): the coverage read window", () => {
  const coverageCases = [
    {
      name: "reads at most the exported read window from the tail and discloses truncation",
      file: "oversize.jsonl",
      build: () => {
        const line = noteLine(0, "y".repeat(1024));
        return line.repeat(Math.ceil((WORKFLOW_NOTES_LEDGER_READ_BYTES * 3) / Buffer.byteLength(line)));
      },
      verify: (read: ReturnType<typeof readLedgerBytes>, file: string, ledger: string) => {
        expect(read.bytes).not.toBeNull();
        expect(read.bytes!.length).toBeLessThanOrEqual(WORKFLOW_NOTES_LEDGER_READ_BYTES);
        expect(read.readWindow).toMatchObject({ totalBytes: Buffer.byteLength(ledger), truncated: true });
        expect(read.readWindow.offset).toBeGreaterThan(0);
        expect(Buffer.from(read.bytes!).toString("utf8").startsWith('{"version":1,"id":"note-0"')).toBe(true);
        expect(read.readWindow.offset + read.bytes!.length).toBe(read.readWindow.totalBytes);
        const facts = normalizeWorkflowNotesCoverage({ workflowId: "wf-notes-window", path: file, bytes: read.bytes!, readWindow: read.readWindow });
        expect(facts).toMatchObject({ readWindow: read.readWindow, bytes: read.bytes!.length, counts: { unrecognized: 0 }, tail: null });
      },
    },
    {
      name: "a ledger inside the read window is disclosed untruncated from offset zero",
      file: "small.jsonl",
      build: () => noteLine(0, "small") + noteLine(1, "also small"),
      verify: (read: ReturnType<typeof readLedgerBytes>, _file: string, ledger: string) => {
        expect(read.readWindow).toEqual({ offset: 0, totalBytes: Buffer.byteLength(ledger), truncated: false });
        expect(Buffer.from(read.bytes!).toString("utf8")).toBe(ledger);
      },
    },
    {
      name: "an absent ledger reads as no bytes with an empty window",
      file: null,
      build: () => "",
      verify: (read: ReturnType<typeof readLedgerBytes>) => {
        expect(read).toEqual({ bytes: null, readWindow: { offset: 0, totalBytes: 0, truncated: false } });
      },
    },
    {
      name: "a compacted ledger tail window still reports the marker and dropped facts",
      file: "compacted.jsonl",
      build: () => `${noteLine(0, "z".repeat(2048))}\n${compactionMarker(8192, 4, "a".repeat(64))}`,
      verify: (read: ReturnType<typeof readLedgerBytes>, file: string) => {
        const facts = normalizeWorkflowNotesCoverage({ workflowId: "wf-notes-window", path: file, bytes: read.bytes!, readWindow: read.readWindow });
        expect(facts.compaction).toMatchObject({
          kind: "workflow-notes-compaction",
          dropped: { bytes: 8192, lines: 4, records: 4, historical: 0, unrecognized: 0 },
          prefixSha256: "a".repeat(64),
        });
        expect(facts.counts).toEqual({ historical: 0, records: 1, unrecognized: 0 });
        expect(facts.readWindow.truncated).toBe(false);
      },
    },
    {
      name: "a tail window starting exactly on a record boundary keeps that whole record",
      file: "aligned.jsonl",
      build: () => exactLengthNoteLine(0, 4096).repeat(Math.ceil(WORKFLOW_NOTES_LEDGER_READ_BYTES / 4096) + 2),
      verify: (read: ReturnType<typeof readLedgerBytes>, file: string, ledger: string) => {
        const totalBytes = Buffer.byteLength(ledger);
        expect(read.readWindow).toEqual({ offset: totalBytes - WORKFLOW_NOTES_LEDGER_READ_BYTES, totalBytes, truncated: true });
        expect(read.bytes!.length).toBe(WORKFLOW_NOTES_LEDGER_READ_BYTES);
        expect(Buffer.from(read.bytes!).toString("utf8").startsWith('{"version":1,"id":"note-0"')).toBe(true);
        const facts = normalizeWorkflowNotesCoverage({ workflowId: "wf-notes-window", path: file, bytes: read.bytes!, readWindow: read.readWindow });
        expect(facts.counts).toEqual({ historical: 0, records: WORKFLOW_NOTES_LEDGER_READ_BYTES / 4096, unrecognized: 0 });
        expect(facts.tail).toBeNull();
      },
    },
    {
      name: "a single record that exactly fills the window is not dropped",
      file: "single-record-window.jsonl",
      build: () => exactLengthNoteLine(0, 1024).repeat(3) + exactLengthNoteLine(1, WORKFLOW_NOTES_LEDGER_READ_BYTES),
      verify: (read: ReturnType<typeof readLedgerBytes>, file: string) => {
        const fillerBytes = 1024 * 3;
        expect(read.readWindow).toEqual({ offset: fillerBytes, totalBytes: fillerBytes + WORKFLOW_NOTES_LEDGER_READ_BYTES, truncated: true });
        const facts = normalizeWorkflowNotesCoverage({ workflowId: "wf-notes-window", path: file, bytes: read.bytes!, readWindow: read.readWindow });
        expect(facts.counts).toEqual({ historical: 0, records: 1, unrecognized: 0 });
        expect(facts.records.map((entry) => entry.id)).toEqual(["note-1"]);
      },
    },
  ];

  test.each(coverageCases)("$name", ({ file: fileName, build, verify }) => {
    const ledger = build();
    const target = fileName === null ? path.join(mkdtempSync(path.join(os.tmpdir(), "execution-ledgers-read-window-")), "missing.jsonl") : scratchLedger(fileName, ledger);
    if (fileName === null) roots.push(path.dirname(target));
    verify(readLedgerBytes(target), target, ledger);
  });
});

describe("workflow note navigation", () => {
  test("workflow.note has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.id === "workflow.note").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("workflow.note leaves CLI leafSeat unstamped (deliberate CLI/MCP split)", async () => {
    const note = getCommandDefinitions().find((definition) => definition.id === "workflow.note");
    expect(note).toBeDefined();
    if (note === undefined) return;
    const result = await note.execute(
      { workflow: "wf-leaf-note", id: "note-1", text: "blocked", harness: "/tmp/mstar-missing-leaf-note-harness" },
      { ...context(process.cwd(), "leaf-session-1"), leafSeat: true },
    );
    expect(result.code).not.toBe("coordination.leaf-seat");
  });
});

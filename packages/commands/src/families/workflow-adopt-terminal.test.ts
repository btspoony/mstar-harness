import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readDeclaredNodeFloor, initializeStore, openStore } from "@mstar-harness/engine/kernel";
import type { StoreDb } from "@mstar-harness/engine/kernel";
import { readExecutionState } from "@mstar-harness/engine/workflow";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { activationAttestationDocumentSchema } from "../activation-attestation.js";
import { executeCommand } from "../definitions.js";
import { shellWord } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

/** Injected current runtime for a `node` consumer: at/above the declared floor. */
const atOrAboveRuntime = (() => {
  const floor = readDeclaredNodeFloor() ?? "0.0.0";
  return `${Number.parseInt(floor.split(".")[0]!, 10) + 1}.0.0`;
})();

const roots: string[] = [];
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

async function fixture(active = true): Promise<{ root: string; harness: string }> {
  const root = mkdtempSync(join(tmpdir(), "mstar-adopt-terminal-command-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const initial = await initializeStore({ harnessDir: harness });
  initial.close();
  const initialized = await readExecutionState({ harnessDir: harness });
  expect(initialized.token).toBeDefined();
  const writer = await openStore({ harnessDir: harness }, "write");
  try {
    if (!active) writer.db.prepare("update execution_meta set authority_state = 'legacy' where id = 1").run();
    writer.db.prepare(
      "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
    ).run("wf-command", JSON.stringify({
      id: "wf-command", schema_version: 1, type: "plan", status: "stopped",
      started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
      updated_at: "2026-10-01T01:00:00.000Z", stop_reason: "fixture terminal stop",
    }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
  } finally { writer.close(); }
  return { root, harness };
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: join(cwd, ".mstar"), sessionId: "caller-session",
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("not available in this test"); },
      async openBrowser() { throw new Error("not available in this test"); },
    },
  };
}
test("adoption attestation read refusals retain distinct POSIX codes", async () => {
  const { root, harness } = await fixture();
  const input = { workflow: "wf-command", harness, reason: "read failure", expect: "1" };
  const missing = await executeCommand("workflow.adopt-terminal", {
    ...input, attestation: join(root, "missing-attestation.json"),
  }, invocation(root));
  const directory = await executeCommand("workflow.adopt-terminal", {
    ...input, attestation: harness,
  }, invocation(root));
  expect(missing).toMatchObject({ status: "refused", code: "ENOENT" });
  expect(directory).toMatchObject({ status: "refused", code: "EISDIR" });
});
function expectAdoptionRefusal(result: CommandEnvelope, firstLine: string, recovery: string): void {
  if (result.status !== "refused") throw new Error(`expected refusal, received ${result.status}`);
  // A refusal with a lawful continuation appends its Next line; the message body
  // and recovery are what this contract pins.
  // see packages/commands/src/envelope.ts (refusalSuffix)
  expect(result.message).toBe(
    [`${firstLine}`, "Help: mstar workflow adopt-terminal --help", `Recovery: ${recovery}`,
      ...(result.next === undefined ? [] : [`Next: ${result.next.map((argv) => argv.map(shellWord).join(" ")).join("\n  ")}`])].join("\n"),
  );
  expect(result.details).toMatchObject({
    helpRoute: "mstar workflow adopt-terminal --help",
    recovery,
  });
}

/**
 * Command envelope `data` is validated at this boundary instead of cast, so the
 * terminal-state reads below come from parsed data. The schema mirrors the
 * advertised `status.validate` shape: a closed lifecycle lives inside
 * `authority` as an identity row. Fields a row no longer publishes stay
 * DECLARED, so the exact pins below fail if a command surface serves one again.
 */
const terminalRowSchema = z.object({
  id: z.string(), status: z.enum(["completed", "stopped", "failed"]), revision: z.number(),
  token: z.string().optional(), actor_session_id: z.string().optional(), reason: z.string().optional(),
  lifecycle_adopted_at: z.string().optional(), adopt_reason: z.string().optional(), operation_id: z.string().optional(),
  warnings: z.array(z.object({
    code: z.literal("recovery.holder-live"), holder: z.string(), epoch: z.number(),
    observed_state: z.literal("active"), attested_at: z.string(),
  })).optional(),
  plans: z.array(z.object({ id: z.string(), file: z.string(), status: z.string() })).optional(),
});
const terminalStateSchema = z.object({
  authority: z.object({
    terminalUnregistered: z.array(terminalRowSchema).optional(),
    terminalAdoptions: z.array(terminalRowSchema).optional(),
  }),
});
const adoptionReceiptSchema = z.object({ replayed: z.boolean() }).passthrough();
/**
 * The committed/replayed settlement receipt, validated at this boundary before
 * it is read or compared: the asserted fields are checked and every other
 * envelope key is preserved, so the comparison below is against the actual
 * applied data rather than a fabricated partial shape.
 */
const settlementReceiptSchema = z.object({
  replayed: z.boolean(),
  recovery: z.object({
    outcome: z.string(),
    applied: z.array(z.string()),
    resolvedFrom: z.array(z.object({ path: z.string(), source: z.string() })),
  }).passthrough().optional(),
}).passthrough();
function terminalState(data: unknown): {
  terminalUnregistered: z.infer<typeof terminalRowSchema>[];
  terminalAdoptions: z.infer<typeof terminalRowSchema>[];
} {
  const parsed = terminalStateSchema.parse(data);
  return { terminalUnregistered: parsed.authority.terminalUnregistered ?? [], terminalAdoptions: parsed.authority.terminalAdoptions ?? [] };
}
/** One `select count(*) as n` row, parsed rather than asserted. */
function countRow(row: unknown): number {
  return z.object({ n: z.number() }).parse(row).n;
}
/** The store's current authority epoch, parsed from its `store_meta` row. */
function authorityEpoch(db: StoreDb): number {
  return z.object({ authority_epoch: z.number() })
    .parse(db.prepare("select authority_epoch from store_meta where id = 1").get()).authority_epoch;
}
async function withWriter(harness: string, action: (db: StoreDb) => void): Promise<void> {
  const writer = await openStore({ harnessDir: harness }, "write");
  try { action(writer.db); }
  finally { writer.close(); }
}

/** Plants one ACTIVE current-epoch coordinator holder row for the fixture workflow. */
async function withActiveHolder(harness: string, sessionId: string): Promise<void> {
  await withWriter(harness, (db) => {
    const epoch = authorityEpoch(db);
    db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
      .run("wf-command", sessionId, epoch, "2026-10-01T00:00:00.000Z");
  });
}

/**
 * The genuine operator/consumer/stop facts of the fixture (declared
 * preconditions, not facts inferred from any refusal), shaped as the raw
 * document the FILE transport reads. Consumers that must consume the emitted
 * proof contract build this document and validate it against the published
 * JSON schema before writing it.
 */
function attestationDocument(stoppedSessionIds: readonly string[]): Record<string, unknown> {
  return {
    version: 1,
    attestedAt: "2026-10-08T00:00:00.000Z",
    operator: { actor: "recovery-operator", authorizationRef: "operator-authorization-fixture" },
    consumers: [{
      entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
      runtime: "node", runtimeVersion: atOrAboveRuntime, version: "0.0.0-synthetic", current: true, disposition: "reloaded",
    }],
    stoppedSessions: stoppedSessionIds.map((sessionId) => ({ sessionId, host: "fixture-host", state: "stopped" })),
  };
}

/**
 * The operator stop document the transport reads, validated through the shared
 * structural contract before it is written.
 */
function writeAttestation(root: string, stoppedSessionIds: readonly string[], overrides: Record<string, unknown> = {}): string {
  const document = activationAttestationDocumentSchema.parse({ ...attestationDocument(stoppedSessionIds), ...overrides });
  const path = join(root, "attestation.json");
  writeFileSync(path, JSON.stringify(document, null, 2));
  return path;
}

test("workflow adopt-terminal publishes revision source, replays, and reports adopted terminal state", async () => {
  const { root, harness } = await fixture();
  const input = { workflow: "wf-command", harness, expect: "1", operation: "command-adopt-1", reason: "close imported terminal header" };
  const before = await executeCommand("status.validate", {}, invocation(root));
  expect(before.status).toBe("ok");
  if (before.status === "ok") {
    const beforeState = terminalState(before.data);
    expect(beforeState.terminalUnregistered).toEqual([{ id: "wf-command", status: "stopped", revision: 1 }]);
    expect(beforeState.terminalAdoptions).toEqual([]);
  }
  const first = await executeCommand("workflow.adopt-terminal", input, invocation(root));
  expect(first).toMatchObject({ status: "ok" });
  const replay = await executeCommand("workflow.adopt-terminal", input, invocation(root));
  expect(replay.status).toBe("ok");
  if (replay.status === "ok") expect(adoptionReceiptSchema.parse(replay.data).replayed).toBe(true);

  const status = await executeCommand("status.validate", {}, invocation(root));
  expect(status.status).toBe("ok");
  if (status.status === "ok") {
    expect(terminalState(status.data).terminalAdoptions)
      .toEqual([{ id: "wf-command", status: "stopped", revision: 2 }]);
  }
  const schema = await executeCommand("schema", { command: "workflow.adopt-terminal" }, invocation(root));
  const descriptorSchema = z.object({
    id: z.string(),
    requirements: z.array(z.object({ name: z.string(), route: z.string() })),
    payloadSchemas: z.record(z.string(), z.unknown()),
  });
  const selectionSchema = z.object({ kind: z.literal("command"), descriptor: descriptorSchema });
  if (schema.status !== "ok") throw new Error("expected the public workflow.adopt-terminal schema descriptor");
  const descriptor = selectionSchema.parse(schema.data).descriptor;
  expect(descriptor.id).toBe("workflow.adopt-terminal");
  expect(descriptor.payloadSchemas.adoptionAttestation).toBeDefined();
});

test("fresh adoption operation against listed adopted revision gets the exact already-adopted refusal", async () => {
  const { root, harness } = await fixture();
  const original = { workflow: "wf-command", harness, expect: "1", operation: "already-adopted-original", reason: "adopt fixture" };
  const first = await executeCommand("workflow.adopt-terminal", original, invocation(root));
  expect(first.status).toBe("ok");
  const replay = await executeCommand("workflow.adopt-terminal", original, invocation(root));
  expect(replay.status).toBe("ok");
  if (replay.status === "ok") expect(adoptionReceiptSchema.parse(replay.data).replayed).toBe(true);

  const read = await executeCommand("status.validate", {}, invocation(root));
  expect(read.status).toBe("ok");
  if (read.status !== "ok") throw new Error("expected status validate success");
  const adopted = terminalState(read.data).terminalAdoptions.find((entry) => entry.id === "wf-command");
  expect(adopted).toBeDefined();
  if (adopted === undefined) throw new Error("expected the listed adoption revision");
  const refused = await executeCommand("workflow.adopt-terminal", {
    ...original, expect: String(adopted.revision), operation: "already-adopted-fresh-operation",
  }, invocation(root));
  expectAdoptionRefusal(
    refused,
    "[execution.adoption-refused] workflow wf-command already has a terminal-adoption record; read status validate and use the recorded result",
    `Read \`mstar status validate --harness ${harness}\`; the existing terminal-adoption record is already the close receipt, so no further adoption is needed.`,
  );
  const after = await executeCommand("status.validate", {}, invocation(root));
  expect(after.status).toBe("ok");
  if (after.status === "ok") {
    expect(terminalState(after.data).terminalAdoptions)
      .toContainEqual(expect.objectContaining({ id: "wf-command", revision: adopted.revision }));
  }
});

test("legacy authority refusal names the supported status recovery", async () => {
  const { root, harness } = await fixture(false);
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-inactive", reason: "inactive authority",
  }, invocation(root));
  expectAdoptionRefusal(
    refused,
    "[execution.not-active] the execution authority is legacy; terminal adoption requires an active authority. " +
      "Execution state is never imported: recover work items from Git and collaboration, then initialize a fresh " +
      "execution store (`mstar harness scaffold` then `mstar store init`); a store written by another build is " +
      "refused, never upgraded.",
    `mstar status validate --harness ${harness}.`,
  );
});
test("a valid explicit revision reaches the engine while an explicit stale CAS is engine-rejected without mutation", async () => {
  const { root, harness } = await fixture();
  // A normal explicit positive revision is admitted by the command and reaches
  // the engine, which records the adoption on the addressed header.
  const before = await executeCommand("status.validate", {}, invocation(root));
  expect(before.status).toBe("ok");
  if (before.status === "ok") {
    expect(terminalState(before.data).terminalUnregistered)
      .toEqual([{ id: "wf-command", status: "stopped", revision: 1 }]);
  }
  const admitted = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "command-adopt-explicit", reason: "explicit revision",
  }, invocation(root));
  expect(admitted).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  const afterAdoption = await executeCommand("status.validate", {}, invocation(root));
  expect(afterAdoption.status).toBe("ok");
  if (afterAdoption.status === "ok") {
    expect(terminalState(afterAdoption.data).terminalAdoptions)
      .toMatchObject([{ id: "wf-command", revision: 2 }]);
  }

  // A stale explicit revision is refused by the engine's CAS before any write:
  // the header and the recorded adoption are unchanged afterwards.
  const stale = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "command-adopt-stale", reason: "stale header",
  }, invocation(root));
  expect(stale).toMatchObject({ status: "refused", code: "execution.header-revision-conflict", exitCode: 1 });
  expectAdoptionRefusal(
    stale,
    "[execution.header-revision-conflict] workflow wf-command header revision is 2, not expected revision 1; re-read status validate and retry with its listed revision",
    `Run \`mstar status validate --harness ${harness}\` and retry with its current header revision, or omit --expect to derive the current revision inside the guarded transaction.`,
  );
  const afterStale = await executeCommand("status.validate", {}, invocation(root));
  expect(afterStale).toEqual(afterAdoption);
  await withWriter(harness, (db) => {
    expect(db.prepare("select revision from execution_workflows where workflow_id = ?").get("wf-command"))
      .toEqual({ revision: 2 });
    expect(countRow(db.prepare("select count(*) as n from execution_operations where operation_id = ?").get("command-adopt-stale"))).toBe(0);
  });
});
test("registered-row refusal advertises the existing close path", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => {
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
      .run(JSON.stringify({
        id: "wf-command", schema_version: 1, type: "plan", status: "completed",
        started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
        updated_at: "2026-10-01T01:00:00.000Z",
      }), "wf-command");
    db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
      .run("wf-command", JSON.stringify({ id: "wf-command", type: "plan", started_at: "2026-10-01T00:00:00.000Z", dir: "workflows/wf-command" }));
    const epoch = authorityEpoch(db);
    db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
      .run("wf-command", "caller-session", epoch, "2026-10-01T00:00:00.000Z");
  });
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-registered", reason: "already registered",
  }, invocation(root));
  expectAdoptionRefusal(
    refused,
    "[execution.adoption-refused] workflow wf-command is already registered; finish its lifecycle through mstar status workflow-close",
    "Run `mstar status workflow-close --workflow <id> --reason <text>` through the existing registered-workflow close path under the ACTIVE coordinator holder's binding.",
  );
  const close = await executeCommand("status.workflow-close", {
    workflow: "wf-command", harness, reason: "restating existing terminal lifecycle", operation: "registered-close",
  }, invocation(root));
  expect(close.status).toBe("ok");
});

test("uncovered supplied proof publishes targets and the full contract before a file correction and retry", async () => {
  const { root, harness } = await fixture();
  await withActiveHolder(harness, "stranded-holder");
  // Genuine preconditions are the caller identity, selected workflow, reason,
  // and — supplied to withActiveHolder above — the real holder row. The supplied
  // override names another session, so it does not cover the addressed holder:
  // that is the refusal which publishes the correction contract. (Omitting
  // --attestation entirely is the supported default and simply succeeds.)
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, reason: "active holder",
    attestation: writeAttestation(root, ["some-other-session"]),
  }, invocation(root));
  expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused", exitCode: 1 });
  if (refused.status !== "refused") throw new Error("expected the uncovered-proof refusal");
  const details = refused.details;
  if (details === undefined || !("attestationContract" in details) || details.attestationContract === null || typeof details.attestationContract !== "object") {
    throw new Error("the first correction refusal must publish the proof contract");
  }
  // The published contract is consumed: the emitted JSON schema is converted
  // into a real validator and that validator checks the corrected file, so a
  // wrong/empty `required` or a missing document field fails the correction.
  const contractSchema = z.object({
    schema: z.record(z.string(), z.unknown()),
    constraints: z.array(z.object({ path: z.string(), rule: z.string() })).min(1),
  });
  const contract = contractSchema.parse(details.attestationContract);
  // Strip the zod transport annotation (`~standard`) so only the JSON Schema is
  // left; zod's own converter is its declared consumer, so the annotation below
  // supplies its input type rather than asserting a validated shape.
  const emittedJsonSchema: Record<string, unknown> = { ...contract.schema };
  delete emittedJsonSchema["~standard"];
  const jsonSchema = emittedJsonSchema as Parameters<typeof z.fromJSONSchema>[0];
  const emittedValidator = z.fromJSONSchema(jsonSchema);
  // The correction's stop targets come from the refusal, never a hardcoded list.
  if (!("active_holder_sessions" in details)) throw new Error("the refusal must name the addressed ACTIVE holders");
  const targets = z.array(z.string()).min(1).parse(details.active_holder_sessions);
  expect(targets).toEqual(["stranded-holder"]);
  await withWriter(harness, (db) => {
    expect(db.prepare("select state, revision from execution_sessions where session_id = ?").get("stranded-holder"))
      .toEqual({ state: "active", revision: 1 });
    expect(db.prepare("select revision from execution_workflows where workflow_id = ?").get("wf-command"))
      .toEqual({ revision: 1 });
  });

  // One proof file, built from the emitted contract and the refusal's own
  // targets; the operator/consumer facts are the genuine fixture preconditions
  // declared in writeAttestation, not facts invented here. The emitted validator
  // must reject a document missing a required field before the retry succeeds.
  const document = attestationDocument(targets);
  const missingRequired: Record<string, unknown> = { ...document };
  delete missingRequired.version;
  // A document missing an emitted required field must fail the emitted
  // validator, so the correction consumer cannot silently accept a broken
  // published contract.
  expect(emittedValidator.safeParse(missingRequired).success).toBe(false);
  expect(emittedValidator.safeParse(document).success).toBe(true);
  const attestation = join(root, "attestation.json");
  writeFileSync(attestation, JSON.stringify(document, null, 2));
  const applied = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, reason: "active holder", attestation,
  }, invocation(root));
  expect(applied).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  await withWriter(harness, (db) => {
    expect(db.prepare("select state, revision from execution_sessions where session_id = ?").get("stranded-holder"))
      .toEqual({ state: "revoked", revision: 2 });
    expect(db.prepare("select revision from execution_workflows where workflow_id = ?").get("wf-command"))
      .toEqual({ revision: 2 });
    expect(countRow(db.prepare("select count(*) as n from execution_operations").get())).toBe(1);
  });
});

test("workflow adopt-terminal settles the attested ACTIVE holder through the command transport", async () => {
  const { root, harness } = await fixture();
  await withActiveHolder(harness, "stranded-holder");
  const attestation = writeAttestation(root, ["stranded-holder"]);
  const input = {
    workflow: "wf-command", harness, expect: "1", operation: "command-settle-1",
    reason: "settle the stranded holder", attestation,
  };
  const applied = await executeCommand("workflow.adopt-terminal", input, invocation(root));
  expect(applied).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  if (applied.status !== "ok") throw new Error("expected the settled adoption");
  const receipt = settlementReceiptSchema.parse(applied.data);
  expect(receipt.replayed).toBe(false);
  // The transport proof reached the real engine operation: the settlement
  // outcome, the settled target, and the approving operator's provenance are
  // asserted by their own fields. The operator entry is selected by path rather
  // than matching the whole array, so the engine's derived entries
  // (`attestation.attestedAt`) are not pinned to a fixed arity.
  const recovery = receipt.recovery;
  if (recovery === undefined) throw new Error("expected the settlement sidecar on the committed receipt");
  expect(recovery).toMatchObject({
    outcome: "applied",
    applied: ["execution_sessions(wf-command, coordinator, stranded-holder) revoked"],
  });
  expect(recovery.resolvedFrom)
    .toContainEqual({ path: "attestation.operator", source: "recovery-operator (operator-authorization-fixture)" });
  const replay = await executeCommand("workflow.adopt-terminal", input, invocation(root));
  expect(replay).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  expect(applied.data).not.toHaveProperty("operationRecovery");
  if (replay.status !== "ok") throw new Error("expected the settled replay");
  expect(replay.data).not.toHaveProperty("operationRecovery");
  const replayedReceipt = settlementReceiptSchema.parse(replay.data);
  expect(replayedReceipt.replayed).toBe(true);
  // The genuine replay is the applied frame identical modulo the replay flag;
  // both sides are the actual validated envelope data.
  expect({ ...replayedReceipt, replayed: false }).toEqual(receipt);
  await withWriter(harness, (db) => {
    expect(db.prepare("select state, revision from execution_sessions where session_id = ?").get("stranded-holder"))
      .toEqual({ state: "revoked", revision: 2 });
    expect(countRow(db.prepare("select count(*) as n from execution_registry where workflow_id = ?").get("wf-command"))).toBe(0);
    expect(countRow(db.prepare("select count(*) as n from execution_operations where operation_id = ?").get("command-settle-1"))).toBe(1);
  });
});

test("the command transport refuses wrong, malformed and self-settling documents without mutation", async () => {
  const wrongHolder = await fixture();
  await withActiveHolder(wrongHolder.harness, "stranded-holder");
  const wrongProof = writeAttestation(wrongHolder.root, ["foreign-session"]);
  const wrong = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness: wrongHolder.harness, expect: "1", operation: "adopt-wrong", reason: "wrong holder",
    attestation: wrongProof,
  }, invocation(wrongHolder.root));
  expect(wrong).toMatchObject({ status: "refused", code: "execution.adoption-refused" });
  if (wrong.status !== "refused") throw new Error("expected the wrong-holder refusal");
  expect(wrong.details).toMatchObject({
    unattested_sessions: ["stranded-holder"],
    adoption_refusal: "active-session-proof-incomplete",
  });
  await withWriter(wrongHolder.harness, (db) => {
    expect(db.prepare("select state from execution_sessions where session_id = ?").get("stranded-holder"))
      .toEqual({ state: "active" });
  });

  const malformed = await fixture();
  await withActiveHolder(malformed.harness, "stranded-holder");
  const parserSchema = z.object({ parser: z.object({ cause: z.string().min(1), location: z.string().min(1).optional() }) });
  // The synthetic token has the observed identifier shape, so it is the
  // source-operand disclosure class this consumer must exclude on every
  // supported runtime — the runtime quotes that operand in either quote style.
  const synthetic = "F5SYNTH9C41E7D2";
  // Drive one malformed file through the real command and return the refusal
  // plus the same input's own runtime message and published parser cause.
  const driveMalformed = async (name: string, text: string): Promise<{ envelope: CommandEnvelope; actual: string; cause: string }> => {
    const brokenPath = join(malformed.root, `${name}.json`);
    writeFileSync(brokenPath, text);
    const envelope = await executeCommand("workflow.adopt-terminal", {
      workflow: "wf-command", harness: malformed.harness, expect: "1", operation: `adopt-broken-${name}`, reason: "malformed",
      attestation: brokenPath,
    }, invocation(malformed.root));
    expect(envelope).toMatchObject({ status: "refused", code: "workflow.adopt-terminal.attestation-malformed", exitCode: 1 });
    if (envelope.status !== "refused") throw new Error("expected the malformed-document refusal");
    let actual = "";
    try { JSON.parse(text); } catch (error) { actual = error instanceof Error ? error.message : String(error); }
    expect(actual).not.toBe("");
    const { parser } = parserSchema.parse(envelope.details);
    // Location is retained exactly when the runtime parser reports one, never
    // invented when it reports none.
    const actualPosition = actual.match(/\bposition\s+(\d+)\b/i)?.[1];
    const actualLineColumn = actual.match(/\bline\s+(\d+)\s+column\s+(\d+)\b/i);
    const actualLocation = actualPosition !== undefined
      ? `position ${actualPosition}`
      : actualLineColumn === null || actualLineColumn === undefined
        ? undefined
        : `line ${actualLineColumn[1]} column ${actualLineColumn[2]}`;
    expect(parser.location).toBe(actualLocation);
    return { envelope, actual, cause: parser.cause };
  };
  for (const [name, text] of [
    ["identifier", `{"token":${synthetic}}`],
    ["trailing-comma", `{"token":"${synthetic}",}`],
    ["truncated", "{\"version\":1,"],
    ["unexpected-token", "{\"version\":@}"],
  ] as const) {
    const { envelope, actual, cause } = await driveMalformed(name, text);
    // The real leading category fact of this runtime's own message survives the
    // redaction: the published cause begins with the same diagnostic category
    // words (not a generic wrapper, not an empty cause, not a bare non-empty
    // string). The category is read from the runtime message itself, never
    // mirrored from the production sanitizer.
    const actualBase = actual
      .replace(/^(?:JSON Parse error|SyntaxError):\s*/i, "")
      .replace(/\s+in JSON at position \d+.*$/i, "")
      .replace(/\s+at position \d+.*$/i, "")
      .replace(/\s*\(line \d+ column \d+\).*$/i, "");
    const category = (actualBase.match(/^[A-Za-z]+(?:-[A-Za-z]+)*(?:\s+[A-Za-z]+(?:-[A-Za-z]+)*)*/) ?? [""])[0].trim();
    expect(category.length).toBeGreaterThan(0);
    expect(cause.startsWith(category)).toBe(true);
    // The document-derived operand the runtime quotes after an
    // unexpected/unrecognized diagnostic is not published, whichever quote
    // style the runtime used.
    const operand = actual.match(/\b(?:Unexpected token|Unexpected identifier|Unrecognized token)\b\s*(?:'([^']*)'|"([^"]*)")/i)
      ?.slice(1).find((capture): capture is string => capture !== undefined);
    if (operand !== undefined) expect(cause).not.toContain(operand);
    // No source/token/credential excerpt is echoed anywhere in the refusal.
    expect(JSON.stringify(envelope)).not.toContain(synthetic);
  }
  // Expected-delimiter grammar the parser authored is preserved: for a shape
  // whose runtime message is pure expected-delimiter grammar, every
  // single-quoted delimiter it reports survives the redaction.
  {
    const { actual, cause } = await driveMalformed("unterminated", `{"actor":"${synthetic}"`);
    const grammar = actual.match(/'[^']*'/g) ?? [];
    expect(grammar.length).toBeGreaterThan(0);
    for (const span of grammar) expect(cause).toContain(span);
  }
  // A relative document is caller input, not a filesystem read.
  const relative = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness: malformed.harness, expect: "1", operation: "adopt-relative", reason: "relative",
    attestation: "attestation.json",
  }, invocation(malformed.root));
  expect(relative).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

  const selfSettling = await fixture();
  await withActiveHolder(selfSettling.harness, "caller-session");
  const selfProof = writeAttestation(selfSettling.root, ["caller-session"]);
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness: selfSettling.harness, expect: "1", operation: "adopt-self", reason: "self-settlement",
    attestation: selfProof,
  }, invocation(selfSettling.root));
  expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused" });
  if (refused.status !== "refused") throw new Error("expected the self-settlement refusal");
  expect(refused.details).toMatchObject({
    caller_session_id: "caller-session",
    adoption_refusal: "self-settlement",
  });
  for (const probe of [malformed, selfSettling]) {
    await withWriter(probe.harness, (db) => {
      expect(db.prepare("select state from execution_sessions where session_id = ?").get(
        probe === malformed ? "stranded-holder" : "caller-session",
      )).toEqual({ state: "active" });
    });
  }
});

test("a changed proof under a committed operation id is an operation conflict, not a replay", async () => {
  const { root, harness } = await fixture();
  await withActiveHolder(harness, "stranded-holder");
  const committed = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-proof-1", reason: "settled",
    attestation: writeAttestation(root, ["stranded-holder"]),
  }, invocation(root));
  expect(committed.status).toBe("ok");
  const changed = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-proof-1", reason: "settled",
    attestation: writeAttestation(root, ["stranded-holder"], { attestedAt: "2026-10-08T09:00:00.000Z" }),
  }, invocation(root));
  expect(changed).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
  await withWriter(harness, (db) => {
    expect(db.prepare("select state, revision from execution_sessions where session_id = ?").get("stranded-holder"))
      .toEqual({ state: "revoked", revision: 2 });
  });
});


test("an unregistered header that never closed is adopted into a terminal state through the command transport", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify({ id: "wf-command", schema_version: 1, type: "plan", status: "running", started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z" }), "wf-command"));
  // The operator needs no knowledge of how this row got here: registry
  // membership is what makes it adoptable, and the adoption terminalizes it in
  // the same transaction, so the retired "no supported exit exists" answer and
  // its issue-capture dead end must not reappear.
  const adopted = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-running", reason: "close an unregistered header",
  }, invocation(root));
  expect(adopted).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  const status = await executeCommand("status.validate", {}, invocation(root));
  expect(status.status).toBe("ok");
  if (status.status !== "ok") throw new Error("expected status validate success");
  expect(terminalState(status.data).terminalAdoptions)
    .toEqual([{ id: "wf-command", status: "stopped", revision: 2 }]);
  await withWriter(harness, (db) => {
    expect(db.prepare("select json_extract(state_json, '$.status') as status, json_extract(state_json, '$.ended_at') as ended_at from execution_workflows where workflow_id = ?").get("wf-command"))
      .toMatchObject({ status: "stopped", ended_at: expect.any(String) });
  });
});

test("an ACTIVE holder on an unregistered header is settled by the document the adoption GENERATES", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify({ id: "wf-command", schema_version: 1, type: "plan", status: "running", started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z" }), "wf-command"));
  await withActiveHolder(harness, "stranded-holder");
  // No --attestation: the transaction generates the settlement document from
  // the addressed holder row and records it, so no operator-authored file is
  // ever required (I-000297).
  const generated = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-running-holder", reason: "close an unregistered header",
  }, invocation(root));
  expect(generated).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  if (generated.status !== "ok") throw new Error("expected the generated-document adoption");
  const recovery = (generated.data as { recovery?: { resolvedFrom?: readonly { path: string; source: string }[]; applied?: readonly string[] } }).recovery;
  expect(recovery?.applied).toEqual(["execution_sessions(wf-command, coordinator, stranded-holder) revoked"]);
  expect(recovery?.resolvedFrom).toContainEqual({ path: "attestation.stoppedSessions", source: "stranded-holder" });
  await withWriter(harness, (db) => {
    expect(db.prepare("select state, revision from execution_sessions where session_id = ?").get("stranded-holder")).toEqual({ state: "revoked", revision: 2 });
    expect(db.prepare("select json_extract(state_json, '$.status') as status from execution_workflows where workflow_id = ?").get("wf-command")).toEqual({ status: "stopped" });
  });
});

test("a supplied attestation that omits an addressed holder names the generated evidence as its recovery", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify({ id: "wf-command", schema_version: 1, type: "plan", status: "running", started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z" }), "wf-command"));
  await withActiveHolder(harness, "stranded-holder");
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-uncovered-holder", reason: "close an unregistered header",
    attestation: writeAttestation(root, ["some-other-session"]),
  }, invocation(root));
  expect(refused).toMatchObject({ status: "refused", code: "execution.adoption-refused", exitCode: 1 });
  if (refused.status !== "refused") throw new Error("expected the uncovered-proof refusal");
  expect(refused.details).toMatchObject({
    active_holder_sessions: ["stranded-holder"],
    unattested_sessions: ["stranded-holder"],
    adoption_refusal: "active-session-proof-incomplete",
  });
  // The refusal no longer asks for an authored file: it names the generated
  // evidence as the supported default and keeps the supplied-file correction.
  expect(refused.details?.recovery).toContain("GENERATES the settlement document");
  expect(refused.details?.recovery).toContain("Omit --attestation");
  await withWriter(harness, (db) => {
    expect(db.prepare("select state from execution_sessions where session_id = ?").get("stranded-holder")).toEqual({ state: "active" });
  });
});

test("a failed header carrying no recorded stop reason is adopted like any other terminal header", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
    .run(JSON.stringify({ id: "wf-command", schema_version: 1, type: "plan", status: "failed", started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z" }), "wf-command"));
  // The recorded terminal reason has no writer in the engine, so it is not an
  // adoption precondition: the header settles through the ordinary route and
  // the retired dead-end refusal must not reappear.
  const adopted = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-no-reason", reason: "missing provenance",
  }, invocation(root));
  expect(adopted).toMatchObject({ status: "ok", code: "workflow.adopt-terminal.ok", exitCode: 0 });
  const status = await executeCommand("status.validate", {}, invocation(root));
  expect(status.status).toBe("ok");
  if (status.status !== "ok") throw new Error("expected status validate success");
  expect(terminalState(status.data).terminalAdoptions)
    .toEqual([{ id: "wf-command", status: "failed", revision: 2 }]);
});

test("missing-header refusal directs to new registration, not adoption", async () => {
  const { root, harness } = await fixture();
  await withWriter(harness, (db) => db.prepare("delete from execution_workflows where workflow_id = ?").run("wf-command"));
  const refused = await executeCommand("workflow.adopt-terminal", {
    workflow: "wf-command", harness, expect: "1", operation: "adopt-missing", reason: "header absent",
  }, invocation(root));
  expectAdoptionRefusal(
    refused,
    "[execution.adoption-refused] workflow wf-command has no header to adopt; register the workflow through the supported workflow registration route",
    "The missing header cannot be adopted; create/register a new workflow through `mstar workflow register` with a plan document it can read.",
  );
});

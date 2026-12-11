import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { readExecutionState } from "@mstar-harness/engine/workflow";
import { getCommandDefinitions } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";
import { receiptStable } from "./receipt.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const WORKFLOW_ID = "wf-reopen-command";

function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: null, sessionId: "coord-session",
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

/** An ACTIVE store holding one unregistered header in the requested terminal status. */
async function fixture(status: "stopped" | "completed"): Promise<{ root: string; harness: string; attestation: string }> {
  const root = mkdtempSync(join(tmpdir(), "mstar-reopen-command-"));
  roots.push(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const initial = await initializeStore({ harnessDir: harness });
  initial.close();
  const writer = await openStore({ harnessDir: harness }, "write");
  try {
    writer.db.prepare(
      "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
    ).run(WORKFLOW_ID, JSON.stringify({
      id: WORKFLOW_ID, schema_version: 1, type: "plan", status,
      started_at: "2026-10-01T00:00:00.000Z",
      ended_at: "2026-10-01T01:00:00.000Z",
      updated_at: "2026-10-01T01:00:00.000Z",
    }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
  } finally { writer.close(); }
  const attestation = join(root, "reopen-attestation.json");
  // The recovery-scope document: operator + reason are the authorization, so a
  // consumerless attestation with no stopped session is valid.
  writeFileSync(attestation, JSON.stringify({
    version: 1,
    attestedAt: "2026-10-23T00:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "fixture operator decision" },
    stoppedSessions: [],
  }));
  return { root, harness, attestation };
}

describe("workflow.reopen — the public verb on a terminal lifecycle", () => {
  test("returns a stopped lifecycle to running through the derived terminal-token CAS", async () => {
    const { root, harness, attestation } = await fixture("stopped");
    const result = await definition("workflow.resume").execute({
      workflow: WORKFLOW_ID,
      harness,
      reason: "resume the stopped lifecycle under the operator's authorization",
      operation: "op-reopen-stopped",
    }, invocation(root));
    expect(result).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    // `--expect` was omitted: the command read the retained terminal token and
    // passed it explicitly, so the committed state is the CAS-guarded one.
    const state = await readExecutionState({ harnessDir: harness });
    expect(state.data.workflows.map((entry) => entry.state.status)).toEqual(["running"]);
    expect(state.data.terminalUnregistered).toBeUndefined();
  });

  test("a completed lifecycle refuses with the named code and leaves the header untouched", async () => {
    const { root, harness, attestation } = await fixture("completed");
    const result = await definition("workflow.resume").execute({
      workflow: WORKFLOW_ID, harness, reason: "reopen a completed lifecycle", operation: "op-completed-refusal",
    }, invocation(root));
    expect(result).toMatchObject({ status: "refused", code: "workflow.resume-completed", exitCode: 1 });
    // A completed lifecycle continues at a new registration that restates its
    // route's required anchors, so the continuation is the whole executable argv.
    // see packages/commands/src/replacement-registration.ts
    const next = result.next?.[0] ?? [];
    expect(next.slice(0, 3)).toEqual(["mstar", "plan", "run"]);
    expect(next).toEqual(expect.arrayContaining(["--plan-file", "<absolute-plan.md>", "--harness"]));
    expect(result.message).toContain("mstar plan run --plan-file <absolute-plan.md>");
    const state = await readExecutionState({ harnessDir: harness });
    expect(state.data.workflows).toEqual([]);
    expect(state.data.terminalUnregistered?.map((entry) => [entry.id, entry.status]))
      .toEqual([[WORKFLOW_ID, "completed"]]);
  });

  test("an identical retry with no --expect replays the committed reopen", async () => {
    const { root, harness, attestation } = await fixture("stopped");
    const request = {
      workflow: WORKFLOW_ID,
      harness,
      reason: "resume the stopped lifecycle under the operator's authorization",
      operation: "op-reopen-retry",
    };
    const first = await definition("workflow.resume").execute(request, invocation(root));
    expect(first).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    const committed = await readExecutionState({ harnessDir: harness });
    // The caller omitted --expect both times: the engine, not the command,
    // resolves the terminal revision, so the fingerprint is unchanged and the
    // revision the first call advanced cannot turn the retry into a conflict.
    const retry = await definition("workflow.resume").execute(request, invocation(root));
    expect(retry).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    expect(JSON.stringify(retry.data)).toContain('"replayed\":true');
    // The served replay reproduces the committed receipt, not merely exit 0.
    // The successor serves a slim replay receipt carrying the same operation
    // and reason rather than the first call's full transition body.
    const replayText = JSON.stringify(retry.data);
    expect(replayText).toContain("op-reopen-retry");
    expect(replayText).toContain("resume the stopped lifecycle under the operator\'s authorization");
    expect(await readExecutionState({ harnessDir: harness })).toEqual(committed);
  });

  test("reason is required, and an attestation belongs to --recover rather than an ordinary reopen", async () => {
    const { root, harness } = await fixture("stopped");
    // An ordinary reopen takes no operator document: the reason is the whole
    // authorization fact, and the call succeeds without one.
    const reopened = await definition("workflow.resume").execute({
      workflow: WORKFLOW_ID, harness, reason: "no operator document supplied", operation: "op-reopen-no-doc",
    }, invocation(root));
    expect(reopened).toMatchObject({ status: "ok", code: "workflow.resume.ok", exitCode: 0 });
    // The attesting document is a `--recover` input; claiming it here is refused
    // with the recovery that names the owning mode.
    const wrongMode = await fixture("stopped");
    const withAttestation = await definition("workflow.resume").execute({
      workflow: WORKFLOW_ID, harness: wrongMode.harness, reason: "attestation without recover",
      attestation: wrongMode.attestation, operation: "op-reopen-wrong-mode",
    }, invocation(wrongMode.root));
    expect(withAttestation).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (withAttestation.status !== "usage") throw new Error("expected a usage refusal");
    expect(withAttestation.message).toContain("--recover");
    // `reason` is still the one required authorization fact.
    const stoppedAgain = await fixture("stopped");
    const missingReason = await definition("workflow.resume").execute({
      workflow: WORKFLOW_ID, harness: stoppedAgain.harness, operation: "op-reopen-no-reason",
    }, invocation(stoppedAgain.root));
    expect(missingReason).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });
});

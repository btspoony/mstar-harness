import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { z } from "zod";
import type { InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

let uncodedFlag = false;
let probeInstalled = false;
// see packages/commands/package.json — mock.module replaces the module for the
// whole runner process; the suite isolates that with one registry per file
// (`bun test --parallel`), so the probe stays installed for this file only and
// `mock.restore()` is not used: it does not undo a module replacement.
afterEach(() => { uncodedFlag = false; });

/**
 * The families' own failure adapters call these engine functions; a delegating
 * probe lets one flag make the call throw an uncoded Error inside `execute`,
 * after admission and before the command's own envelope is built. The import is
 * dynamic because `mock.module` must be registered at runtime against the
 * already-loaded engine namespace (a static import cannot be replaced).
 * see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
 */
const PROBED: Record<string, readonly string[]> = {
  "@mstar-harness/engine/application": ["ensureCollaborationAuthority"],
  "@mstar-harness/engine/application/issue": ["listIssues"],
  "@mstar-harness/engine/collaboration": ["findingsCleanupGate", "readPendingIntents"],
  "@mstar-harness/engine/kernel": ["readRepoLinearBinding", "resolveProcessHarnessDir"],
  "@mstar-harness/engine/review-qc": ["prReviewSeatPrompt", "validateQcReport"],
  "@mstar-harness/engine/workflow": ["readExecutionAuthority", "readExecutionState"],
};

async function installUncodedProbe(): Promise<void> {
  if (probeInstalled) return;
  for (const [specifier, names] of Object.entries(PROBED)) {
    const engine: Record<string, (...args: never[]) => unknown> = await import(specifier);
    const wrapped = Object.fromEntries(names.map((name) => {
      const original = engine[name]!;
      return [name, (...args: never[]) => {
        if (uncodedFlag) throw new Error("boom");
        return original(...args);
      }];
    }));
    mock.module(specifier, () => ({ ...engine, ...wrapped }));
  }
  probeInstalled = true;
}

function fixture(): { root: string; harness: string; ctx: InvocationContext } {
  const root = mkdtempSync(path.join(tmpdir(), "uncoded-family-"));
  roots.push(root);
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const ctx: InvocationContext = {
    cwd: root, controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("no spawn"); },
      async startDashboard() { throw new Error("no dashboard"); },
      async startView() { throw new Error("no viewer"); },
      async openBrowser() { throw new Error("no browser"); },
    },
  };
  return { root, harness, ctx };
}

const facts = { category: "internal", cause: "command.internal", commitState: "unknown", retryable: false } as const;
const cancelled = { category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false } as const;

async function run(id: string, input: Record<string, unknown>): Promise<{ uncoded: unknown; aborted: unknown }> {
  const { harness, ctx } = fixture();
  await installUncodedProbe();
  uncodedFlag = true;
  try {
    const definition = getCommandDefinitions().find((entry) => entry.id === id);
    const declaresHarness = definition?.input instanceof z.ZodObject && Object.hasOwn(definition.input.shape, "harness");
    const withRoot = declaresHarness ? { ...input, harness } : input;
    const uncoded = await executeCommand(id, withRoot, ctx);
    const aborted = await executeCommand(id, withRoot, { ...ctx, signal: AbortSignal.abort() });
    return { uncoded, aborted };
  } finally {
    uncodedFlag = false;
  }
}

describe("uncoded throws reach the shared classifier from each family", () => {
  test("issue.list publishes the failure facts", async () => {
    const { uncoded, aborted } = await run("issue.list", {});
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect((uncoded as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
    // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("store.collaboration.bind publishes the failure facts", async () => {
    const { uncoded, aborted } = await run("store.collaboration.bind", { provider: "linear", remoteProject: "proj", operation: "00000000-0000-4000-8000-000000000001" });
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("plan.findings-cleanup publishes the failure facts", async () => {
    const { uncoded, aborted } = await run("plan.findings-cleanup", { planId: "plan-uncoded" });
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("store.init publishes the failure facts", async () => {
    const { uncoded, aborted } = await run("store.init", {});
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("store.collaboration.remote.outbox-pending publishes the failure facts", async () => {
    const { uncoded, aborted } = await run("store.collaboration.remote.outbox-pending", {});
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("pr.merge-gate publishes the failure facts", async () => {
    // The provider adapter spawns; this fixture's spawn throws an uncoded Error.
    // see packages/commands/src/families/pr.ts (merge-gate catch)
    const { uncoded, aborted } = await run("pr.merge-gate", { pr: "1" });
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("review.seat-prompt publishes the failure facts", async () => {
    const { ctx } = fixture();
    await installUncodedProbe();
    uncodedFlag = true;
    let uncoded;
    let aborted;
    try {
      uncoded = await executeCommand("review.seat-prompt", { stage: "1", domain: "review", seat: "one" }, ctx);
      aborted = await executeCommand("review.seat-prompt", { stage: "1", domain: "review", seat: "one" }, { ...ctx, signal: AbortSignal.abort() });
    } finally {
      uncodedFlag = false;
    }
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("a missing validation report keeps its expected refusal; an injected unexpected throw classifies", async () => {
    // Expected input conditions are the family's own refusal, not command.internal.
    // see packages/commands/src/families/validation.ts (ValidationInputError)
    const missing = await executeCommand("review.validate-qc-report", { reportFile: "/tmp/mstar-uncoded-missing-report.md" }, fixture().ctx);
    expect(missing).toMatchObject({
      status: "refused", code: "review.validate-qc-report.refused", exitCode: 1,
      message: expect.stringContaining("report file not found"),
      details: { recovery: expect.stringContaining("mstar schema") },
    });
    // A genuinely unexpected uncoded throw classifies, in both abort shapes.
    // see packages/commands/src/families/validation.ts (execute catch)
    const { uncoded, aborted } = await (async () => {
      const { root, ctx } = fixture();
      const report = path.join(root, "report.md");
      writeFileSync(report, "# report\n");
      await installUncodedProbe();
      uncodedFlag = true;
      try {
        return {
          uncoded: await executeCommand("review.validate-qc-report", { reportFile: report }, ctx),
          aborted: await executeCommand("review.validate-qc-report", { reportFile: report }, { ...ctx, signal: AbortSignal.abort() }),
        };
      } finally {
        uncodedFlag = false;
      }
    })();
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("issue-sync.pending publishes the failure facts", async () => {
    const { root, harness, ctx } = fixture();
    writeFileSync(path.join(root, ".mstarc"), "[linear]\nenabled = true\nworkspace = \"w\"\nteam = \"t\"\n");
    await installUncodedProbe();
    uncodedFlag = true;
    let uncoded;
    let aborted;
    try {
      uncoded = await executeCommand("issue-sync.pending", { harness }, ctx);
      aborted = await executeCommand("issue-sync.pending", { harness }, { ...ctx, signal: AbortSignal.abort() });
    } finally {
      uncodedFlag = false;
    }
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
  });

  test("dashboard classifies an uncoded start failure; its abort pre-check stays a known coded refusal", async () => {
    const { root, harness, ctx } = fixture();
    await installUncodedProbe();
    const uncoded = await executeCommand("dashboard", { harness, port: 39117 }, ctx);
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect((uncoded as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
    // The route's explicit pre-check answers an already-aborted signal before any work.
    // see packages/commands/src/families/dashboard.ts (execute)
    // see packages/commands/src/families/dashboard.ts (execute)
    const aborted = await executeCommand("dashboard", { harness, port: 39117 }, { ...ctx, signal: AbortSignal.abort() });
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", message: "cancelled" });
    expect(root).toBeTruthy();
  });

  test("workflow.resume publishes the failure facts and cancels with carried commit state", async () => {
    const { uncoded, aborted } = await run("workflow.resume", { workflow: "wf-uncoded" });
    // see packages/commands/src/families/execution-entries.ts (workflow.resume root)
    expect(uncoded).toMatchObject({ status: "error", code: "command.internal", ...facts });
    expect((uncoded as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
    expect(aborted).toMatchObject({ status: "error", code: "command.cancelled", ...cancelled, message: "cancelled" });
    expect((aborted as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

});

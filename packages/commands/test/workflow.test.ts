import { afterAll, describe, expect, test } from "bun:test";
import { ensureCollaborationAuthority, initializeStore, openStore } from "@mstar-harness/engine";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand } from "../src/definitions.js";
import { refusalMessageBody } from "../src/envelope.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function context(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    sessionId: "coord-session",
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 0, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("unused in workflow envelope tests"); },
      async openBrowser() { throw new Error("unused in workflow envelope tests"); },
    },
  };
}

/** A temp harness holding one ACTIVE store and the plan document registration resolves. */
async function harness(): Promise<{ root: string; harness: string }> {
  const root = mkdtempSync(join(tmpdir(), "workflow-envelope-"));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "plans"), { recursive: true });
  writeFileSync(join(harnessDir, "plans", "plan-envelope.md"), planFrontMatter("plan-envelope", "# Envelope plan\n"));
  (await initializeStore({ harnessDir })).close();
  await ensureCollaborationAuthority({ harnessDir });
  return { root, harness: harnessDir };
}

function nextOf(envelope: CommandEnvelope<unknown>): string[][] {
  if (envelope.next === undefined) throw new Error(`envelope carries no next: ${JSON.stringify(envelope)}`);
  return envelope.next;
}

describe("workflow envelopes carry next", () => {
  test("workflow.register ok names the bind as its first next", async () => {
    const { root, harness: harnessDir } = await harness();
    const registered = await executeCommand("workflow.register", {
      workflow: "wf-envelope",
      planId: "plan-envelope",
      planTitle: "Envelope plan",
      planFile: "plans/plan-envelope.md",
      deliveryKind: "development",
      branchBase: "main",
      branchWork: "feature/envelope",
      branchTarget: "main",
      harness: harnessDir,
    }, context(root));
    expect(registered).toMatchObject({ status: "ok", code: "workflow.register.ok" });
    expect(nextOf(registered)[0]?.slice(0, 3)).toEqual(["mstar", "plan", "bind"]);
    expect(nextOf(registered)[0]).toContain("wf-envelope");
  });

  test("a refused workflow envelope carries next and ends its message with the block", async () => {
    const { root, harness: harnessDir } = await harness();
    const writer = await openStore({ harnessDir }, "write");
    try {
      writer.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
      ).run("wf-closed", JSON.stringify({
        id: "wf-closed", schema_version: 1, type: "plan", status: "completed",
        started_at: "2026-10-01T00:00:00.000Z",
        ended_at: "2026-10-01T01:00:00.000Z",
        updated_at: "2026-10-01T01:00:00.000Z",
      }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
    } finally { writer.close(); }
    const refused = await executeCommand("workflow.reopen", {
      workflow: "wf-closed",
      harness: harnessDir,
      reason: "reopen a closed lifecycle",
    }, context(root));
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-completed" });
    // A completed lifecycle is superseded, never reopened.
    expect(nextOf(refused)[0]?.slice(0, 2)).toEqual(["mstar", "workflow"]);
    expect(refused.message).toContain("\nNext: mstar workflow register");
    expect(refused.message.trimEnd().split("\n").at(-1)).toContain("mstar workflow register");

    // Repeatability: the same input yields the same next.
    const again = await executeCommand("workflow.reopen", {
      workflow: "wf-closed",
      harness: harnessDir,
      reason: "reopen a closed lifecycle",
    }, context(root));
    expect(again.next).toEqual(refused.next);

    // A re-publishing surface (the MCP rebuild) strips the whole suffix and
    // republishes it, so the Next block must be part of that one suffix.
    const details = refused.details ?? {};
    expect(refusalMessageBody(refused.message, String(details.helpRoute), String(details.recovery), refused.next))
      .not.toContain("Next:");
  });
});

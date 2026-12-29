import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { captureIssue, closeIssue } from "@mstar-harness/engine/application/issue";
import {
  initializeCollaborationStore,
  resolveCollaborationLocation,
  writeCollaborationBinding,
} from "@mstar-harness/engine/kernel";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";
let previousCollaborationHome: string | undefined;

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-planboard-commands-")));
  tempDirs.push(tempRoot);
  previousCollaborationHome = process.env.MSTAR_COLLABORATION_HOME;
  process.env.MSTAR_COLLABORATION_HOME = path.join(tempRoot, "collab-home");
});

afterEach(() => {
  if (previousCollaborationHome === undefined) delete process.env.MSTAR_COLLABORATION_HOME;
  else process.env.MSTAR_COLLABORATION_HOME = previousCollaborationHome;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("planboard commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function okData<T>(envelope: CommandEnvelope): T {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status} ${envelope.code}: ${envelope.message ?? ""}`);
  return envelope.data as T;
}

async function liveCollaborationHarness(name: string): Promise<{ harnessDir: string; checkoutRoot: string }> {
  const checkoutRoot = path.join(tempRoot, name);
  mkdirSync(checkoutRoot, { recursive: true });
  const origin = `https://github.com/acme/${name}.git`;
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", origin], { cwd: checkoutRoot });
  execFileSync("git", ["config", `url.${checkoutRoot}.insteadOf`, origin], { cwd: checkoutRoot });
  writeFileSync(path.join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = path.join(checkoutRoot, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context = { harnessDir };
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
  return { harnessDir, checkoutRoot };
}

describe("planboard commands", () => {
  test("planboard commands reject malformed input with command.invalid-input", async () => {
    const ctx = invocation(tempRoot);
    expect(await executeCommand("planboard.add", {}, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(await executeCommand("planboard.done", {}, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input" });
  });
  test("planboard add auto-initializes the board and accepts a quick candidate", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    const added = okData<{ path: string; created: boolean; entry: string }>(
      await executeCommand("planboard.add", { text: "quick note", harness }, ctx),
    );
    expect(added.created).toBe(true);
    expect(added.entry).toBe("- ? quick note");
    const boardPath = path.join(harness, "planboard.md");
    expect(existsSync(boardPath)).toBe(true);
    expect(readFileSync(boardPath, "utf8")).toContain("review_after:");
    expect(readFileSync(boardPath, "utf8")).toContain("## Candidates");

    const shown = okData<{ candidates: Array<{ candidate: string; evidence: string | null }>; findings: unknown[] }>(
      await executeCommand("planboard.show", { harness }, ctx),
    );
    expect(shown.candidates).toMatchObject([{ candidate: "quick note", evidence: null }]);
    expect(shown.candidates[0]!.line).toBeGreaterThan(0);
    expect(shown.findings).toEqual([]);

    const withEvidence = okData<{ entry: string }>(
      await executeCommand("planboard.add", { text: "tracked note", evidence: "docs/specs/example.md", harness }, ctx),
    );
    expect(withEvidence.entry).toBe("- ? tracked note \u2014 docs/specs/example.md");
  });

  test("planboard done removes one entry and refuses an ambiguous selector", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("planboard.add", { text: "shared keyword alpha", harness }, ctx));
    okData(await executeCommand("planboard.add", { text: "shared keyword beta", harness }, ctx));
    const ambiguous = await executeCommand("planboard.done", { selector: "shared keyword", harness }, ctx);
    expect(ambiguous).toMatchObject({ status: "refused", code: "planboard.ambiguous-selector" });
    if (ambiguous.status === "refused") {
      expect((ambiguous.details?.matches as unknown[]).length).toBe(2);
    }
    const removed = okData<{ removed: { line: number; text: string }; remaining: number }>(
      await executeCommand("planboard.done", { selector: "alpha", harness }, ctx),
    );
    expect(removed.removed.text).toContain("shared keyword alpha");
    expect(removed.remaining).toBe(1);
    expect(readFileSync(path.join(harness, "planboard.md"), "utf8")).not.toContain("shared keyword alpha");
  });

  test("planboard prune removes stale and missing entries with dry-run support", async () => {
    const { harnessDir } = await liveCollaborationHarness("prune-fixture");
    const ctx = invocation(tempRoot);
    const context = { harnessDir };
    const captured = await captureIssue(context, {
      title: "Stale fixture issue",
      kind: "bug",
      severity: "medium",
      impact: "the board points at a closed issue",
      acceptance: "the board drops it",
      sourceIdentity: "guides/implementation-notes.md",
      rootCauseKey: "prune-stale",
      acceptanceKey: "prune-stale-accepted",
      occurrenceKey: "prune-stale-run",
      sourceKind: "qc",
      location: "packages/engine/src/planboard.ts:1",
      observedBehavior: "a stale pointer",
      evidence: ["planboard fixture"],
      discoveredAt: "2026-09-18T10:00:00.000Z",
    }, { operationId: "prune-capture", actor: "pm" });
    await closeIssue(context, captured.issueId, "resolved", {
      reason: "done",
      references: ["qa.md"],
      alignmentRef: "QA gate: Approve",
    }, { operationId: "prune-close", actor: "pm", expectedRevision: captured.revision });
    writeFileSync(
      path.join(harnessDir, "planboard.md"),
      `review_after: 2099-01-01\n\n## Captured\n\n- ${captured.issueId} \u2014 closed already\n- I-999999 \u2014 never captured\n\n## Candidates\n\n- ? keep me\n`,
    );

    const dryRun = okData<{ dryRun: boolean; removed: Array<{ code: string }>; remaining: number }>(
      await executeCommand("planboard.prune", { dryRun: true, harness: harnessDir }, ctx),
    );
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.removed.map((entry) => entry.code).sort()).toEqual(["missing", "stale"]);
    expect(dryRun.remaining).toBe(0);
    expect(readFileSync(path.join(harnessDir, "planboard.md"), "utf8")).toContain("I-999999");

    const pruned = okData<{ dryRun: boolean; removed: Array<{ code: string }>; remaining: number }>(
      await executeCommand("planboard.prune", { harness: harnessDir }, ctx),
    );
    expect(pruned.dryRun).toBe(false);
    expect(pruned.removed).toHaveLength(2);
    const after = readFileSync(path.join(harnessDir, "planboard.md"), "utf8");
    expect(after).not.toContain("I-999999");
    expect(after).toContain("keep me");
  }, 60_000);

  test("planboard add refuses while another writer holds the lock", async () => {
    const harness = path.join(tempRoot, "harness");
    mkdirSync(harness, { recursive: true });
    const lockDb = new DatabaseSync(path.join(harness, "planboard.md.lock.db"));
    try {
      lockDb.exec("CREATE TABLE IF NOT EXISTS lock_state (id INTEGER PRIMARY KEY CHECK (id = 1), pid INTEGER NOT NULL, acquired_at TEXT NOT NULL)");
      lockDb.exec("BEGIN IMMEDIATE");
      const refused = await executeCommand("planboard.add", { text: "blocked", harness }, invocation(tempRoot));
      expect(refused).toMatchObject({ status: "refused", code: "planboard.busy" });
      lockDb.exec("COMMIT");
    } finally {
      lockDb.close();
    }
    const added = okData<{ entry: string }>(await executeCommand("planboard.add", { text: "after release", harness }, invocation(tempRoot)));
    expect(added.entry).toBe("- ? after release");
  });

  test("planboard show reports captured drift against collaboration.db and exits 0", async () => {
    const { harnessDir } = await liveCollaborationHarness("drift-fixture");
    const ctx = invocation(tempRoot);
    writeFileSync(
      path.join(harnessDir, "planboard.md"),
      "review_after: 2099-01-01\n\n## Captured\n\n- I-999999 \u2014 never captured\n\n## Candidates\n\n- ? keep me\n",
    );
    const shown = await executeCommand("planboard.show", { json: true, harness: harnessDir }, ctx);
    expect(shown).toMatchObject({ status: "ok", exitCode: 0 });
    if (shown.status === "ok") {
      const data = shown.data as { findings: Array<{ code: string; issueId?: string }> };
      expect(data.findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "missing", issueId: "I-999999" })]));
    }
  });

  test("planboard add refuses entries its own grammar would drop", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    const twoIds = await executeCommand("planboard.add", { text: "unblocks I-000002", issue: "I-000001", harness }, ctx);
    expect(twoIds).toMatchObject({ status: "refused", code: "planboard.invalid-input" });
    const separator = await executeCommand("planboard.add", { text: "left \u2014 right", evidence: "I-000001", harness }, ctx);
    expect(separator).toMatchObject({ status: "refused", code: "planboard.invalid-input" });
    const newline = await executeCommand("planboard.add", { text: "one\ntwo", harness }, ctx);
    expect(newline).toMatchObject({ status: "refused", code: "planboard.invalid-input" });
  });
});

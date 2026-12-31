import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeCollaborationStore, resolveCollaborationLocation } from "@mstar-harness/engine/kernel";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";
let originalCollabHome: string | undefined;

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-store-upgrade-idempotent-")));
  tempDirs.push(tempRoot);
  originalCollabHome = process.env.MSTAR_COLLABORATION_HOME;
  const collabHome = path.join(tempRoot, "collab-home");
  mkdirSync(collabHome, { recursive: true });
  process.env.MSTAR_COLLABORATION_HOME = collabHome;
});

afterEach(() => {
  if (originalCollabHome === undefined) delete process.env.MSTAR_COLLABORATION_HOME;
  else process.env.MSTAR_COLLABORATION_HOME = originalCollabHome;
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
      async spawn() { throw new Error("store commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

async function activeLane(name: string): Promise<{ checkout: string; harness: string; dbPath: string }> {
  const checkout = path.join(tempRoot, name);
  mkdirSync(checkout, { recursive: true });
  git(checkout, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${name}\n`);
  const harness = path.join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context = { harnessDir: harness, checkoutRoot: checkout };
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  await ensureCollaborationAuthority(context);
  return { checkout, harness, dbPath: location.dbPath };
}

function insertLegacyCompositeRow(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "insert into collaboration_operations(" +
        "key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json, " +
        "collaboration_revision, committed_at" +
        ") values ('composite', ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      "legacy-composite-op-idem",
      "legacy-store-1",
      1,
      "legacy-request-hash",
      JSON.stringify({ receipt: { version: 1, outcome: "applied" }, acknowledgedAt: null }),
      1,
      "2026-01-01T00:00:00.000Z",
    );
  } finally {
    db.close();
  }
}

function settledCount(envelope: CommandEnvelope): unknown {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status}: ${envelope.code}`);
  const data = envelope.data;
  if (data === null || typeof data !== "object" || !("collaboration" in data)) return undefined;
  const collaboration = data.collaboration;
  if (collaboration === null || typeof collaboration !== "object" || !("legacyCompositeSettled" in collaboration)) return undefined;
  return collaboration.legacyCompositeSettled;
}

describe("store upgrade legacy composite settlement idempotence", () => {
  test("a second upgrade reports zero additionally settled rows", async () => {
    const { checkout, harness, dbPath } = await activeLane("repo-idem");
    insertLegacyCompositeRow(dbPath);
    const ctx = invocation(checkout);

    const first = await executeCommand("store.upgrade", { operator: "tester", harness }, ctx);
    expect(first).toMatchObject({ status: "ok", exitCode: 0, code: "store.upgrade.ok" });
    expect(settledCount(first)).toBe(1);

    const second = await executeCommand("store.upgrade", { operator: "tester", harness }, ctx);
    expect(second).toMatchObject({ status: "ok", exitCode: 0, code: "store.upgrade.ok" });
    expect(settledCount(second)).toBe(0);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row: unknown = db
        .prepare("select result_json from collaboration_operations where operation_id = ?")
        .get("legacy-composite-op-idem");
      const resultJson = row !== null && typeof row === "object" && "result_json" in row ? row.result_json : undefined;
      const settled: unknown = JSON.parse(String(resultJson));
      if (settled === null || typeof settled !== "object") throw new Error("settled row is not an object");
      expect("acknowledgedAt" in settled ? typeof settled.acknowledgedAt : null).toBe("string");
      expect("legacyRetiredAt" in settled ? typeof settled.legacyRetiredAt : null).toBe("string");
      expect("receipt" in settled ? settled.receipt : undefined).toEqual({ version: 1, outcome: "applied" });
    } finally {
      db.close();
    }
  }, 60_000);
});

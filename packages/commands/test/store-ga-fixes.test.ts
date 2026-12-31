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
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-store-ga-")));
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

function refusedEnvelope(envelope: CommandEnvelope): { status: "refused" | "error" | "usage"; code: string; exitCode: number; message: string; recovery?: string } {
  if (envelope.status === "ok") throw new Error(`expected refusal, got ok: ${JSON.stringify(envelope.data)}`);
  return envelope;
}

async function activeLane(name: string): Promise<{
  checkout: string;
  harness: string;
  dbPath: string;
}> {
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

const LEGACY_OPERATION_ID = "legacy-composite-op-1";
const LEGACY_RECEIPT = {
  version: 1,
  operationId: LEGACY_OPERATION_ID,
  outcome: "applied",
  effect: "legacy-composite",
};

function insertLegacyCompositeRow(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "insert into collaboration_operations(" +
        "key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json, " +
        "collaboration_revision, committed_at" +
        ") values ('composite', ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      LEGACY_OPERATION_ID,
      "legacy-store-1",
      1,
      "legacy-request-hash",
      JSON.stringify({ receipt: LEGACY_RECEIPT, acknowledgedAt: null }),
      1,
      "2026-01-01T00:00:00.000Z",
    );
  } finally {
    db.close();
  }
}

function readOperationRow(dbPath: string): { operation_id: string; acknowledged_at: string | null; result_json: string } | undefined {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db
      .prepare("select operation_id, acknowledged_at, result_json from collaboration_operations where operation_id = ?")
      .get(LEGACY_OPERATION_ID) as { operation_id: string; acknowledged_at: string | null; result_json: string } | undefined;
    return row;
  } finally {
    db.close();
  }
}

describe("store GA fixes", () => {
  test("legacy composite row refuses backup citing store upgrade, then settles losslessly and unblocks backup", async () => {
    const { checkout, harness, dbPath } = await activeLane("repo-settle");
    insertLegacyCompositeRow(dbPath);

    const beforeOut = path.join(tempRoot, "backup-before.json");
    const before = refusedEnvelope(await executeCommand("store.backup", { out: beforeOut, harness }, invocation(checkout)));
    expect(before).toMatchObject({ status: "refused", code: "collaboration.backup-incomplete", exitCode: 1 });
    expect(`${before.message}\n${before.recovery ?? ""}`).toContain("mstar store upgrade --operator");

    const upgraded = await executeCommand("store.upgrade", { operator: "tester", harness }, invocation(checkout));
    expect(upgraded).toMatchObject({ status: "ok", exitCode: 0, code: "store.upgrade.ok" });
    if (upgraded.status !== "ok") throw new Error("expected store.upgrade to succeed");
    const upgradeData = upgraded.data as {
      authorityState?: unknown;
      collaboration?: { legacyCompositeSettled?: unknown };
    };
    expect(upgradeData.authorityState).toBe("active");
    expect(typeof upgradeData.collaboration?.legacyCompositeSettled).toBe("number");
    expect(upgradeData.collaboration?.legacyCompositeSettled).toBe(1);

    const row = readOperationRow(dbPath);
    expect(row?.operation_id).toBe(LEGACY_OPERATION_ID);
    expect(row?.acknowledged_at).not.toBeNull();
    const settled = JSON.parse(String(row?.result_json)) as {
      receipt?: unknown;
      acknowledgedAt?: unknown;
      legacyRetiredAt?: unknown;
    };
    expect(settled.receipt).toEqual(LEGACY_RECEIPT);
    expect(typeof settled.acknowledgedAt).toBe("string");
    expect(typeof settled.legacyRetiredAt).toBe("string");

    const afterOut = path.join(tempRoot, "backup-after.json");
    const after = await executeCommand("store.backup", { out: afterOut, harness }, invocation(checkout));
    expect(after).toMatchObject({ status: "ok", exitCode: 0, code: "store.backup.ok" });
  }, 60_000);

  test("fresh lane reports zero settled legacy composite rows", async () => {
    const { checkout, harness } = await activeLane("repo-fresh");
    const upgraded = await executeCommand("store.upgrade", { operator: "tester", harness }, invocation(checkout));
    expect(upgraded).toMatchObject({ status: "ok", exitCode: 0, code: "store.upgrade.ok" });
    if (upgraded.status !== "ok") throw new Error("expected store.upgrade to succeed");
    const upgradeData = upgraded.data as { collaboration?: { legacyCompositeSettled?: unknown } };
    expect(upgradeData.collaboration?.legacyCompositeSettled).toBe(0);
  }, 60_000);
});

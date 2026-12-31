import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHostWriteGate, type HostWriteGateDecision } from "../src/domains/run/index.js";

const UNLOCK_RECOVERY = "mstar verify unlock-tests";
const roots: string[] = [];
let previousEnvLock: string | undefined;

beforeAll(() => {
  previousEnvLock = process.env.MSTAR_LOCKED_PATHS;
});

beforeEach(() => {
  delete process.env.MSTAR_LOCKED_PATHS;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (previousEnvLock === undefined) delete process.env.MSTAR_LOCKED_PATHS;
  else process.env.MSTAR_LOCKED_PATHS = previousEnvLock;
});

afterAll(() => {
  if (previousEnvLock === undefined) delete process.env.MSTAR_LOCKED_PATHS;
  else process.env.MSTAR_LOCKED_PATHS = previousEnvLock;
});

function makeCheckout(manifest?: Record<string, unknown> | string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-host-write-gate-tamper-")));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, ".mstar"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  if (manifest !== undefined) {
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      typeof manifest === "string" ? manifest : JSON.stringify(manifest),
    );
  }
  return root;
}

function refusalText(decision: HostWriteGateDecision): string {
  if (!decision.blocked) return "";
  return [
    decision.message,
    ...decision.violations.flatMap((violation) => [violation.message, violation.fix ?? ""]),
  ].join("\n");
}

describe("evaluateHostWriteGate tamper-lock (.mstar/locked-paths.json)", () => {
  test("blocks write and edit to a repo-relative locked path with canonical code and recovery", async () => {
    const root = makeCheckout({ paths: ["src/locked.ts"], reason: "acceptance contract" });
    const lockedPath = join(root, "src", "locked.ts");
    writeFileSync(lockedPath, "const before = 1;\n");

    const writeDecision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: lockedPath, content: "const after = 2;\n" }],
    });
    expect(writeDecision).toMatchObject({ blocked: true, code: "write.tamper-lock" });
    const writeText = refusalText(writeDecision);
    expect(writeText).toContain(UNLOCK_RECOVERY);
    expect(writeText).toContain("--paths");
    expect(writeText).toContain("src/locked.ts");
    expect(writeText).toContain("--reason");

    const editDecision = await evaluateHostWriteGate({
      tool: "edit",
      targets: [{ path: lockedPath }],
      edit: { oldString: "before", newString: "after" },
    });
    expect(editDecision).toMatchObject({ blocked: true, code: "write.tamper-lock" });
    expect(refusalText(editDecision)).toContain(UNLOCK_RECOVERY);
  });

  test("fails closed when the manifest is invalid JSON", async () => {
    const root = makeCheckout("{ not json");
    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "src", "free.ts"), content: "x" }],
    });
    expect(decision).toMatchObject({ blocked: true, code: "write.tamper-lock.manifest-invalid" });
    expect(refusalText(decision)).toMatch(/manifest|locked-paths\.json/i);
  });

  test("allows a path recorded as unlocked and non-locked paths while the remaining lock stays active", async () => {
    const root = makeCheckout({
      paths: ["src/still-locked.ts"],
      reason: "acceptance contract",
      unlocked_records: [
        {
          path: "src/unlocked.ts",
          reason: "contract change",
          actor: "pm",
          timestamp: "2026-12-31T00:00:00.000Z",
        },
      ],
    });

    const unlocked = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "src", "unlocked.ts"), content: "ok" }],
    });
    expect(unlocked).toMatchObject({ blocked: false });

    const free = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "src", "free.ts"), content: "ok" }],
    });
    expect(free).toMatchObject({ blocked: false });

    const stillLocked = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "src", "still-locked.ts"), content: "no" }],
    });
    expect(stillLocked).toMatchObject({ blocked: true, code: "write.tamper-lock" });
  });

  test("blocks a path locked through MSTAR_LOCKED_PATHS and allows it once the env lock is cleared", async () => {
    const root = makeCheckout();
    const envLocked = join(root, "src", "env-locked.ts");
    process.env.MSTAR_LOCKED_PATHS = "src/env-locked.ts";

    const blocked = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: envLocked, content: "x" }],
    });
    expect(blocked).toMatchObject({ blocked: true, code: "write.tamper-lock" });
    expect(refusalText(blocked)).toContain(UNLOCK_RECOVERY);

    delete process.env.MSTAR_LOCKED_PATHS;
    const allowed = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: envLocked, content: "x" }],
    });
    expect(allowed).toMatchObject({ blocked: false });
  });
});

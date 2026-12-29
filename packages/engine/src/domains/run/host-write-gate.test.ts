import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHostWriteGate } from "./host-write-gate.js";

let root: string;
let harness: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "host-write-gate-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  harness = join(root, ".mstar");
  mkdirSync(join(harness, "runs", "wf-1"), { recursive: true });
  writeFileSync(join(harness, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-10-11", workflows: [] }));
  writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("evaluateHostWriteGate", () => {
  test("refuses store authority bytes unconditionally", async () => {
    const decision = await evaluateHostWriteGate({ tool: "write", targets: [{ path: join(harness, "collaboration.db"), content: "x" }] });
    expect(decision).toMatchObject({ blocked: true, code: "store.direct-write-refused" });
  });

  test("blocks invalid structured content under hard enforcement and warns under soft", async () => {
    const blocked = await evaluateHostWriteGate({ tool: "write", targets: [{ path: join(harness, "status.json"), content: "{" }] });
    expect(blocked).toMatchObject({ blocked: true, code: "status.invalid-json" });

    writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=soft\n");
    try {
      const warned = await evaluateHostWriteGate({ tool: "write", targets: [{ path: join(harness, "status.json"), content: "{" }] });
      expect(warned.blocked).toBe(false);
      if (!warned.blocked) expect(warned.logs.some((line) => line.level === "warn")).toBe(true);
    } finally {
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
    }
  });

  test("allows an unrelated path and a valid document", async () => {
    const unrelated = await evaluateHostWriteGate({ tool: "write", targets: [{ path: join(root, "notes.md"), content: "hello" }] });
    expect(unrelated).toMatchObject({ blocked: false });

    const valid = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(harness, "status.json"), content: JSON.stringify({ version: 2, updated_at: "2026-10-11", workflows: [] }) }],
    });
    expect(valid).toMatchObject({ blocked: false });
  });
});

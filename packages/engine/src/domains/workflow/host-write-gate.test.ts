import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHostWriteGate, type ExecutionWriteRoute } from "./host-write-gate.js";

let root: string;
let harness: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "host-write-gate-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  harness = join(root, ".mstar");
  mkdirSync(join(harness, "workflows", "wf-1"), { recursive: true });
  writeFileSync(join(harness, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-10-11", workflows: [] }));
  writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const deps = (route: ExecutionWriteRoute) => ({
  resolveExecutionWriteRoute: async (): Promise<ExecutionWriteRoute> => route,
});

describe("evaluateHostWriteGate", () => {
  test("refuses store authority bytes unconditionally", async () => {
    const decision = await evaluateHostWriteGate(
      { tool: "write", targets: [{ path: join(harness, "store.db"), content: "x" }] },
      deps({ kind: "pre-activation" }),
    );
    expect(decision).toMatchObject({ blocked: true, code: "store.direct-write-refused" });
    if (decision.blocked) {
      expect(decision.message).toContain("mstar store init|upgrade");
      expect(decision.message).not.toContain("migrate");
    }
  });

  test("refuses coordination documents while the execution authority is active", async () => {
    const decision = await evaluateHostWriteGate(
      { tool: "write", targets: [{ path: join(harness, "status.json"), content: "{}" }] },
      deps({ kind: "active" }),
    );
    expect(decision).toMatchObject({ blocked: true, code: "execution.direct-write-refused" });
  });

  test("refuses coordination documents when the authority route is unavailable", async () => {
    const decision = await evaluateHostWriteGate(
      { tool: "write", targets: [{ path: join(harness, "status.json"), content: "{}" }] },
      deps({ kind: "unavailable", code: "store.corrupt", message: "unreadable" }),
    );
    expect(decision).toMatchObject({ blocked: true, code: "store.authority-unavailable" });
  });

  test("blocks invalid structured content under hard enforcement and warns under soft", async () => {
    const blocked = await evaluateHostWriteGate(
      { tool: "write", targets: [{ path: join(harness, "status.json"), content: "{" }] },
      deps({ kind: "pre-activation" }),
    );
    expect(blocked).toMatchObject({ blocked: true, code: "status.invalid-json" });

    writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=soft\n");
    try {
      const warned = await evaluateHostWriteGate(
        { tool: "write", targets: [{ path: join(harness, "status.json"), content: "{" }] },
        deps({ kind: "pre-activation" }),
      );
      expect(warned.blocked).toBe(false);
      if (!warned.blocked) expect(warned.logs.some((line) => line.level === "warn")).toBe(true);
    } finally {
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
    }
  });

  test("allows an unrelated path and a valid pre-activation document", async () => {
    const unrelated = await evaluateHostWriteGate(
      { tool: "write", targets: [{ path: join(root, "notes.md"), content: "hello" }] },
      deps({ kind: "active" }),
    );
    expect(unrelated).toMatchObject({ blocked: false });

    const valid = await evaluateHostWriteGate(
      {
        tool: "write",
        targets: [{ path: join(harness, "status.json"), content: JSON.stringify({ version: 2, updated_at: "2026-10-11", workflows: [] }) }],
      },
      deps({ kind: "pre-activation" }),
    );
    expect(valid).toMatchObject({ blocked: false });
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, toolProfileOf } from "../src/tool-profiles.js";
import type { InvocationContext } from "../src/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix = "audit-decision-eval-"): string {
  const dir = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function ctx(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("audit decision-eval must not spawn"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

describe("audit.decision-eval command contract", () => {
  test("init refuses overwrite without --force and refuses symlinks", async () => {
    const root = tempDir();
    const evalDir = path.join(root, "evals");

    const first = await executeCommand("audit.decision-eval", { mode: "init", dir: evalDir }, ctx(root));
    expect(first).toMatchObject({ status: "ok", exitCode: 0 });

    const second = await executeCommand("audit.decision-eval", { mode: "init", dir: evalDir }, ctx(root));
    expect(second).toMatchObject({ status: "refused", code: "audit.decision-eval.exists", exitCode: 1 });
    if (second.status !== "ok") {
      expect(String(second.details?.recovery)).toContain("--force");
    }

    const forced = await executeCommand("audit.decision-eval", { mode: "init", dir: evalDir, force: true }, ctx(root));
    expect(forced).toMatchObject({ status: "ok", exitCode: 0 });

    const realDir = path.join(root, "real");
    mkdirSync(realDir, { recursive: true });
    const linkDir = path.join(root, "symlink-dir");
    symlinkSync(realDir, linkDir);
    const symlinked = await executeCommand("audit.decision-eval", { mode: "init", dir: linkDir }, ctx(root));
    expect(symlinked).toMatchObject({ status: "refused", code: "audit.decision-eval.symlink-refused", exitCode: 1 });
    if (symlinked.status !== "ok") {
      expect(String(symlinked.details?.recovery)).toContain("mstar audit decision-eval init --dir <abs>");
      expect(String(symlinked.details?.recovery)).not.toContain("decision-eval lint");
    }
  });

  test("runs init, lint, lint failure refusal, and score end-to-end", async () => {
    const root = tempDir();
    const evalDir = path.join(root, "cohort");

    const init = await executeCommand("audit.decision-eval", { mode: "init", dir: evalDir }, ctx(root));
    expect(init.status).toBe("ok");

    const lintOk = await executeCommand("audit.decision-eval", { mode: "lint", dir: evalDir }, ctx(root));
    expect(lintOk).toMatchObject({ status: "ok", exitCode: 0, data: { ok: true } });

    const armB = path.join(root, "arm-b.json");
    writeFileSync(
      armB,
      JSON.stringify({
        schema: "closecall-predictions/v1",
        arm: "arm-b",
        predictions: [
          { id: "SC01", choice: "A" },
          { id: "SC02", choice: "B" },
          { id: "SC03", choice: "C" },
        ],
      }),
    );
    const scored = await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armB }, ctx(root));
    expect(scored).toMatchObject({
      status: "ok",
      exitCode: 0,
      data: { verdict: "SINGLE_ARM", saturated: false, l1Eligible: false },
    });

    const casesPath = path.join(evalDir, "packets", "cases.json");
    const parsed = JSON.parse(readFileSync(casesPath, "utf8"));
    parsed.cases[0].situation = "Leaked docs/adr/ reference and #999";
    writeFileSync(casesPath, JSON.stringify(parsed, null, 2));

    const lintBad = await executeCommand("audit.decision-eval", { mode: "lint", dir: evalDir }, ctx(root));
    expect(lintBad).toMatchObject({ status: "refused", code: "audit.decision-eval.lint-failed", exitCode: 1 });

    const cleanDir = path.join(root, "clean-score");
    expect((await executeCommand("audit.decision-eval", { mode: "init", dir: cleanDir }, ctx(root))).status).toBe("ok");
    const missingPred = await executeCommand("audit.decision-eval", { mode: "score", dir: cleanDir, armB: path.join(root, "no-such-pred.json") }, ctx(root));
    expect(missingPred).toMatchObject({ status: "refused", code: "audit.decision-eval.missing", exitCode: 1 });
    if (missingPred.status !== "ok") {
      expect(String(missingPred.details?.recovery)).toContain("mstar audit decision-eval score --dir <abs> --arm-b <file>");
      expect(String(missingPred.details?.recovery)).not.toContain("decision-eval init");
    }
    const badJsonPred = path.join(root, "bad-pred.json");
    writeFileSync(badJsonPred, "{bad-json");
    const malformedPred = await executeCommand("audit.decision-eval", { mode: "score", dir: cleanDir, armB: badJsonPred }, ctx(root));
    expect(malformedPred).toMatchObject({ status: "refused", code: "audit.decision-eval.invalid-json", exitCode: 1 });
    if (malformedPred.status !== "ok") {
      expect(String(malformedPred.details?.recovery)).toContain("JSON syntax errors");
      expect(String(malformedPred.details?.recovery)).toContain("mstar audit decision-eval score --dir <abs> --arm-b <file>");
    }

    const dirAsArmA = path.join(root, "arm-a-dir");
    mkdirSync(dirAsArmA);
    const dirArmARefusal = await executeCommand("audit.decision-eval", { mode: "score", dir: cleanDir, armB, armA: dirAsArmA }, ctx(root));
    expect(dirArmARefusal).toMatchObject({ status: "refused", code: "audit.decision-eval.invalid-file", exitCode: 1 });
    if (dirArmARefusal.status !== "ok") {
      expect(String(dirArmARefusal.details?.recovery)).toContain("--arm-a <file>");
    }

    const badCohortDir = path.join(root, "bad-cohort-json");
    expect((await executeCommand("audit.decision-eval", { mode: "init", dir: badCohortDir }, ctx(root))).status).toBe("ok");
    writeFileSync(path.join(badCohortDir, "packets", "cases.json"), "{broken-cohort");
    const badCohortScore = await executeCommand("audit.decision-eval", { mode: "score", dir: badCohortDir, armB }, ctx(root));
    expect(badCohortScore).toMatchObject({ status: "refused", code: "audit.decision-eval.invalid-json", exitCode: 1 });
    if (badCohortScore.status !== "ok") {
      expect(String(badCohortScore.details?.recovery)).toContain("mstar audit decision-eval score --dir <abs> --arm-b <file>");
      expect(String(badCohortScore.details?.recovery)).not.toContain("decision-eval lint");
    }
  });

  test("refuses foreign mode flags, missing --arm-b, and undeclared launch directory", async () => {
    const root = tempDir();
    const evalDir = path.join(root, "evals");
    const pred = path.join(root, "pred.json");

    expect(await executeCommand("audit.decision-eval", { mode: "init", dir: evalDir, armB: pred }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "lint", dir: evalDir, force: true }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "lint", dir: evalDir, fromOverrides: true }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "lint", dir: evalDir, armA: pred }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armB: pred, force: true }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir }, ctx(root))).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
    });
    expect(await executeCommand("audit.decision-eval", { mode: "lint" }, { ...ctx(root), launchDirectory: true })).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2, details: { launch_directory: true },
    });
  });

  test("is registered in the full tool profile only", () => {
    const def = getCommandDefinitions().find((entry) => entry.id === "audit.decision-eval");
    expect(def).toMatchObject({ id: "audit.decision-eval", cli: { path: ["audit", "decision-eval"] }, effects: ["read", "write"] });
    expect(MAINTENANCE_TOOL_PROFILE).toContain("audit.decision-eval");
    expect(RUNTIME_TOOL_PROFILE).not.toContain("audit.decision-eval");
    expect(toolProfileOf("audit.decision-eval")).toBe("full");
  });
});

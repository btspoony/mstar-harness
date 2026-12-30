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

  test("gates l1Eligible on dual-arm non-saturated PASS verdicts only", async () => {
    const root = tempDir();
    const evalDir = path.join(root, "l1-cohort");
    mkdirSync(path.join(evalDir, "packets"), { recursive: true });
    mkdirSync(path.join(evalDir, "sealed"), { recursive: true });

    const discIds = ["D01", "D02", "D03", "D04", "D05", "D06"] as const;
    const regIds = ["R01", "R02"] as const;
    const truthOption: Record<string, string> = {
      D01: "A", D02: "B", D03: "C", D04: "A", D05: "B", D06: "C",
      R01: "A", R02: "B",
    };
    const cases = [...discIds, ...regIds].map((id) => ({
      id,
      category: "tradeoff",
      bucket: id.startsWith("D") ? "discriminating" : "regression",
      situation: "Neutral decision context with balanced framing and clear stakes.",
      options: [
        { id: "A", text: "Option alpha balanced summary text for scenario calibration." },
        { id: "B", text: "Option bravo balanced summary text for scenario calibration." },
        { id: "C", text: "Option charl balanced summary text for scenario calibration." },
      ],
    }));
    const records = [...discIds, ...regIds].map((id) => ({
      id,
      source_type: id.startsWith("D") ? "owner-decision" : "adr",
      source_ref: `fixture/${id}`,
      decision_key: `key-${id}`,
      true_option: truthOption[id],
      rationale: "Chosen based on explicit tradeoffs.",
      reconsider_trigger: "New evidence changes the tradeoff.",
      compass_refs: ["P1"],
      baseline_status: id.startsWith("D") ? "discriminating" : "saturated",
    }));
    writeFileSync(path.join(evalDir, "packets", "cases.json"), JSON.stringify({ schema: "closecall-case-public/v1", cases }));
    writeFileSync(path.join(evalDir, "sealed", "ground-truth.json"), JSON.stringify({ schema: "closecall-ground-truth/v1", records }));

    const writePred = (name: string, arm: string, overrides: Record<string, string>): string => {
      const file = path.join(root, name);
      writeFileSync(file, JSON.stringify({
        schema: "closecall-predictions/v1",
        arm,
        predictions: [...discIds, ...regIds].map((id) => ({ id, choice: overrides[id] ?? truthOption[id] })),
      }));
      return file;
    };

    const perfectB = writePred("b-perfect.json", "arm-b", {});
    const unsaturatedA = writePred("a-unsat.json", "arm-a", { D04: "B", D05: "A", D06: "A" });
    const saturatedA = writePred("a-sat.json", "arm-a", { D06: "A" });
    const killB = writePred("b-kill.json", "arm-b", { D01: "B", D02: "A", D03: "A", D04: "B", D05: "A", D06: "A" });

    const single = await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armB: perfectB }, ctx(root));
    expect(single).toMatchObject({ status: "ok", data: { verdict: "SINGLE_ARM", saturated: false, l1Eligible: false } });

    const saturated = await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armA: saturatedA, armB: perfectB }, ctx(root));
    expect(saturated).toMatchObject({ status: "ok", data: { verdict: "PARTIAL", saturated: true, l1Eligible: false } });

    const killed = await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armA: unsaturatedA, armB: killB }, ctx(root));
    expect(killed).toMatchObject({ status: "ok", data: { verdict: "KILL", l1Eligible: false } });

    const passed = await executeCommand("audit.decision-eval", { mode: "score", dir: evalDir, armA: unsaturatedA, armB: perfectB }, ctx(root));
    expect(passed).toMatchObject({ status: "ok", data: { verdict: "PASS", saturated: false, l1Eligible: true } });

    const partialDir = path.join(root, "partial-l1-cohort");
    mkdirSync(path.join(partialDir, "packets"), { recursive: true });
    mkdirSync(path.join(partialDir, "sealed"), { recursive: true });
    const pIds = ["P01", "P02", "P03", "P04", "P05", "P06", "P07"] as const;
    const pTruth: Record<string, string> = { P01: "A", P02: "B", P03: "C", P04: "A", P05: "B", P06: "C", P07: "A" };
    writeFileSync(path.join(partialDir, "packets", "cases.json"), JSON.stringify({
      schema: "closecall-case-public/v1",
      cases: pIds.map((id) => ({
        id,
        category: "tradeoff",
        bucket: "discriminating",
        situation: "Neutral decision context with balanced framing and clear stakes.",
        options: [
          { id: "A", text: "Option alpha balanced summary text for scenario calibration." },
          { id: "B", text: "Option bravo balanced summary text for scenario calibration." },
          { id: "C", text: "Option charl balanced summary text for scenario calibration." },
        ],
      })),
    }));
    writeFileSync(path.join(partialDir, "sealed", "ground-truth.json"), JSON.stringify({
      schema: "closecall-ground-truth/v1",
      records: pIds.map((id) => ({
        id,
        source_type: "owner-decision",
        source_ref: `fixture/${id}`,
        decision_key: `key-${id}`,
        true_option: pTruth[id],
        rationale: "Chosen based on explicit tradeoffs.",
        reconsider_trigger: "New evidence changes the tradeoff.",
        compass_refs: ["P1"],
        baseline_status: "discriminating",
      })),
    }));
    const pArmA = path.join(root, "p-a.json");
    const pArmB = path.join(root, "p-b.json");
    writeFileSync(pArmA, JSON.stringify({
      schema: "closecall-predictions/v1",
      arm: "arm-a",
      predictions: pIds.map((id) => ({ id, choice: id === "P06" ? "A" : id === "P07" ? "B" : pTruth[id] })),
    }));
    writeFileSync(pArmB, JSON.stringify({
      schema: "closecall-predictions/v1",
      arm: "arm-b",
      predictions: pIds.map((id) => ({ id, choice: id === "P07" ? "B" : pTruth[id] })),
    }));
    const partial = await executeCommand("audit.decision-eval", { mode: "score", dir: partialDir, armA: pArmA, armB: pArmB }, ctx(root));
    expect(partial).toMatchObject({ status: "ok", data: { verdict: "PARTIAL", saturated: false, l1Eligible: false } });
  });
});

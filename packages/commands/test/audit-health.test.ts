import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, toolProfileOf } from "../src/tool-profiles.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRepo(prefix = "audit-health-"): { root: string; sha: string } {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
  writeFileSync(path.join(root, "README.md"), "# Fixture\n");
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  return { root, sha };
}

function ctx(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("audit health must not use spawn effect"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

function writeSkill(root: string, name: string, content: string): void {
  const dir = path.join(root, ".agents", "skills", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "SKILL.md"), content);
}

type HealthData = {
  projectDir: string;
  compasses: Array<{
    id: string;
    path: string;
    exists: boolean;
    lineCount: number | null;
    syncCommit: string | null;
    syncStatus: string;
    stalePaths: string[];
    detail: string;
  }>;
  subsystems: Array<{
    subsystem: string;
    goal: string;
    guardrail: string;
    gatePointer: string;
    status?: string;
    target?: string;
  }>;
  findings: Array<{ code: string; severity: string; path: string; message: string }>;
  decisionOverrideSummary: { scanned: boolean; decisionsScanned: number; overrideCount: number };
  planboardSummary: { present: boolean; openCandidates: number; capturedCount: number; grammarFindingsCount: number } | null;
  planboardCandidates: Array<{ title: string; reason: string; suggestedCommand: string }>;
};

function okData(envelope: CommandEnvelope): HealthData {
  if (envelope.status !== "ok") {
    throw new Error(`expected ok envelope, got ${envelope.status}: ${"message" in envelope ? envelope.message : ""}`);
  }
  return envelope.data as HealthData;
}

function snapshotTree(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(path.relative(root, full));
    }
  };
  walk(root);
  return files.sort();
}

describe("audit.health contract", () => {
  test("refuses with audit.health.compass-missing and literal recovery when neither compass exists", async () => {
    const { root } = tempRepo();
    const result = await executeCommand("audit.health", { projectDir: root }, ctx(root));
    expect(result).toMatchObject({ status: "refused", code: "audit.health.compass-missing", exitCode: 1 });
    if (result.status !== "ok") {
      expect(String(result.details?.recovery)).toContain("mstar harness init --compass");
      expect(result.message).toContain("mstar harness init --compass");
    }
  });

  test("succeeds when only one compass exists and reports the missing companion", async () => {
    const { root, sha } = tempRepo();
    writeSkill(root, "design-principles", [
      "---",
      "name: design-principles",
      `sync_commit: "${sha}"`,
      "covered_paths:",
      "  - README.md",
      "---",
      "",
      "# Design Principles",
      "",
      "## Autonomy Tiers",
      "",
      "- L0: owner-gated",
      "",
    ].join("\n"));

    const data = okData(await executeCommand("audit.health", { projectDir: root }, ctx(root)));
    expect(data.compasses.find((item) => item.id === "design-principles")?.exists).toBe(true);
    expect(data.compasses.find((item) => item.id === "project-goals")?.exists).toBe(false);
    expect(data.findings.some((item) => item.code === "compass.companion-missing")).toBe(true);
    expect(data.planboardCandidates.some((item) => item.suggestedCommand === "mstar harness init --compass")).toBe(true);
  });

  test("reports stale sync_commit drift, advisory warnings, extended subsystem rows, overrides, and planboard counts with zero writes", async () => {
    const { root, sha } = tempRepo();
    const extraLines = Array.from({ length: 82 }, (_, i) => `- Principle detail ${i + 1}`);
    writeSkill(root, "design-principles", [
      "---",
      "name: design-principles",
      `sync_commit: "${sha}"`,
      "covered_paths:",
      "  - README.md",
      "---",
      "",
      "# Design Principles",
      "",
      ...extraLines,
      "",
    ].join("\n"));
    writeSkill(root, "project-goals", [
      "---",
      "name: project-goals",
      `sync_commit: "${sha}"`,
      "covered_paths:",
      "  - README.md",
      "---",
      "",
      "# Project Goals",
      "",
      "## Subsystem Goals & Guardrails",
      "",
      "| Subsystem | Goal | Guardrail / Signal | Gate / Eval Pointer | Status | Target |",
      "| --- | --- | --- | --- | --- | --- |",
      "| Engine | Deterministic authority | Pure core | `bun test` | active | v7 |",
      "",
    ].join("\n"));
    const harness = path.join(root, ".mstar");
    const bundleDir = path.join(harness, "notes", "2026-12-30", "bundle-a");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(path.join(bundleDir, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      "```yaml",
      'decision_id: "dec-1"',
      'receipt_id: "OD-001"',
      'bundle_id: "bundle-a"',
      'decision_key: "approve"',
      'target_revision: "r1"',
      'action: "revise"',
      'note: "Needs sharper guardrail"',
      'decided_at: "2026-12-30T01:00:00.000Z"',
      "```",
      "",
    ].join("\n"));
    writeFileSync(path.join(harness, "planboard.md"), [
      "review_after: 2099-01-01",
      "",
      "## Captured",
      "",
      "## Candidates",
      "",
      "- ? Existing candidate \u2014 README.md",
      "",
    ].join("\n"));

    writeFileSync(path.join(root, "README.md"), "# Updated Fixture\n");
    execFileSync("git", ["add", "README.md"], { cwd: root });
    execFileSync("git", ["commit", "-q", "-m", "drift readme"], { cwd: root });

    const before = snapshotTree(root);
    const data = okData(await executeCommand("audit.health", { projectDir: root, harness }, ctx(root)));
    expect(snapshotTree(root)).toEqual(before);

    const dp = data.compasses.find((item) => item.id === "design-principles");
    expect(dp?.syncStatus).toBe("stale");
    expect(dp?.stalePaths).toEqual(["README.md"]);
    expect(data.findings.some((item) => item.code === "compass.design-principles.length-advisory" && item.severity === "advisory")).toBe(true);
    expect(data.findings.some((item) => item.code === "compass.design-principles.autonomy-tiers-missing" && item.severity === "advisory")).toBe(true);
    expect(data.subsystems).toEqual([{
      subsystem: "Engine",
      goal: "Deterministic authority",
      guardrail: "Pure core",
      gatePointer: "bun test",
      status: "active",
      target: "v7",
    }]);
    expect(data.decisionOverrideSummary).toEqual({ scanned: true, decisionsScanned: 1, overrideCount: 1 });
    expect(data.planboardSummary).toEqual({ present: true, openCandidates: 1, capturedCount: 0, grammarFindingsCount: 0 });
    for (const candidate of data.planboardCandidates) {
      expect(candidate.suggestedCommand.startsWith("mstar planboard add ") || candidate.suggestedCommand === "mstar harness init --compass").toBe(true);
      expect(candidate.suggestedCommand).not.toContain("--candidate");
    }
  });

  test("refuses symlinked compass paths with audit.health.symlink-refused", async () => {
    const { root } = tempRepo();
    const target = path.join(root, "outside.md");
    writeFileSync(target, "---\nname: design-principles\n---\n\n# External\n");
    const dir = path.join(root, ".agents", "skills", "design-principles");
    mkdirSync(dir, { recursive: true });
    symlinkSync(target, path.join(dir, "SKILL.md"));

    const result = await executeCommand("audit.health", { projectDir: root }, ctx(root));
    expect(result).toMatchObject({ status: "refused", code: "audit.health.symlink-refused", exitCode: 1 });
  });

  test("refuses missing project directory, missing harness directory, and undeclared launch directory", async () => {
    const { root } = tempRepo();
    const missingProject = await executeCommand("audit.health", { projectDir: path.join(root, "nope") }, ctx(root));
    expect(missingProject).toMatchObject({ status: "refused", code: "audit.health.project-missing", exitCode: 1 });

    const missingHarness = await executeCommand("audit.health", { projectDir: root, harness: path.join(root, "no-harness") }, ctx(root));
    expect(missingHarness).toMatchObject({ status: "refused", code: "audit.health.harness-missing", exitCode: 1 });

    const launch = await executeCommand("audit.health", {}, { ...ctx(root), launchDirectory: true });
    expect(launch).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2, details: { launch_directory: true } });
  });

  test("is registered as a read-only full-profile command absent from runtime", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "audit.health");
    expect(definition).toMatchObject({ id: "audit.health", cli: { path: ["audit", "health"] }, effects: ["read"] });
    expect(MAINTENANCE_TOOL_PROFILE).toContain("audit.health");
    expect(RUNTIME_TOOL_PROFILE).not.toContain("audit.health");
    expect(toolProfileOf("audit.health")).toBe("full");
  });
});

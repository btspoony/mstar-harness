import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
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
      async spawn() { throw new Error("audit override-review must not spawn a process"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

function receiptBlock(fields: Record<string, string>): string {
  return [
    "## Owner decision",
    "",
    "```yaml",
    ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "```",
    "",
  ].join("\n");
}

type Fixture = {
  root: string;
  harness: string;
  decisionsFile: string;
};

function createFixture(): Fixture {
  const root = tempDir("audit-override-settlement-");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root, stdio: "ignore" });
  writeFileSync(path.join(root, "README.md"), "# Fixture\n");
  execFileSync("git", ["add", "."], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root, stdio: "ignore" });
  const decisionsDir = path.join(root, ".agents", "decisions");
  mkdirSync(decisionsDir, { recursive: true });
  writeFileSync(path.join(decisionsDir, "principles.md"), "---\nkind: \"principles\"\n---\n\n# Principles\n\n## P1\n");
  const harness = path.join(root, ".mstar");
  const bundleDir = path.join(harness, "notes", "2026-12-30", "bundle-demo");
  mkdirSync(bundleDir, { recursive: true });
  const decisionsFile = path.join(bundleDir, "owner-decisions.md");
  writeFileSync(decisionsFile, [
    "# Owner Decisions",
    "",
    receiptBlock({
      decision_id: "dec-demo-1",
      receipt_id: "OD-001",
      bundle_id: "bundle-demo",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Tighten the demo guardrail.",
      decided_at: "2026-12-30T01:00:00.000Z",
    }),
  ].join("\n"));
  return { root, harness, decisionsFile };
}

type HealthData = {
  findings: Array<{ code: string; message: string }>;
  decisionOverrideSummary: { overrideCount: number };
  planboardCandidates: Array<{ title: string; reason: string; suggestedCommand: string }>;
};

type DriftData = {
  decisionOverrides?: unknown[];
};

type OverrideReviewData = {
  settled?: Record<string, unknown>;
  pending?: number;
};

function okData<T>(envelope: CommandEnvelope): T {
  if (envelope.status !== "ok") {
    throw new Error(`expected ok envelope, got ${envelope.status}: ${"message" in envelope ? envelope.message : ""}`);
  }
  return envelope.data as T;
}

function refusalText(envelope: CommandEnvelope): string {
  if (envelope.status === "ok") return "";
  const details = envelope.details ?? {};
  const detailsRecovery = typeof details.recovery === "string" ? details.recovery : "";
  return [envelope.message, envelope.recovery ?? "", detailsRecovery].join("\n");
}

function cliSpawnEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key === "MSTAR_HARNESS_DIR" || key === "MSTAR_CONTROL_ROOT" || key === "SDD_DIR" || key === "MSTAR_CLI_PROJECT_ROOT" || key === "INIT_CWD" || key === "DSH_SESSION_ID") continue;
    env[key] = value;
  }
  env.TZ = process.env.TZ ?? "UTC";
  return env;
}

describe("audit override-review settlement", () => {
  test("settles an active owner-decision override without editing owner-decisions.md", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    const beforeBytes = readFileSync(fixture.decisionsFile);

    const before = okData<HealthData>(await executeCommand("audit.health", { projectDir: fixture.root, harness: fixture.harness }, invocation));
    const pendingFinding = before.findings.find((entry) => entry.code === "decisions.decision-overrides-pending");
    expect(pendingFinding).toBeDefined();
    expect(pendingFinding?.message).toContain("mstar audit override-review");
    expect(before.decisionOverrideSummary.overrideCount).toBe(1);
    const pendingCandidate = before.planboardCandidates.find((entry) => entry.reason.includes("mstar audit override-review"));
    expect(pendingCandidate?.reason).toContain("mstar audit override-review");
    expect(pendingCandidate?.reason).toContain("active decision(s)");
    for (const flag of ["--decision-id", "--receipt-id", "--target-revision", "--reviewer", "--reason"]) {
      expect(pendingFinding?.message).toContain(flag);
      expect(pendingCandidate?.reason).toContain(flag);
    }
    expect(pendingCandidate?.suggestedCommand.startsWith("mstar planboard add ")).toBe(true);

    const settledEnvelope = await executeCommand("audit.override-review", {
      decisionId: "dec-demo-1",
      receiptId: "OD-001",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: fixture.harness,
    }, invocation);
    const settled = okData<OverrideReviewData>(settledEnvelope);
    expect(settled.settled).toMatchObject({
      decisionId: "dec-demo-1",
      receiptId: "OD-001",
      bundleId: "bundle-demo",
      decisionKey: "approve",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
    });
    expect(settled.pending).toBe(0);

    const after = okData<HealthData>(await executeCommand("audit.health", { projectDir: fixture.root, harness: fixture.harness }, invocation));
    expect(after.findings.some((entry) => entry.code === "decisions.decision-overrides-pending")).toBe(false);
    expect(after.decisionOverrideSummary.overrideCount).toBe(0);
    expect(after.planboardCandidates.some((entry) => entry.reason.includes("mstar audit override-review") || entry.suggestedCommand.includes("mstar audit override-review"))).toBe(false);

    const drift = okData<DriftData>(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, invocation));
    expect(drift.decisionOverrides).toEqual([]);
    expect(readFileSync(fixture.decisionsFile).equals(beforeBytes)).toBe(true);
  });

  test("alerts again when a new owner-decisions receipt is appended after settlement", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    const first = await executeCommand("audit.override-review", {
      decisionId: "dec-demo-1",
      receiptId: "OD-001",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: fixture.harness,
    }, invocation);
    expect(first.status).toBe("ok");

    const current = readFileSync(fixture.decisionsFile, "utf8");
    writeFileSync(fixture.decisionsFile, `${current}\n${receiptBlock({
      decision_id: "dec-demo-2",
      receipt_id: "OD-002",
      bundle_id: "bundle-demo",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Follow-up receipt after settlement.",
      decided_at: "2026-12-30T03:00:00.000Z",
    })}`);

    const health = okData<HealthData>(await executeCommand("audit.health", { projectDir: fixture.root, harness: fixture.harness }, invocation));
    expect(health.findings.some((entry) => entry.code === "decisions.decision-overrides-pending")).toBe(true);
    expect(health.decisionOverrideSummary.overrideCount).toBe(1);
    const drift = okData<DriftData>(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, invocation));
    expect(drift.decisionOverrides).toEqual([expect.objectContaining({ receiptId: "OD-002", decisionId: "dec-demo-2", targetRevision: "r1" })]);
  });

  test("alerts again when the receipt target revision changes after settlement", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    const first = await executeCommand("audit.override-review", {
      decisionId: "dec-demo-1",
      receiptId: "OD-001",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: fixture.harness,
    }, invocation);
    expect(first.status).toBe("ok");

    const original = readFileSync(fixture.decisionsFile, "utf8");
    writeFileSync(fixture.decisionsFile, original.replace('target_revision: "r1"', 'target_revision: "r2"'));

    const health = okData<HealthData>(await executeCommand("audit.health", { projectDir: fixture.root, harness: fixture.harness }, invocation));
    expect(health.findings.some((entry) => entry.code === "decisions.decision-overrides-pending")).toBe(true);
    expect(health.decisionOverrideSummary.overrideCount).toBe(1);
    const drift = okData<DriftData>(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, invocation));
    expect(drift.decisionOverrides).toEqual([expect.objectContaining({ receiptId: "OD-001", decisionId: "dec-demo-1", targetRevision: "r2" })]);
  });

  test("repeating the same settlement is idempotent", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    const args = {
      decisionId: "dec-demo-1",
      receiptId: "OD-001",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: fixture.harness,
    };
    expect((await executeCommand("audit.override-review", args, invocation)).status).toBe("ok");
    const repeated = await executeCommand("audit.override-review", args, invocation);
    expect(repeated.status).toBe("ok");

    const ledger = JSON.parse(readFileSync(path.join(fixture.harness, "decision-override-reviews.json"), "utf8")) as {
      reviews?: Array<{ decisionId: string; receiptId: string; targetRevision: string }>;
    };
    const matches = (ledger.reviews ?? []).filter(
      (entry) => entry.decisionId === "dec-demo-1" && entry.receiptId === "OD-001" && entry.targetRevision === "r1",
    );
    expect(matches).toHaveLength(1);
    const health = okData<HealthData>(await executeCommand("audit.health", { projectDir: fixture.root, harness: fixture.harness }, invocation));
    expect(health.decisionOverrideSummary.overrideCount).toBe(0);
  });

  test("refuses an unknown active receipt with recovery naming audit drift --include-decisions", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    const beforeBytes = readFileSync(fixture.decisionsFile);
    const refused = await executeCommand("audit.override-review", {
      decisionId: "dec-demo-1",
      receiptId: "OD-999",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: fixture.harness,
    }, invocation);
    expect(refused.status).toBe("refused");
    expect(refused.exitCode).not.toBe(0);
    expect(refusalText(refused)).toContain("mstar audit drift --include-decisions");
    expect(readFileSync(fixture.decisionsFile).equals(beforeBytes)).toBe(true);
  });

  test("publishes audit.override-review registration and reachable --help", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "audit.override-review");
    expect(definition).toMatchObject({ id: "audit.override-review", cli: { path: ["audit", "override-review"] } });
    expect(definition?.effects).toEqual(expect.arrayContaining(["read", "write"]));
    expect(definition?.description.toLowerCase()).toContain("override");
    const flags = definition?.cli.options.map((option) => option.flags).join("\n") ?? "";
    for (const flag of ["--decision-id", "--receipt-id", "--target-revision", "--reviewer", "--reason"]) {
      expect(flags).toContain(flag);
    }

    const cliEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../cli/src/index.ts");
    const help = spawnSync(process.execPath, ["run", cliEntry, "audit", "override-review", "--help"], {
      cwd: tempDir("audit-override-help-"),
      env: cliSpawnEnv(),
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(help.status).toBe(0);
    const output = `${help.stdout}\n${help.stderr}`;
    expect(output).toContain("audit override-review");
    expect(output.toLowerCase()).toContain("override");
    for (const flag of ["--decision-id", "--receipt-id", "--target-revision", "--reviewer", "--reason"]) {
      expect(output).toContain(flag);
    }
  }, { timeout: 90_000 });
});

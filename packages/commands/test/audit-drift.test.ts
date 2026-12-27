import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, toolProfileOf } from "../src/tool-profiles.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function context(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("audit drift must not spawn a process"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

type DriftData = {
  candidates: Array<{
    rootCauseKey: string;
    count: number;
    distinctSources: number;
    sources: string[];
    signals: { memos: number; issues: number; prFindings: number };
    carrier: string;
    targetSketch: string;
  }>;
  skipped: Array<{ rootCauseKey: string; count: number; distinctSources: number; reason: string }>;
  totals: { memosScanned: number; issuesScanned: number; prFindingsScanned: number };
};

function okData(envelope: CommandEnvelope): DriftData {
  if (envelope.status !== "ok") {
    throw new Error(`expected ok envelope, got ${envelope.status}: ${"message" in envelope ? envelope.message : ""}`);
  }
  return envelope.data as DriftData;
}

async function issueHarness(): Promise<{ root: string; harness: string }> {
  const root = tempRoot("audit-drift-");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  await ensureCollaborationAuthority({ harnessDir: harness });
  await (await initializeStore({ harnessDir: harness })).close();
  return { root, harness };
}

async function seedIssue(
  invocation: InvocationContext,
  harness: string,
  base: { title: string; sourceIdentity: string; rootCauseKey: string; acceptanceKey: string; location: string },
  occurrenceKeys: readonly string[],
  operationPrefix: string,
): Promise<void> {
  const [firstKey, ...rest] = occurrenceKeys;
  const capture = {
    title: base.title,
    kind: "bug",
    severity: "high",
    impact: "synthetic impact",
    acceptance: "synthetic acceptance",
    sourceIdentity: base.sourceIdentity,
    rootCauseKey: base.rootCauseKey,
    acceptanceKey: base.acceptanceKey,
    occurrenceKey: firstKey,
    sourceKind: "qc",
    location: base.location,
    observedBehavior: "synthetic observed behavior",
    evidence: ["synthetic-evidence"],
    discoveredAt: "2026-12-27T10:00:00Z",
  };
  const added = await executeCommand("issue.add", { harness, actor: "pm", operationId: `${operationPrefix}-capture`, payload: capture }, invocation);
  if (added.status !== "ok") throw new Error(`issue.add failed: ${added.status} ${"message" in added ? added.message : ""}`);
  const issueId = (added.data as { issueId: string }).issueId;
  for (const [index, occurrenceKey] of rest.entries()) {
    const appended = await executeCommand("issue.occurrence", {
      harness,
      id: issueId,
      actor: "pm",
      operationId: `${operationPrefix}-occ-${index + 2}`,
      payload: {
        sourceIdentity: base.sourceIdentity,
        rootCauseKey: base.rootCauseKey,
        acceptanceKey: base.acceptanceKey,
        occurrenceKey,
        sourceKind: "qc",
        location: base.location,
        observedBehavior: "synthetic observed behavior",
        evidence: ["synthetic-evidence"],
        discoveredAt: "2026-12-27T10:00:00Z",
      },
    }, invocation);
    if (appended.status !== "ok") throw new Error(`issue.occurrence failed: ${appended.status} ${"message" in appended ? appended.message : ""}`);
  }
}

function writeMemo(harness: string, workflow: string, memoId: string, frontMatter: Record<string, string>, finding: string): void {
  const steeringDir = path.join(harness, "evidence", workflow, "steering");
  mkdirSync(steeringDir, { recursive: true });
  const lines = [
    "---",
    ...Object.entries(frontMatter).map(([key, value]) => `${key}: ${value}`),
    "---",
    "",
    `# Steering Memo ${memoId}`,
    "",
    `- workflow_id: ${workflow}`,
    "",
    "## Finding",
    "",
    finding,
    "",
  ];
  writeFileSync(path.join(steeringDir, `${memoId}.md`), lines.join("\n"));
}

type Snapshot = Map<string, string>;

function snapshotTree(root: string): Snapshot {
  const snapshot: Snapshot = new Map();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) snapshot.set(path.relative(root, full), readFileSync(full).toString("base64"));
    }
  };
  walk(root);
  return snapshot;
}

async function driftFixture(): Promise<{ root: string; harness: string; findingsFile: string }> {
  const { root, harness } = await issueHarness();
  const invocation = context(root);
  writeMemo(harness, "wf-alpha", "memo-001", { verdict: "impl-drift", disposition: "pending", root_cause_key: "lint.comment.unclassified" }, "A comment restates the code.");
  writeMemo(harness, "wf-beta", "memo-001", { verdict: "impl-drift", disposition: "pending", counterexample: "lint.comment.unclassified recurs in another workflow" }, "Generic prose without a code token.");
  writeMemo(harness, "wf-delta", "memo-001", { verdict: "impl-drift", disposition: "pending" }, "test.fixture.drift appears once.");
  writeMemo(harness, "wf-epsilon", "memo-001", { verdict: "impl-drift", disposition: "pending" }, "A prose-only finding without a stable dotted token.");
  await seedIssue(invocation, harness, {
    title: "Comment restates code",
    sourceIdentity: "qc/run-1",
    rootCauseKey: "lint.comment.unclassified",
    acceptanceKey: "accept-1",
    location: "packages/example/src/a.ts:12",
  }, ["occ-1", "occ-2"], "drift-a");
  await seedIssue(invocation, harness, {
    title: "No-op fix",
    sourceIdentity: "qc/run-2",
    rootCauseKey: "review.no-op-fix",
    acceptanceKey: "accept-2",
    location: "packages/example/src/b.ts:4",
  }, ["occ-3", "occ-4"], "drift-b");
  const findingsFile = path.join(root, "pr-findings.json");
  writeFileSync(findingsFile, JSON.stringify({
    findings: [{
      rootCauseKey: "lint.comment.unclassified",
      pr: 42,
      source: "bot",
      location: "packages/example/src/a.ts:12",
      observedBehavior: "comment restates code",
    }],
  }));
  return { root, harness, findingsFile };
}

describe("audit.drift contract", () => {
  test("clusters cross-workflow memos, issue occurrences and PR findings into one candidate", async () => {
    const fixture = await driftFixture();
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(data.candidates).toEqual([{
      rootCauseKey: "lint.comment.unclassified",
      count: 5,
      distinctSources: 4,
      sources: ["42:bot", expect.stringMatching(/^I-\d+:qc\/run-1$/), "wf-alpha", "wf-beta"],
      signals: { memos: 2, issues: 2, prFindings: 1 },
      carrier: "lint",
      targetSketch: expect.stringContaining("packages/example/src/a.ts:12"),
    }]);
    expect(data.totals).toEqual({ memosScanned: 4, issuesScanned: 4, prFindingsScanned: 1 });
  });

  test("skips single-occurrence, single-source and keyless clusters with reasons", async () => {
    const fixture = await driftFixture();
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(data.skipped).toContainEqual({ rootCauseKey: "test.fixture.drift", count: 1, distinctSources: 1, reason: "single-occurrence" });
    expect(data.skipped).toContainEqual({ rootCauseKey: "review.no-op-fix", count: 2, distinctSources: 1, reason: "single-source" });
    expect(data.skipped).toContainEqual({ rootCauseKey: "", count: 1, distinctSources: 1, reason: "no-root-cause-key" });
  });

  test("missing or invalid --pr-findings refuses with a named code and recovery", async () => {
    const root = tempRoot("audit-drift-refusal-");
    const harness = path.join(root, "harness");
    mkdirSync(harness, { recursive: true });

    const missing = await executeCommand("audit.drift", { harness, prFindings: path.join(root, "absent.json") }, context(root));
    expect(missing).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-missing", exitCode: 1 });
    if (missing.status !== "ok") {
      expect(String(missing.details?.recovery)).toContain("mstar audit drift");
      expect(missing.message).toContain("Recovery:");
    }

    const invalidJson = path.join(root, "invalid.json");
    writeFileSync(invalidJson, "not json");
    const invalid = await executeCommand("audit.drift", { harness, prFindings: invalidJson }, context(root));
    expect(invalid).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-invalid", exitCode: 1 });
    if (invalid.status !== "ok") {
      expect(invalid.message).toContain("not valid JSON");
      expect(String(invalid.details?.recovery)).toContain("mstar audit drift");
    }

    const missingField = path.join(root, "missing-field.json");
    writeFileSync(missingField, JSON.stringify([{ pr: 42 }]));
    const malformed = await executeCommand("audit.drift", { harness, prFindings: missingField }, context(root));
    expect(malformed).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-invalid", exitCode: 1 });
    if (malformed.status !== "ok") expect(malformed.message).toContain("findings[0].rootCauseKey");

    const bareArray = path.join(root, "bare.json");
    writeFileSync(bareArray, JSON.stringify([{ rootCauseKey: "lint.single.example", pr: 7 }]));
    const accepted = okData(await executeCommand("audit.drift", { harness, prFindings: bareArray }, context(root)));
    expect(accepted.skipped).toContainEqual({ rootCauseKey: "lint.single.example", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("leaves fixture files unchanged", async () => {
    const fixture = await driftFixture();
    const before = snapshotTree(fixture.root);
    okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(snapshotTree(fixture.root)).toEqual(before);
  });

  test("is a read-only maintenance-profile command absent from runtime", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "audit.drift");
    expect(definition).toMatchObject({ id: "audit.drift", cli: { path: ["audit", "drift"] }, effects: ["read"] });
    expect(MAINTENANCE_TOOL_PROFILE).toContain("audit.drift");
    expect(RUNTIME_TOOL_PROFILE).not.toContain("audit.drift");
    expect(toolProfileOf("audit.drift")).toBe("full");
  });
});

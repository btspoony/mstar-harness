import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { setCollaborationSnapshotCopyHookForTest } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { MAINTENANCE_TOOL_PROFILE, RUNTIME_TOOL_PROFILE, toolProfileOf } from "../src/tool-profiles.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const ORIGINAL_HOME = process.env.HOME;
const roots: string[] = [];
let homeSpy: { mockRestore(): void } | undefined;

afterEach(() => {
  homeSpy?.mockRestore();
  homeSpy = undefined;
  if (ORIGINAL_HOME === undefined) delete process.env.HOME;
  else process.env.HOME = ORIGINAL_HOME;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(prefix: string): string {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(root);
  const home = path.join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  homeSpy?.mockRestore();
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  process.env.HOME = home;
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

async function issueHarness(options: {
  origin?: string;
  includeOrigin?: { url: string; mode: "include" | "includeIf" | "onbranch" };
  harnessSubdir?: string;
  withCollaboration?: boolean;
} = {}): Promise<{ root: string; home: string; harness: string }> {
  const root = tempRoot("audit-drift-");
  const home = process.env.HOME!;
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  const effectiveOrigin = options.origin ?? options.includeOrigin?.url;
  let mstarc = `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`;
  if (effectiveOrigin !== undefined) {
    const bare = path.join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare], { stdio: "ignore" });
    execFileSync("git", ["config", `url.${bare}.insteadOf`, effectiveOrigin], { cwd: root });
    if (options.includeOrigin === undefined) {
      execFileSync("git", ["remote", "add", "origin", effectiveOrigin], { cwd: root });
    } else {
      mstarc = "[collaboration]\nmode=local\n";
      const included = path.join(root, ".git", "included-origin.gitconfig");
      writeFileSync(included, `[remote "origin"]\n\turl = ${effectiveOrigin}\n`);
      const configPath = path.join(root, ".git", "config");
      if (options.includeOrigin.mode === "include") {
        const includeDir = path.join(root, ".git", "config dir");
        mkdirSync(includeDir, { recursive: true });
        writeFileSync(path.join(includeDir, "included-origin.gitconfig"), `[remote "origin"]\n\turl = ${effectiveOrigin}\n`);
        writeFileSync(path.join(includeDir, "nested.gitconfig"), "[include]\n\tpath = \"included-origin.gitconfig\"\n");
        appendFileSync(configPath, "\n[include]\n\tpath = \"config dir/nested.gitconfig\"\n");
      } else if (options.includeOrigin.mode === "includeIf") {
        writeFileSync(path.join(root, ".git", "ignored-origin.gitconfig"), "[remote \"origin\"]\n\turl = https://github.com/acme/ignored-drift.git\n");
        appendFileSync(
          configPath,
          `\n[includeIf "gitdir:${realpathSync(path.join(root, ".git"))}"]\n\tpath = included-origin.gitconfig\n[includeIf "gitdir:/nonexistent/other/"]\n\tpath = ignored-origin.gitconfig\n`,
        );
      } else {
        writeFileSync(path.join(root, ".git", "ignored-origin.gitconfig"), "[remote \"origin\"]\n\turl = https://github.com/acme/ignored-drift.git\n");
        appendFileSync(
          configPath,
          "\n[includeIf \"onbranch:main\"]\n\tpath = included-origin.gitconfig\n[includeIf \"onbranch:feature/other\"]\n\tpath = ignored-origin.gitconfig\n",
        );
      }
    }
  }
  writeFileSync(path.join(root, ".mstarc"), mstarc);
  const harness = path.join(root, options.harnessSubdir ?? ".mstar");
  mkdirSync(harness, { recursive: true });
  if (options.withCollaboration !== false) await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, home, harness };
}

type SeededIssue = Readonly<{ issueId: string; revision: number }>;

async function seedIssue(
  invocation: InvocationContext,
  harness: string,
  base: { title: string; sourceIdentity: string; rootCauseKey: string; acceptanceKey: string; location: string },
  occurrenceKeys: readonly string[],
  operationPrefix: string,
): Promise<SeededIssue> {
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
  const receipt = added.data as SeededIssue;
  let revision = receipt.revision;
  for (const [index, occurrenceKey] of rest.entries()) {
    const appended = await executeCommand("issue.occurrence", {
      harness,
      id: receipt.issueId,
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
    revision = (appended.data as { revision: number }).revision;
  }
  return { issueId: receipt.issueId, revision };
}

function writeMemo(harness: string, workflow: string, memoId: string, frontMatter: string, finding: string): void {
  const steeringDir = path.join(harness, "evidence", workflow, "steering");
  mkdirSync(steeringDir, { recursive: true });
  const lines = [
    "---",
    frontMatter.trimEnd(),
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

function relativeFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(path.relative(root, full));
    }
  };
  walk(root);
  return files.sort();
}

function laneDirectory(home: string): string {
  const repos = path.join(home, ".mstar", "repos");
  const directories: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name === "collaboration.db") directories.push(dir);
    }
  };
  walk(repos);
  expect(directories).toHaveLength(1);
  return directories[0]!;
}

async function runWithoutChildProcess<T>(root: string, fn: () => Promise<T>): Promise<{ value: T; gitCalls: string[] }> {
  const bin = path.join(root, "fake-bin");
  mkdirSync(bin, { recursive: true });
  const log = path.join(root, "fake-git.log");
  const script = path.join(bin, "git");
  writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 1\n`);
  chmodSync(script, 0o755);
  const originalPath = process.env.PATH;
  process.env.PATH = bin;
  try {
    const value = await fn();
    const gitCalls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line !== "") : [];
    return { value, gitCalls };
  } finally {
    process.env.PATH = originalPath;
  }
}

async function driftFixture(options: { origin?: string } = {}): Promise<{ root: string; home: string; harness: string; findingsFile: string; prFindings: unknown }> {
  const { root, home, harness } = await issueHarness(options);
  const invocation = context(root);
  writeMemo(harness, "wf-alpha", "memo-001", "verdict: impl-drift\ndisposition: pending\nroot_cause_key: lint.comment.unclassified", "A comment restates the code.");
  writeMemo(harness, "wf-beta", "memo-001", "verdict: impl-drift\ndisposition: pending\ncounterexample: lint.comment.unclassified recurs in another workflow", "Generic prose without a code token.");
  writeMemo(harness, "wf-delta", "memo-001", "verdict: impl-drift\ndisposition: pending", "test.fixture.drift appears once.");
  writeMemo(harness, "wf-epsilon", "memo-001", "verdict: impl-drift\ndisposition: pending", "A prose-only finding without a stable dotted token.");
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
  const prFindings = {
    findings: [{
      rootCauseKey: "lint.comment.unclassified",
      pr: 42,
      source: "bot",
      location: "packages/example/src/a.ts:12",
      observedBehavior: "comment restates code",
    }],
  };
  writeFileSync(findingsFile, JSON.stringify(prFindings));
  return { root, home, harness, findingsFile, prFindings };
}

describe("audit.drift contract", () => {
  test("clusters cross-workflow memos, issue occurrences and PR findings into one candidate", async () => {
    const fixture = await driftFixture();
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(data.candidates).toEqual([{
      rootCauseKey: "lint.comment.unclassified",
      count: 5,
      distinctSources: 4,
      sources: ["42", expect.stringMatching(/^I-\d+:qc\/run-1$/), "wf-alpha", "wf-beta"],
      reviewers: ["bot"],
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

  test("never launches git or any child process when an origin remote is configured", async () => {
    const fixture = await driftFixture({ origin: "https://github.com/acme/synthetic-drift.git" });
    const { value, gitCalls } = await runWithoutChildProcess(fixture.root, () =>
      executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)),
    );
    const data = okData(value);
    expect(gitCalls).toEqual([]);
    expect(data.candidates).toContainEqual(expect.objectContaining({
      rootCauseKey: "lint.comment.unclassified",
      count: 5,
      distinctSources: 4,
    }));
  });

  test("reads a clean lane without creating sidecars and leaves fixture state unchanged", async () => {
    const fixture = await driftFixture();
    const laneDir = laneDirectory(fixture.home);
    const beforeLaneFiles = readdirSync(laneDir).sort();
    expect(beforeLaneFiles).toEqual(["collaboration.db"]);
    const beforeFiles = relativeFiles(fixture.root);

    const first = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(readdirSync(laneDir).sort()).toEqual(beforeLaneFiles);
    expect(relativeFiles(fixture.root)).toEqual(beforeFiles);
    expect(JSON.parse(readFileSync(fixture.findingsFile, "utf8"))).toEqual(fixture.prFindings);
    const second = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: fixture.findingsFile }, context(fixture.root)));
    expect(second).toEqual(first);
  });

  test("scans occurrences from a collaboration lane even when the execution store is absent", async () => {
    const fixture = await issueHarness({});
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Lane-only issue",
      sourceIdentity: "qc/lane-only",
      rootCauseKey: "lint.lane.only",
      acceptanceKey: "accept-lane",
      location: "packages/example/src/lane.ts:1",
    }, ["occ-lane"], "lane-only");
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, invocation));
    expect(data.totals.issuesScanned).toBe(1);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.lane.only", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("treats an absent collaboration lane as zero issues even when an execution store exists", async () => {
    const fixture = await issueHarness({ withCollaboration: false });
    expect(existsSync(path.join(fixture.home, ".mstar"))).toBe(false);
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root)));
    expect(data.totals.issuesScanned).toBe(0);
    expect(data.skipped).toEqual([]);
  });

  test("preserves typed issue-store errors instead of collapsing them to command.internal", async () => {
    const fixture = await issueHarness();
    const laneDir = laneDirectory(fixture.home);
    writeFileSync(path.join(laneDir, "collaboration.db"), "not a sqlite database");
    const result = await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root));
    expect(result.status).toBe("refused");
    if (result.status === "ok") throw new Error("expected a refused envelope");
    expect(result.code).not.toBe("command.internal");
    expect(result.code.startsWith("collaboration.") || result.code === "store.corrupt" || result.code === "store.unreadable").toBe(true);
    expect(String(result.details?.recovery)).toContain("mstar audit drift");
  });

  test("retries a coherent snapshot when a writer commits and checkpoints between copy stages", async () => {
    const fixture = await issueHarness({});
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Snapshot issue",
      sourceIdentity: "qc/snapshot",
      rootCauseKey: "lint.snapshot.pre",
      acceptanceKey: "accept-snapshot",
      location: "packages/example/src/snapshot.ts:1",
    }, ["occ-snapshot"], "snapshot");
    const laneDir = laneDirectory(fixture.home);
    const laneDb = path.join(laneDir, "collaboration.db");
    const writer = new DatabaseSync(laneDb);
    try {
      writer.exec("pragma journal_mode=wal");
      writer.exec("update collaboration_meta set revision = revision where id = 1");
      const beforeLane = readdirSync(laneDir).sort();
      expect(beforeLane).toContain("collaboration.db-wal");
      const seen: string[] = [];
      setCollaborationSnapshotCopyHookForTest((stage, attempt) => {
        seen.push(`${stage}:${String(attempt)}`);
        if (stage === "after-database" && attempt === 1) {
          writer.prepare("update occurrences set root_cause_key = ? where root_cause_key = ?").run("lint.snapshot.post", "lint.snapshot.pre");
          writer.exec("pragma wal_checkpoint(TRUNCATE)");
        }
      });
      const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, invocation));
      expect(seen).toContain("after-database:1");
      expect(seen).toContain("after-database:2");
      expect(data.skipped).toEqual([{ rootCauseKey: "lint.snapshot.post", count: 1, distinctSources: 1, reason: "single-occurrence" }]);
      expect(readdirSync(laneDir).sort()).toEqual(beforeLane);
    } finally {
      setCollaborationSnapshotCopyHookForTest(undefined);
      writer.close();
    }
  });

  test("counts distinct PRs as distinct sources regardless of colon-bearing source names", async () => {
    const fixture = await issueHarness({});
    const findingsFile = path.join(fixture.root, "colon-findings.json");
    writeFileSync(findingsFile, JSON.stringify([
      { rootCauseKey: "lint.source.boundary", pr: "42", source: "bot:run-1" },
      { rootCauseKey: "lint.source.boundary", pr: "42:bot", source: "run-1" },
    ]));
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: findingsFile }, context(fixture.root)));
    expect(data.candidates).toEqual([expect.objectContaining({
      rootCauseKey: "lint.source.boundary",
      count: 2,
      distinctSources: 2,
      sources: ["42", "42:bot"],
      reviewers: ["bot:run-1", "run-1"],
      signals: { memos: 0, issues: 0, prFindings: 2 },
    })]);
  });

  test("counts one PR with different reviewers as a single source", async () => {
    const fixture = await issueHarness({});
    const findingsFile = path.join(fixture.root, "same-pr-findings.json");
    writeFileSync(findingsFile, JSON.stringify([
      { rootCauseKey: "lint.source.same-pr", pr: "42", source: "bot:a" },
      { rootCauseKey: "lint.source.same-pr", pr: "42", source: "bot:b" },
    ]));
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: findingsFile }, context(fixture.root)));
    expect(data.candidates).toEqual([]);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.source.same-pr", count: 2, distinctSources: 1, reason: "single-source" });
  });

  test("marks non-prose candidates without a supplied location as unresolved targets", async () => {
    const fixture = await issueHarness({});
    writeMemo(fixture.harness, "wf-one", "memo-001", "verdict: impl-drift\ndisposition: pending\nroot_cause_key: lint.comment.unclassified", "First memo.");
    writeMemo(fixture.harness, "wf-two", "memo-001", "verdict: impl-drift\ndisposition: pending\nroot_cause_key: lint.comment.unclassified", "Second memo.");
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root)));
    expect(data.candidates).toEqual([expect.objectContaining({
      rootCauseKey: "lint.comment.unclassified",
      count: 2,
      distinctSources: 2,
      carrier: "lint",
      targetSketch: "unresolved target \u2014 lint rule for lint.comment.unclassified; locate the target file before promotion",
    })]);
  });

  test("scans a custom harness directory inside the repository", async () => {
    const fixture = await issueHarness({ harnessSubdir: "custom", withExecutionStore: false });
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Custom harness issue",
      sourceIdentity: "qc/custom",
      rootCauseKey: "lint.custom.harness",
      acceptanceKey: "accept-custom",
      location: "packages/example/src/custom.ts:1",
    }, ["occ-custom"], "custom-harness");
    const { value, gitCalls } = await runWithoutChildProcess(fixture.root, () =>
      executeCommand("audit.drift", { harness: fixture.harness }, invocation),
    );
    expect(gitCalls).toEqual([]);
    const data = okData(value);
    expect(data.totals.issuesScanned).toBe(1);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.custom.harness", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("resolves origin from an included Git config file", async () => {
    const fixture = await issueHarness({
      includeOrigin: { url: "https://github.com/acme/included-drift.git", mode: "include" },
      withExecutionStore: false,
    });
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Included origin issue",
      sourceIdentity: "qc/included",
      rootCauseKey: "lint.included.origin",
      acceptanceKey: "accept-included",
      location: "packages/example/src/included.ts:1",
    }, ["occ-included"], "included-origin");
    const { value, gitCalls } = await runWithoutChildProcess(fixture.root, () =>
      executeCommand("audit.drift", { harness: fixture.harness }, invocation),
    );
    expect(gitCalls).toEqual([]);
    const data = okData(value);
    expect(data.totals.issuesScanned).toBe(1);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.included.origin", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("resolves origin through a matching includeIf gitdir condition only", async () => {
    const fixture = await issueHarness({
      includeOrigin: { url: "https://github.com/acme/conditional-drift.git", mode: "includeIf" },
      withExecutionStore: false,
    });
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Conditional origin issue",
      sourceIdentity: "qc/conditional",
      rootCauseKey: "lint.conditional.origin",
      acceptanceKey: "accept-conditional",
      location: "packages/example/src/conditional.ts:1",
    }, ["occ-conditional"], "conditional-origin");
    const { value, gitCalls } = await runWithoutChildProcess(fixture.root, () =>
      executeCommand("audit.drift", { harness: fixture.harness }, invocation),
    );
    expect(gitCalls).toEqual([]);
    const data = okData(value);
    expect(data.totals.issuesScanned).toBe(1);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.conditional.origin", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("resolves origin through an onbranch includeIf condition only", async () => {
    const fixture = await issueHarness({
      includeOrigin: { url: "https://github.com/acme/onbranch-drift.git", mode: "onbranch" },
      withExecutionStore: false,
    });
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "Onbranch origin issue",
      sourceIdentity: "qc/onbranch",
      rootCauseKey: "lint.onbranch.origin",
      acceptanceKey: "accept-onbranch",
      location: "packages/example/src/onbranch.ts:1",
    }, ["occ-onbranch"], "onbranch-origin");
    const { value, gitCalls } = await runWithoutChildProcess(fixture.root, () =>
      executeCommand("audit.drift", { harness: fixture.harness }, invocation),
    );
    expect(gitCalls).toEqual([]);
    const data = okData(value);
    expect(data.totals.issuesScanned).toBe(1);
    expect(data.skipped).toContainEqual({ rootCauseKey: "lint.onbranch.origin", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("refuses omitted --harness and relative --pr-findings on a launch-directory connection", async () => {
    const fixture = await issueHarness({});
    const launchContext: InvocationContext = { ...context(fixture.root), launchDirectory: true };
    const omitted = await executeCommand("audit.drift", {}, launchContext);
    expect(omitted).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2, details: { launch_directory: true } });
    if (omitted.status !== "ok") {
      expect(omitted.message).toContain("the harness root to mine would come from this invocation's working directory");
      expect(String(omitted.details?.recovery)).toContain("mstar mcp --workspace");
    }
    const absolute = await executeCommand("audit.drift", { harness: fixture.harness }, launchContext);
    expect(absolute.status).toBe("ok");
    const relative = await executeCommand("audit.drift", { harness: fixture.harness, prFindings: "relative.json" }, launchContext);
    expect(relative).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2, details: { launch_directory: true } });
    if (relative.status !== "ok") expect(relative.message).toContain("the PR findings file would resolve against this invocation's working directory");
  });

  test("reads committed WAL data without touching the lane sidecars", async () => {
    const fixture = await issueHarness({});
    const invocation = context(fixture.root);
    await seedIssue(invocation, fixture.harness, {
      title: "WAL base issue",
      sourceIdentity: "qc/wal",
      rootCauseKey: "lint.wal.base",
      acceptanceKey: "accept-wal",
      location: "packages/example/src/wal.ts:1",
    }, ["occ-wal"], "wal-base");
    const laneDir = laneDirectory(fixture.home);
    const laneDb = path.join(laneDir, "collaboration.db");
    const writer = new DatabaseSync(laneDb);
    try {
      writer.exec("pragma journal_mode=wal");
      writer.prepare("update occurrences set root_cause_key = ? where root_cause_key = ?").run("lint.wal.visible", "lint.wal.base");
      expect(existsSync(`${laneDb}-wal`)).toBe(true);
      const before = readdirSync(laneDir).sort();
      const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, invocation));
      expect(data.skipped).toContainEqual({ rootCauseKey: "lint.wal.visible", count: 1, distinctSources: 1, reason: "single-occurrence" });
      expect(data.skipped.map((entry) => entry.rootCauseKey)).not.toContain("lint.wal.base");
      expect(readdirSync(laneDir).sort()).toEqual(before);
    } finally {
      writer.close();
    }
  });

  test("scans occurrences on closed issues too", async () => {
    const fixture = await issueHarness({});
    const invocation = context(fixture.root);
    const seeded = await seedIssue(invocation, fixture.harness, {
      title: "Closed issue drift",
      sourceIdentity: "qc/closed",
      rootCauseKey: "closed.root.cause",
      acceptanceKey: "accept-closed",
      location: "packages/example/src/closed.ts:3",
    }, ["occ-closed"], "closed-issue");
    const closed = await executeCommand("issue.close", {
      harness: fixture.harness,
      id: seeded.issueId,
      actor: "pm",
      expect: seeded.revision,
      disposition: "resolved",
      payload: { reason: "synthetic fix verified", references: ["synthetic/evidence.md"], alignmentRef: "synthetic acceptance record" },
    }, invocation);
    expect(closed).toMatchObject({ status: "ok" });
    const findingsFile = path.join(fixture.root, "closed-findings.json");
    writeFileSync(findingsFile, JSON.stringify({
      findings: [{ rootCauseKey: "closed.root.cause", pr: 77, source: "bot", location: "packages/example/src/closed.ts:3" }],
    }));
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: findingsFile }, invocation));
    expect(data.candidates).toContainEqual(expect.objectContaining({
      rootCauseKey: "closed.root.cause",
      count: 2,
      distinctSources: 2,
      signals: { memos: 0, issues: 1, prFindings: 1 },
    }));
  });

  test("forms a candidate from two distinct issues with one occurrence each", async () => {
    const fixture = await issueHarness({});
    const invocation = context(fixture.root);
    const first = await seedIssue(invocation, fixture.harness, {
      title: "Cross issue one",
      sourceIdentity: "qc/run-a",
      rootCauseKey: "cross.issue.drift",
      acceptanceKey: "accept-a",
      location: "packages/example/src/c.ts:1",
    }, ["occ-a"], "cross-a");
    const second = await seedIssue(invocation, fixture.harness, {
      title: "Cross issue two",
      sourceIdentity: "qc/run-b",
      rootCauseKey: "cross.issue.drift",
      acceptanceKey: "accept-b",
      location: "packages/example/src/c.ts:2",
    }, ["occ-b"], "cross-b");
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, invocation));
    expect(data.candidates).toEqual([expect.objectContaining({
      rootCauseKey: "cross.issue.drift",
      count: 2,
      distinctSources: 2,
      sources: [`${first.issueId}:qc/run-a`, `${second.issueId}:qc/run-b`],
      signals: { memos: 0, issues: 2, prFindings: 0 },
    })]);
  });

  test("uses root_cause_key over a multiline counterexample and the Finding", async () => {
    const fixture = await issueHarness({});
    writeMemo(
      fixture.harness,
      "wf-one",
      "memo-001",
      [
        "verdict: impl-drift",
        "disposition: pending",
        "root_cause_key: explicit.key.wins",
        "counterexample: |",
        "  A multiline counterexample mentioning counter.key.loses",
        "  on a second line.",
      ].join("\n"),
      "finding.key.loses appears here.",
    );
    writeMemo(
      fixture.harness,
      "wf-two",
      "memo-001",
      [
        "verdict: impl-drift",
        "disposition: pending",
        "counterexample: |",
        "  First line without a key.",
        "  counter.multiline.wins appears on the second line.",
      ].join("\n"),
      "finding.second.loses appears here.",
    );
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root)));
    expect(data.totals.memosScanned).toBe(2);
    expect(data.skipped).toContainEqual({ rootCauseKey: "explicit.key.wins", count: 1, distinctSources: 1, reason: "single-occurrence" });
    expect(data.skipped).toContainEqual({ rootCauseKey: "counter.multiline.wins", count: 1, distinctSources: 1, reason: "single-occurrence" });
    expect(data.skipped.map((entry) => entry.rootCauseKey)).not.toContain("counter.key.loses");
    expect(data.skipped.map((entry) => entry.rootCauseKey)).not.toContain("finding.key.loses");
    expect(data.skipped.map((entry) => entry.rootCauseKey)).not.toContain("finding.second.loses");
  });

  test("missing or invalid --pr-findings refuses with a named code and recovery", async () => {
    const fixture = await issueHarness();
    const root = fixture.root;
    const missing = await executeCommand("audit.drift", { harness: fixture.harness, prFindings: path.join(root, "absent.json") }, context(root));
    expect(missing).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-missing", exitCode: 1 });
    if (missing.status !== "ok") {
      expect(String(missing.details?.recovery)).toContain("mstar audit drift");
      expect(missing.message).toContain("Recovery:");
    }

    const invalidJson = path.join(root, "invalid.json");
    writeFileSync(invalidJson, "not json");
    const invalid = await executeCommand("audit.drift", { harness: fixture.harness, prFindings: invalidJson }, context(root));
    expect(invalid).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-invalid", exitCode: 1 });
    if (invalid.status !== "ok") {
      expect(invalid.message).toContain("not valid JSON");
      expect(String(invalid.details?.recovery)).toContain("mstar audit drift");
    }

    const missingField = path.join(root, "missing-field.json");
    writeFileSync(missingField, JSON.stringify([{ pr: 42 }]));
    const malformed = await executeCommand("audit.drift", { harness: fixture.harness, prFindings: missingField }, context(root));
    expect(malformed).toMatchObject({ status: "refused", code: "audit.drift.pr-findings-invalid", exitCode: 1 });
    if (malformed.status !== "ok") expect(malformed.message).toContain("findings[0].rootCauseKey");

    const bareArray = path.join(root, "bare.json");
    writeFileSync(bareArray, JSON.stringify([{ rootCauseKey: "lint.single.example", pr: 7 }]));
    const accepted = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: bareArray }, context(root)));
    expect(accepted.skipped).toContainEqual({ rootCauseKey: "lint.single.example", count: 1, distinctSources: 1, reason: "single-occurrence" });
  });

  test("preserves the typed remote-mode recovery verbatim", async () => {
    const root = tempRoot("audit-drift-remote-");
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/remote-drift.git"], { cwd: root });
    writeFileSync(path.join(root, ".mstarc"), "[collaboration]\nmode=remote\n");
    const harness = path.join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const typedRecovery = "Run the drift miner against a local or mirror collaboration checkout, or supply PR findings through --pr-findings; nothing was read or modified.";
    const result = await executeCommand("audit.drift", { harness }, context(root));
    expect(result).toMatchObject({ status: "refused", code: "collaboration.mode-unavailable", exitCode: 1 });
    if (result.status === "ok") throw new Error("expected a refused envelope");
    expect(result.details?.recovery).toBe(typedRecovery);
    expect(result.message).toContain(`Recovery: ${typedRecovery}`);
    expect(result.message).not.toContain("Correct the reported issue-store condition");
  });

  test("missing or non-directory --harness refuses audit.drift.harness-missing", async () => {
    const root = tempRoot("audit-drift-harness-");
    const file = path.join(root, "not-a-directory");
    writeFileSync(file, "fixture");
    for (const harness of [path.join(root, "absent"), file]) {
      const result = await executeCommand("audit.drift", { harness }, context(root));
      expect(result).toMatchObject({ status: "refused", code: "audit.drift.harness-missing", exitCode: 1 });
      if (result.status !== "ok") {
        expect(result.message).toContain("harness root not found");
        expect(String(result.details?.recovery)).toContain("mstar audit drift");
      }
    }
  });

  test("is a read-only maintenance-profile command absent from runtime", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "audit.drift");
    expect(definition).toMatchObject({ id: "audit.drift", cli: { path: ["audit", "drift"] }, effects: ["read"] });
    expect(MAINTENANCE_TOOL_PROFILE).toContain("audit.drift");
    expect(RUNTIME_TOOL_PROFILE).not.toContain("audit.drift");
    expect(toolProfileOf("audit.drift")).toBe("full");
  });

  test("maps non-automatable recurring judgment keys to skill carrier after earlier rungs", async () => {
    const fixture = await issueHarness();
    const findingsFile = path.join(fixture.root, "skill-carrier-findings.json");
    writeFileSync(findingsFile, JSON.stringify([
      { rootCauseKey: "workflow.review.judgment", pr: 11, source: "bot", location: "docs/guide.md:10" },
      { rootCauseKey: "workflow.review.judgment", pr: 12, source: "bot", location: "docs/guide.md:20" },
      { rootCauseKey: "missing-skill-trigger", pr: 15, source: "bot", location: "skills/demo/SKILL.md:1" },
      { rootCauseKey: "missing-skill-trigger", pr: 16, source: "bot", location: "skills/demo/SKILL.md:2" },
      { rootCauseKey: "lint.workflow.judgment", pr: 13, source: "bot", location: "packages/a.ts:1" },
      { rootCauseKey: "lint.workflow.judgment", pr: 14, source: "bot", location: "packages/a.ts:2" },
    ]));
    const data = okData(await executeCommand("audit.drift", { harness: fixture.harness, prFindings: findingsFile }, context(fixture.root)));
    const skillEntry = data.candidates.find((entry) => entry.rootCauseKey === "workflow.review.judgment");
    const hyphenEntry = data.candidates.find((entry) => entry.rootCauseKey === "missing-skill-trigger");
    const lintEntry = data.candidates.find((entry) => entry.rootCauseKey === "lint.workflow.judgment");
    expect(skillEntry?.carrier).toBe("skill");
    expect(skillEntry?.targetSketch).toContain("mstar skill-draft generate");
    expect(hyphenEntry?.carrier).toBe("skill");
    expect(lintEntry?.carrier).toBe("lint");
  });

  test("emits curatedCandidates[] only when --include-curated-knowledge is passed", async () => {
    const fixture = await issueHarness();
    const knowledgeDir = path.join(fixture.root, ".agents", "knowledge");
    mkdirSync(path.join(knowledgeDir, "ui"), { recursive: true });
    writeFileSync(path.join(knowledgeDir, "ui", "token-discipline.md"), [
      "---",
      "title: Token Discipline",
      "category: ui",
      "promote_candidate: true",
      "covered_paths:",
      "  - src/ui/**",
      "---",
      "",
      "# Token Discipline",
      "",
      "Reuse design tokens.",
      "",
    ].join("\n"));
    writeFileSync(path.join(knowledgeDir, "ui", "not-promoted.md"), [
      "---",
      "title: Regular Note",
      "promote_candidate: false",
      "---",
      "",
      "# Regular Note",
      "",
    ].join("\n"));
    const baseline = okData(await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root)));
    expect((baseline as Record<string, unknown>).curatedCandidates).toBeUndefined();
    const included = okData(await executeCommand("audit.drift", { harness: fixture.harness, includeCuratedKnowledge: true }, context(fixture.root))) as DriftData & {
      curatedCandidates?: Array<{ path: string; title: string; suggestedName: string; coveredPaths?: string[] }>;
    };
    expect(included.curatedCandidates).toEqual([
      expect.objectContaining({
        path: "ui/token-discipline.md",
        title: "Token Discipline",
        suggestedName: "token-discipline",
        coveredPaths: ["src/ui/**"],
      }),
    ]);
  });

  test("emits decisionOverrides[] only when --include-decisions is passed and excludes superseded, matching, and symlinked records", async () => {
    const fixture = await issueHarness();
    const bundleDir = path.join(fixture.harness, "notes", "2026-12-30", "sample-bundle");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(path.join(bundleDir, "goal-contract.md"), [
      "---",
      "revision: r1",
      "decisions:",
      "  - key: caching-strategy",
      "    title: Caching strategy",
      "    options:",
      "      - id: keep-simple",
      "        label: Keep simple",
      "        recommended: true",
      "      - id: add-cache",
      "        label: Add cache",
      "        recommended: false",
      "  - key: matching-choice",
      "    title: Matching choice",
      "    options:",
      "      - id: default-opt",
      "        label: Default option",
      "        recommended: true",
      "      - id: alt-opt",
      "        label: Alt option",
      "---",
      "",
      "# Sample Bundle",
      "",
    ].join("\n"));
    const block = (fields: Record<string, string>) => [
      "## Owner decision",
      "",
      "```yaml",
      ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
      "```",
      "",
    ].join("\n");
    writeFileSync(path.join(bundleDir, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      block({
        decision_id: "dec-old",
        receipt_id: "OD-001",
        bundle_id: "sample-bundle",
        decision_key: "caching-strategy",
        target_revision: "r1",
        action: "decide",
        selected_option: "add-cache",
        note: "Old superseded note",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
      block({
        decision_id: "dec-override",
        receipt_id: "OD-002",
        bundle_id: "sample-bundle",
        decision_key: "caching-strategy",
        target_revision: "r1",
        action: "decide",
        selected_option: "add-cache",
        note: "Prefer cache with token=supersecretvalue123",
        supersedes: "dec-old",
        decided_at: "2026-12-30T02:00:00.000Z",
      }),
      block({
        decision_id: "dec-match",
        receipt_id: "OD-003",
        bundle_id: "sample-bundle",
        decision_key: "matching-choice",
        target_revision: "r1",
        action: "decide",
        selected_option: "default-opt",
        decided_at: "2026-12-30T02:10:00.000Z",
      }),
      block({
        decision_id: "dec-revise",
        receipt_id: "OD-004",
        bundle_id: "sample-bundle",
        decision_key: "approve",
        target_revision: "r1",
        action: "request-changes",
        selected_option: "request-changes",
        note: "Clarify non-goals before lock",
        decided_at: "2026-12-30T02:20:00.000Z",
      }),
    ].join("\n"));

    const outside = path.join(fixture.root, "outside-decisions.md");
    writeFileSync(outside, block({
      decision_id: "dec-symlink",
      receipt_id: "OD-999",
      bundle_id: "linked-bundle",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Must never be followed",
      decided_at: "2026-12-30T03:00:00.000Z",
    }));
    const linkedDir = path.join(fixture.harness, "notes", "2026-12-30", "linked-bundle");
    mkdirSync(linkedDir, { recursive: true });
    symlinkSync(outside, path.join(linkedDir, "owner-decisions.md"));

    const baseline = okData(await executeCommand("audit.drift", { harness: fixture.harness }, context(fixture.root)));
    expect((baseline as Record<string, unknown>).decisionOverrides).toBeUndefined();
    expect((baseline.totals as Record<string, unknown>).decisionsScanned).toBeUndefined();

    const included = okData(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, context(fixture.root))) as DriftData & {
      decisionOverrides?: Array<{
        bundleId: string;
        receiptId: string;
        decisionId: string;
        decisionKey: string;
        signals: string[];
        selectedOption?: string;
        recommendedOption?: string;
        note?: string;
        sourcePath: string;
        targetSketch: string;
      }>;
      totals: DriftData["totals"] & { decisionsScanned?: number; skippedDecisionBlocks?: number };
    };
    expect(included.totals.decisionsScanned).toBe(3);
    expect(included.totals.skippedDecisionBlocks).toBe(0);
    expect(included.decisionOverrides).toHaveLength(2);
    const override = included.decisionOverrides?.find((item) => item.receiptId === "OD-002");
    expect(override).toMatchObject({
      bundleId: "sample-bundle",
      decisionKey: "caching-strategy",
      signals: ["override-recommended", "owner-note"],
      selectedOption: "add-cache",
      recommendedOption: "keep-simple",
      sourcePath: "notes/2026-12-30/sample-bundle/owner-decisions.md",
    });
    expect(override?.note).not.toContain("supersecretvalue123");
    expect(override?.note).toContain("[REDACTED]");
    expect(override?.targetSketch).toContain("{DECISIONS_DIR}/precedents/");

    const revise = included.decisionOverrides?.find((item) => item.receiptId === "OD-004");
    expect(revise).toMatchObject({
      bundleId: "sample-bundle",
      decisionKey: "approve",
      signals: ["override-recommended", "revise", "owner-note"],
      recommendedOption: "approve",
      selectedOption: "request-changes",
    });
  });

  test("mines local decision overrides on a local-only repo without an origin remote", async () => {
    const fixture = await issueHarness({ withCollaboration: false });
    writeFileSync(path.join(fixture.root, ".mstarc"), "[collaboration]\nmode=local\n");
    const bundleDir = path.join(fixture.harness, "notes", "2026-12-30", "local-only-bundle");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(path.join(bundleDir, "goal-contract.md"), [
      "---",
      "revision: r1",
      "decisions:",
      "  - key: caching-strategy",
      "    title: Caching strategy",
      "    options:",
      "      - id: keep-simple",
      "        label: Keep simple",
      "        recommended: true",
      "      - id: add-cache",
      "        label: Add cache",
      "        recommended: false",
      "---",
      "",
      "# Local Only Bundle",
      "",
    ].join("\n"));
    writeFileSync(path.join(bundleDir, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      "```yaml",
      'decision_id: "dec-local"',
      'receipt_id: "OD-LOCAL"',
      'bundle_id: "local-only-bundle"',
      'decision_key: "caching-strategy"',
      'target_revision: "r1"',
      'action: "decide"',
      'selected_option: "add-cache"',
      'decided_at: "2026-12-30T01:00:00.000Z"',
      "```",
      "",
    ].join("\n"));
    const result = okData(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, context(fixture.root))) as DriftData & {
      decisionOverrides?: Array<{ receiptId: string; selectedOption?: string }>;
      totals: DriftData["totals"] & { decisionsScanned?: number; skippedDecisionBlocks?: number };
    };
    expect(result.totals.decisionsScanned).toBe(1);
    expect(result.totals.skippedDecisionBlocks).toBe(0);
    expect(result.decisionOverrides).toEqual([expect.objectContaining({ receiptId: "OD-LOCAL", selectedOption: "add-cache" })]);
  });

  test("returns empty decisionOverrides when --include-decisions runs without owner-decisions.md", async () => {
    const fixture = await issueHarness();
    const result = okData(await executeCommand("audit.drift", { harness: fixture.harness, includeDecisions: true }, context(fixture.root))) as DriftData & {
      decisionOverrides?: unknown[];
      totals: DriftData["totals"] & { decisionsScanned?: number };
    };
    expect(result.decisionOverrides).toEqual([]);
    expect(result.totals.decisionsScanned).toBe(0);
  });
});

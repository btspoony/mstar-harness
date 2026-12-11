/**
 * see packages/commands/src/families/local.ts - the shared scaffold and path handlers.
 * Object-first scaffolds and audit acceptance: the successor actions publish
 * only their own fields, refuse an unknown one before execution, and leave the
 * checkout unchanged when their contract is read-only.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GateResult } from "@mstar-harness/engine/kernel";
import { getCommandDefinitions, executeCommand } from "../definitions.js";
import { getCommandSchemas } from "./schema.js";
import { invokedWorktreeGate } from "./validation.impl.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

function invocation(cwd: string, overrides: Partial<InvocationContext> = {}): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("unused"); },
      async startDashboard() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
    ...overrides,
  };
}

function definition(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing definition ${id}`);
  return found;
}

function cliKeys(definition: CommandDefinition): string[] {
  return [
    ...definition.cli.arguments.map(({ key }) => key),
    ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
  ].sort();
}

function schemaKeys(definition: CommandDefinition): string[] {
  const { input } = getCommandSchemas([definition])[0]!;
  if (input === null || typeof input !== "object" || !("properties" in input)) return [];
  const properties = input.properties;
  if (properties === null || typeof properties !== "object") return [];
  return Object.keys(properties).sort();
}

async function run(id: string, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  return definition(id).execute(input, context);
}

function okData(envelope: CommandEnvelope, id: string): Record<string, unknown> {
  if (envelope.status !== "ok" || envelope.data === null || typeof envelope.data !== "object") {
    throw new Error(`${id} did not return an object payload`);
  }
  return Object.fromEntries(Object.entries(envelope.data));
}

function stringList(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${field} is not an array`);
  return value.filter((entry): entry is string => typeof entry === "string");
}

function withGitDir<T>(run: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "scaffolds-audit-"));
  const done = async (): Promise<T> => {
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
      return await run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return done();
}

describe("object-first scaffolds and audit actions", () => {
  test("the successor actions publish their object-first CLI path", () => {
    expect(definition("harness.init").cli.path).toEqual(["harness", "init"]);
    expect(definition("harness.paths").cli.path).toEqual(["harness", "paths"]);
    expect(definition("audit.report").cli.path).toEqual(["audit", "report"]);
    expect(definition("audit.scan").cli.path).toEqual(["audit", "scan"]);
    expect(definition("worktree.verify").cli.path).toEqual(["worktree", "verify"]);
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md - the superseded ids stay callable until cutover.
    expect(definition("harness.scaffold")).toBeDefined();
    expect(definition("path.resolve")).toBeDefined();
    expect(definition("audit.scaffold")).toBeDefined();
    expect(definition("worktree.check")).toBeDefined();
  });

  test("every successor publishes exactly its consumed fields on CLI and schema", () => {
    for (const id of ["harness.init", "harness.paths", "audit.report", "audit.scan", "worktree.verify"]) {
      const action = definition(id);
      expect(schemaKeys(action), id).toEqual(cliKeys(action));
    }
    expect(schemaKeys(definition("doctor"))).toEqual(cliKeys(definition("doctor")));
    expect(schemaKeys(definition("doctor"))).not.toContain("output");
  });

  test("audit scan requires its kind and refuses a foreign field before execution", async () => {
    const context = invocation(process.cwd());
    const missing = await run("audit.scan", {}, context);
    expect(missing).toMatchObject({ command: "audit.scan", status: "usage", code: "command.invalid-input", exitCode: 2 });

    const unknownKind = await run("audit.scan", { kind: "dependency" }, context);
    expect(unknownKind.status).toBe("usage");

    // see packages/commands/src/families/audit.ts - `round` belongs to the report action, not to a scan.
    const sibling = await run("audit.scan", { kind: "secret-scan", round: "1" }, context);
    expect(sibling).toMatchObject({ command: "audit.scan", status: "usage" });
    if (sibling.status === "ok") throw new Error("a foreign field was admitted");
    expect(sibling.message).toContain("Invalid input");
  });

  test("audit scan is read-only and replays to the same verdict", async () => {
    await withGitDir(async (dir) => {
      writeFileSync(join(dir, "tracked.txt"), "no credentials here\n", "utf8");
      const before = readdirSync(dir).sort();
      const context = invocation(dir, {
        effects: {
          ...invocation(dir).effects,
          async spawn() {
            return { exitCode: 0, signal: null, stdout: "tracked.txt\0", stderr: "" };
          },
        },
      });
      const first = await run("audit.scan", { kind: "secret-scan" }, context);
      const second = await run("audit.scan", { kind: "secret-scan" }, context);
      expect(first.status).toBe("ok");
      expect(second).toEqual(first);
      expect(readdirSync(dir).sort()).toEqual(before);
    });
  });

  test("worktree verify refuses an incomplete call without writing", async () => {
    await withGitDir(async (dir) => {
      const before = readdirSync(dir).sort();
      const refused = await run("worktree.verify", {}, invocation(dir));
      expect(refused.status).toBe("usage");
      if (refused.status === "ok") throw new Error("an incomplete verify was admitted");
      expect(refused.message).toContain("usage: worktree verify");
      expect(refused.message).not.toContain("usage: worktree check");
      const legacy = await run("worktree.check", {}, invocation(dir));
      expect(legacy.status).toBe("usage");
      if (legacy.status === "ok") throw new Error("an incomplete check was admitted");
      expect(legacy.message).toContain("usage: worktree check");
      expect(readdirSync(dir).sort()).toEqual(before);
    });
  });

  test("audit report refuses derived-run selectors with an explicit directory", async () => {
    await withGitDir(async (dir) => {
      const findings = join(dir, "findings.json");
      writeFileSync(findings, "[]", "utf8");
      const out = join(dir, "report-run");
      const refused = await run("audit.report", { findings, dir: out, round: "0" }, invocation(dir));
      expect(refused).toMatchObject({ command: "audit.report", status: "usage", code: "command.invalid-input" });
      expect(existsSync(out)).toBe(false);
    });
  });

  test("audit report keeps the scaffold domain code for a missing findings file", async () => {
    const missing = join(tmpdir(), `missing-findings-${process.pid}.json`);
    const context = invocation(process.cwd());
    const report = await run("audit.report", { findings: missing }, context);
    expect(report).toMatchObject({ command: "audit.report", status: "refused", code: "audit.scaffold.refused" });
    const legacy = await run("audit.scaffold", { findings: missing }, context);
    expect(legacy).toMatchObject({ command: "audit.scaffold", status: "refused", code: "audit.scaffold.refused" });
  });

  test("worktree verify refuses incompatible modes before executing", async () => {
    await withGitDir(async (dir) => {
      const context = invocation(dir);
      const tracks = [{ worktreePath: join(dir, "wt"), workingBranch: "feat/x" }];
      const combined = await run("worktree.verify", { l2: true, entry: true, tracks }, context);
      expect(combined).toMatchObject({ command: "worktree.verify", status: "usage" });
      const entryPlan = await run("worktree.verify", { entry: true, workflow: "wf", plan: "p" }, context);
      expect(entryPlan).toMatchObject({ command: "worktree.verify", status: "usage" });
      const entryMain = await run("worktree.verify", { entry: true, workflow: "wf", mainBranch: "main" }, context);
      expect(entryMain).toMatchObject({ command: "worktree.verify", status: "usage" });
      const l2Extra = await run("worktree.verify", { l2: true, workflow: "wf", tracks }, context);
      expect(l2Extra).toMatchObject({ command: "worktree.verify", status: "usage" });
      const tracksWithoutL2 = await run("worktree.verify", { tracks }, context);
      expect(tracksWithoutL2).toMatchObject({ command: "worktree.verify", status: "usage" });
    });
  });

  test("audit report publishes the report-only dir contract while the legacy action keeps its wording", () => {
    const report = getCommandSchemas([definition("audit.report")])[0]!;
    const legacy = getCommandSchemas([definition("audit.scaffold")])[0]!;
    expect(report.cli.options.find((option) => option.key === "dir")?.help).toContain("exclusive with --level");
    expect(legacy.cli.options.find((option) => option.key === "dir")?.help).toContain("then ignored");
  });

  test("audit report keeps the derived-run selectors valid without --dir", async () => {
    await withGitDir(async (dir) => {
      const findings = join(dir, "findings.json");
      writeFileSync(findings, "[]", "utf8");
      const reviews = join(dir, "reviews");
      const derived = await executeCommand("audit.report", { findings, level: "quick", round: "1", reviewsDir: reviews }, invocation(dir));
      expect(derived.status).toBe("ok");
      expect(readdirSync(reviews).some((entry) => entry.endsWith("-codebase-quick-1"))).toBe(true);
      const withLevel = await executeCommand("audit.report", { findings, dir: join(dir, "a"), level: "quick" }, invocation(dir));
      expect(withLevel.status).toBe("usage");
      const withReviews = await executeCommand("audit.report", { findings, dir: join(dir, "b"), reviewsDir: reviews }, invocation(dir));
      expect(withReviews.status).toBe("usage");
    });
  });

  test("audit scaffold keeps the legacy dir mode while report refuses it", async () => {
    await withGitDir(async (dir) => {
      const findings = join(dir, "findings.json");
      writeFileSync(findings, "[]", "utf8");
      const legacy = await executeCommand("audit.scaffold", { findings, dir: join(dir, "legacy-out"), round: "0" }, invocation(dir));
      expect(legacy.status).toBe("ok");
      expect(existsSync(join(dir, "legacy-out", "README.md"))).toBe(true);
      const report = await executeCommand("audit.report", { findings, dir: join(dir, "report-out"), round: "0" }, invocation(dir));
      expect(report.status).toBe("usage");
    });
  });

  test("worktree verify admits an L1 plan with its main-branch override", async () => {
    await withGitDir(async (dir) => {
      const result = await executeCommand("worktree.verify", { plan: "p", workflow: "w", mainBranch: "main" }, invocation(dir));
      expect(result.status).not.toBe("usage");
    });
  });

  test("audit report stamps the caller checkout HEAD, not the control harness", async () => {
    const root = mkdtempSync(join(tmpdir(), "audit-provenance-"));
    try {
      const repo = join(root, "repo");
      mkdirSync(repo, { recursive: true });
      const git = (cwd: string, args: string[]) => execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], { cwd, stdio: "ignore" });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, stdio: "ignore" });
      const mainSubject = `main-provenance-${process.pid}`;
      const featureSubject = `feature-provenance-${process.pid}`;
      execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "--allow-empty", "-m", mainSubject], { cwd: repo, stdio: "ignore" });
      await run("harness.init", {}, invocation(repo));
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", "harness"]);
      const linked = join(root, "linked");
      execFileSync("git", ["worktree", "add", "-q", "-b", "feature", linked], { cwd: repo, stdio: "ignore" });
      writeFileSync(join(linked, "feature.txt"), "feature\n", "utf8");
      git(linked, ["add", "-A"]);
      git(linked, ["commit", "-q", "-m", featureSubject]);
      const findings = join(root, "findings.json");
      writeFileSync(findings, "[]", "utf8");
      const result = await run("audit.report", { harness: join(repo, ".mstar"), findings, dir: join(root, "out") }, invocation(linked));
      expect(result.status).toBe("ok");
      const report = readFileSync(join(root, "out", "README.md"), "utf8");
      const reported = /@ ([0-9a-f]{7,40}) \(/.exec(report)?.[1];
      expect(reported).toBeDefined();
      const reportedSubject = execFileSync("git", ["show", "-s", "--format=%s", reported!], { cwd: linked, encoding: "utf8" }).trim();
      expect(reportedSubject).toBe(featureSubject);
      expect(reportedSubject).not.toBe(mainSubject);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("persist get refuses combining validate and versioned", async () => {
    const refused = await run("persist.get", { kind: "review", key: "k", validate: true, versioned: true }, invocation(process.cwd()));
    expect(refused).toMatchObject({ command: "persist.get", status: "usage", code: "command.invalid-input" });
  });

  test("audit scan recovery preserves the named target", async () => {
    await withGitDir(async (dir) => {
      const context = invocation(dir, {
        effects: {
          ...invocation(dir).effects,
          async spawn() {
            return { exitCode: 0, signal: null, stdout: "missing.txt\0", stderr: "" };
          },
        },
      });
      const named = await run("audit.scan", { kind: "secret-scan", path: dir }, context);
      expect(named.status).toBe("refused");
      if (named.status === "ok") throw new Error("an unreadable target was reported clean");
      expect(named.details?.recovery).toContain("the same path you named");
      expect(named.details?.recovery).toContain("mstar audit scan secret-scan <path>");
      const defaulted = await run("audit.scan", { kind: "secret-scan" }, context);
      expect(defaulted.status).toBe("refused");
      if (defaulted.status === "ok") throw new Error("an unreadable target was reported clean");
      expect(defaulted.details?.recovery).toContain("the same path you named");
    });
  });

  test("harness paths check preserves an explicit target in recovery", async () => {
    await withGitDir(async (dir) => {
      await run("harness.init", {}, invocation(dir));
      execFileSync("git", ["add", "-A"], { cwd: dir });
      execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "-m", "fixture"], { cwd: dir });
      const linked = join(dir, "linked");
      execFileSync("git", ["worktree", "add", "-q", "-b", "linked", linked], { cwd: dir, stdio: "ignore" });
      mkdirSync(join(linked, ".mstar"), { recursive: true });
      const target = join(linked, ".mstar", "store.db");
      writeFileSync(target, "");
      const refused = await run("harness.paths", { check: true, path: target }, invocation(dir));
      expect(refused.status).toBe("refused");
      if (refused.status === "ok") throw new Error("a linked-checkout process path was reported clean");
      expect(refused.details?.recovery).toContain("same <path> you named");
      expect(refused.details?.recovery).toContain("mstar harness paths --check <path>");
    });
  });

  test("the verify gate rewrite keeps check byte-identical", () => {
    const gate: GateResult = { ok: false, violations: [{ ok: false, severity: "high", code: "worktree.entry.invalid", message: "m", fix: "Rerun mstar worktree check --workflow w --entry." }] };
    expect(invokedWorktreeGate("worktree.check", gate)).toBe(gate);
    expect(invokedWorktreeGate("worktree.verify", gate).violations[0]?.fix).toBe("Rerun mstar worktree verify --workflow w --entry.");
  });

  test("harness init is repeatable and harness paths replays the resolved root", async () => {
    await withGitDir(async (dir) => {
      const context = invocation(dir);
      const created = await run("harness.init", {}, context);
      expect(created.status).toBe("ok");
      const createdData = okData(created, "harness.init");
      expect(existsSync(join(dir, ".mstar"))).toBe(true);
      expect(stringList(createdData.created, "created")).toContain(".agents/AGENTS.md");

      const repeated = await run("harness.init", {}, context);
      expect(repeated.status).toBe("ok");
      expect(stringList(okData(repeated, "harness.init").skipped, "skipped")).toContain(".agents/AGENTS.md (already present)");

      const resolved = await run("harness.paths", {}, context);
      expect(resolved.status).toBe("ok");
      expect(okData(resolved, "harness.paths").harnessDir).toBe(realpathSync(join(dir, ".mstar")));
      expect(await run("harness.paths", {}, context)).toEqual(resolved);
    });
  });
});

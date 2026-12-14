import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { main, registryScanPlan, scanSource } from "./lint-guard-shapes";

const GUARD = "packages/engine/src/domains/workflow/delivery-check.ts";

describe("same-source comparison", () => {
  test("rejects a value compared with itself through one local declaration", () => {
    const source = [
      "function checkoutRetentionBlocker(registration: { branch: string }) {",
      "  const expectedBranch = registration.branch;",
      "  if (registration.branch !== expectedBranch) return undefined;",
      "  return registration;",
      "}",
    ].join("\n");
    const findings = scanSource(GUARD, source, ["checkoutRetentionBlocker"]);
    expect(findings.map(({ shape, line }) => ({ shape, line }))).toEqual([{ shape: "same-source-comparison", line: 3 }]);
    expect(findings[0]?.reason).toContain("resolves to registration.branch in this scope");
    expect(findings[0]?.snippet).toBe("registration.branch !== expectedBranch");
  });

  test("rejects the direct form and its reversed and loose spellings", () => {
    for (const operator of ["===", "!==", "==", "!="]) {
      const source = `function checkoutRetentionBlocker(head: { sha: string }) {\n  return head.sha ${operator} head.sha;\n}`;
      expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"]).map(({ shape }) => shape)).toEqual(["same-source-comparison"]);
    }
  });

  test("unwraps parentheses, assertions and non-null markers before comparing", () => {
    const source = [
      "function checkoutRetentionBlocker(record: { head?: string }) {",
      "  return (record.head as string) !== record.head!;",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"]).map(({ shape }) => shape)).toEqual(["same-source-comparison"]);
  });

  test("accepts an independent expected/actual comparison", () => {
    const source = [
      "function checkoutRetentionBlocker(registration: { branch: string }, created: { branch: string }) {",
      "  const expectedBranch = `refs/heads/${created.branch}`;",
      "  if (registration.branch !== expectedBranch) return undefined;",
      "  return registration;",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });

  test("accepts two chains that only share a prefix", () => {
    const source = "function checkoutRetentionBlocker(a: { head: string }, b: { head: string }) {\n  return a.head === b.head;\n}";
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });

  test("judges only the registered symbols, never the rest of the file", () => {
    const source = [
      "function other(head: { sha: string }) {",
      "  return head.sha === head.sha;",
      "}",
      "function checkoutRetentionBlocker(head: { sha: string }) {",
      "  return head.sha.length;",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });
});

describe("absolute-cleanliness verdict", () => {
  const guard = (status: string): string => [
    "function checkoutRetentionBlocker(git: (args: string[]) => string) {",
    `  const status = ${status};`,
    "  if (status === \"\") return undefined;",
    "  return status;",
    "}",
  ].join("\n");

  test("rejects a bare porcelain read compared with the empty string", () => {
    const findings = scanSource(GUARD, guard("git([\"status\", \"--porcelain\"])"), ["checkoutRetentionBlocker"]);
    expect(findings.map(({ shape, line }) => ({ shape, line }))).toEqual([{ shape: "absolute-cleanliness", line: 3 }]);
    expect(findings[0]?.reason).toContain("compare the observed paths with the baseline collection");
  });

  test("rejects the empty-string, length and negation spellings of the same verdict", () => {
    const sources = [
      guard("git(\"--porcelain\")").replace("status === \"\"", "status === ''"),
      guard("git([\"status\", \"--porcelain\"])").replace("status === \"\"", "status.length === 0"),
      guard("git([\"status\", \"--porcelain\"])").replace("status === \"\"", "!status"),
      guard("git([\"status\", \"--porcelain\"]).split('\\n')").replace("status === \"\"", "status !== \"\""),
    ];
    for (const source of sources) {
      expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"]).map(({ shape }) => shape)).toEqual(["absolute-cleanliness"]);
    }
  });

  test("accepts the baseline set difference", () => {
    const source = [
      "function checkoutRetentionBlocker(git: (args: string[]) => string, baseline: ReadonlySet<string>) {",
      "  const status = git([\"status\", \"--porcelain\"]);",
      "  const foreign = status.split('\\n').filter((path) => baseline.has(path));",
      "  if (foreign.length > 0) return undefined;",
      "  return status;",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });

  test("accepts an emptiness verdict whose decision names the baseline", () => {
    const source = [
      "function checkoutRetentionBlocker(git: (args: string[]) => string, baseline: ReadonlyMap<string, string>) {",
      "  const status = git([\"status\", \"--porcelain\"]);",
      "  if (status === \"\" && baseline.size === 0) return undefined;",
      "  return status;",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });

  test("ignores a non-cleanliness comparison of a porcelain-derived value", () => {
    const source = [
      "function checkoutRetentionBlocker(git: (args: string[]) => string) {",
      "  const status = git([\"status\", \"--porcelain\"]);",
      "  return status === \"M README.md\";",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"])).toEqual([]);
  });
});

describe("status-reading guard symbols", () => {
  const readStatus = (porcelain: string): string => [
    "async function captureCheckoutBaseline(git: (args: string[]) => { stdout: string; status: number }) {",
    `  const run = git(["status", ${JSON.stringify(porcelain)}, "-z"]);`,
    "  const changes = run.stdout.split('\\0').filter(Boolean);",
    "  return changes.length === 0 ? { clean: true } : { clean: false };",
    "}",
  ].join("\n");

  test("rejects the historical whole-tree cleanliness flag on a --porcelain=v1 read", () => {
    for (const flag of ["--porcelain", "--porcelain=v1"]) {
      const findings = scanSource(GUARD, readStatus(flag), ["captureCheckoutBaseline"]);
      expect(findings.map(({ shape }) => shape)).toEqual(["absolute-cleanliness"]);
    }
  });

  test("accepts the path-map capture that reads --porcelain=v1 without an emptiness verdict", () => {
    const source = [
      "async function captureCheckoutBaseline(git: (args: string[]) => { stdout: string; status: number }) {",
      "  const run = git([\"status\", \"--porcelain=v1\", \"-z\", \"--ignored=matching\"]);",
      "  const entries = new Map<string, string>();",
      "  for (const entry of parsePorcelainPaths(run.stdout)) entries.set(entry.path, entry.kind);",
      "  return { entries, detail: '' };",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["captureCheckoutBaseline"])).toEqual([]);
  });

  test("rejects an emptiness verdict on the status read inside checkoutRetentionBlocker", () => {
    const source = [
      "function checkoutRetentionBlocker(git: (args: string[]) => { stdout: string }) {",
      "  const status = git([\"status\", \"--porcelain=v1\", \"-z\"]);",
      "  const changes = status.stdout.split('\\0').filter(Boolean);",
      "  if (changes.length === 0) return { kind: \"clean\" };",
      "  return { kind: \"own-artifacts\", paths: changes };",
      "}",
    ].join("\n");
    expect(scanSource(GUARD, source, ["checkoutRetentionBlocker"]).map(({ shape }) => shape)).toEqual(["absolute-cleanliness"]);
  });
});

describe("registry-driven scan set", () => {
  test("scans one entry per guarded source with its registered symbols", () => {
    expect(registryScanPlan()).toEqual([
      { file: "packages/commands/src/families/process.ts", symbols: ["rollbackIdentityBlocker"] },
      { file: "packages/engine/src/domains/workflow/delivery-check.ts", symbols: ["retentionDecision", "captureCheckoutBaseline", "checkoutRetentionBlocker"] },
    ]);
  });

  test("an empty symbol list scans nothing", () => {
    expect(scanSource(GUARD, "const a = a === a;", [])).toEqual([]);
  });

  test("the registered guards at HEAD carry neither shape", () => {
    const repo = join(import.meta.dir, "..");
    for (const entry of registryScanPlan()) {
      expect(scanSource(entry.file, readFileSync(join(repo, entry.file), "utf8"), entry.symbols)).toEqual([]);
    }
  });
});

describe("lint entry point", () => {
  const run = async (files: Record<string, string>): Promise<{ exitCode: number; output: string }> => {
    const repo = mkdtempSync(join(tmpdir(), "guard-shapes-"));
    const output: string[] = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...args: unknown[]) => output.push(args.join(" "));
    console.error = (...args: unknown[]) => output.push(args.join(" "));
    try {
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(join(repo, name, ".."), { recursive: true });
        writeFileSync(join(repo, name), content);
      }
      return { exitCode: await main(["--repo", repo, "--json"]), output: output.join("\n") };
    } finally {
      console.log = originalLog;
      console.error = originalError;
      rmSync(repo, { recursive: true, force: true });
    }
  };

  test("reports file, line, shape and reason for the shapes it finds", async () => {
    const selfComparison = "function rollbackIdentityBlocker(a: { head: string }) {\n  return a.head !== a.head;\n}";
    const { exitCode, output } = await run({
      "packages/commands/src/families/process.ts": selfComparison,
      "packages/engine/src/domains/workflow/delivery-check.ts": "function retentionDecision() { return undefined; }\nfunction captureCheckoutBaseline() { return undefined; }\nfunction checkoutRetentionBlocker() { return undefined; }",
    });
    expect(exitCode).toBe(1);
    const report = JSON.parse(output) as { diagnostics: { file: string; line: number; shape: string; reason: string }[] };
    expect(report.diagnostics.map(({ file, line, shape }) => ({ file, line, shape })))
      .toEqual([{ file: "packages/commands/src/families/process.ts", line: 2, shape: "same-source-comparison" }]);
    expect(report.diagnostics[0]?.reason).toContain("compare that value with the expectation it must meet");
  });

  test("exits clean when the covered symbols carry neither shape", async () => {
    const clean = "function rollbackIdentityBlocker(a: { head: string }, b: { head: string }) {\n  return a.head === b.head;\n}";
    const delivery = "function retentionDecision() { return undefined; }\nfunction captureCheckoutBaseline() { return undefined; }\nfunction checkoutRetentionBlocker() { return undefined; }";
    const { exitCode, output } = await run({
      "packages/commands/src/families/process.ts": clean,
      "packages/engine/src/domains/workflow/delivery-check.ts": delivery,
    });
    expect(exitCode).toBe(0);
    expect((JSON.parse(output) as { diagnostics: unknown[] }).diagnostics).toEqual([]);
  });

  test("a registered symbol the source no longer declares refuses with recovery instead of scanning nothing", async () => {
    const { exitCode, output } = await run({
      "packages/commands/src/families/process.ts": "function renamedGuard() { return undefined; }",
      "packages/engine/src/domains/workflow/delivery-check.ts": "function retentionDecision() { return undefined; }\nfunction captureCheckoutBaseline() { return undefined; }\nfunction checkoutRetentionBlocker() { return undefined; }",
    });
    expect(exitCode).toBe(2);
    const report = JSON.parse(output) as { coverage: { code: string; id: string; recovery: string }[]; diagnostics: unknown[] };
    expect(report.diagnostics).toEqual([]);
    expect(report.coverage.map(({ code, id }) => ({ code, id }))).toEqual([{ code: "guard-facts.symbol-missing", id: "review-rollback-identity" }]);
    expect(report.coverage[0]?.recovery).toContain("rollbackIdentityBlocker");
  });

  test("an unreadable guarded source is a usage error, not a silent pass", async () => {
    const { exitCode } = await run({});
    expect(exitCode).toBe(2);
  });
});

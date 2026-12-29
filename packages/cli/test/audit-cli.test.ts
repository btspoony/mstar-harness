import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withTempDir } from "./harness";
import { cliEnvelope } from "./support/cli-assertions";

function gitMainWorktree(dir: string): void {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
}

describe("mstar audit report — review run dir from findings JSON", () => {
  const FINDINGS = [
    { title: "Fix N+1 query", priority: "P1", effort: "M", risk: "HIGH", category: "perf", description: "Queries explode on the dashboard." },
    { title: "Add index", priority: "P2", effort: "XS", risk: "LOW", category: "tech-debt", description: "Index the audit table." },
  ];

  test("valid findings → one run report (README.md), exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const findingsFile = join(dir, "findings.json");
      writeFileSync(findingsFile, JSON.stringify(FINDINGS));
      const outDir = join(dir, "audit-2026-08-08");
      const result = runCli(["audit", "report", findingsFile, "--dir", outDir, "--date", "2026-08-08"]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "audit.report.ok").data).toMatchObject({ outDir, file: join(outDir, "README.md"), date: "2026-08-08", level: "standard", round: 1 });
      expect(readdirSync(outDir)).toEqual(["README.md"]);
      const report = readFileSync(join(outDir, "README.md"), "utf8");
      expect(report).toContain("Fix N+1 query");
      expect(report).toContain("Add index");
      expect(report).toContain("Queries explode on the dashboard.");
      expect(report).toMatch(/@ [0-9a-f]{7,40} \(2026-08-08\)/);
    });
  });

  test("run dir defaults to {REVIEW_DIR}/<date>-codebase-<level>-<round> and --sha/--reviews-dir overrides work", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      gitMainWorktree(dir);
      mkdirSync(join(dir, ".mstar"), { recursive: true });
      const findingsFile = join(dir, "findings.json");
      writeFileSync(findingsFile, JSON.stringify(FINDINGS));
      const reviewsDir = join(realpathSync(dir), ".mstar", "reviews");
      const base = ["audit", "report", findingsFile, "--date", "2026-08-08", "--sha", "deadbee"];

      expect(cliEnvelope(runCli(base, { cwd: dir }), "ok", "audit.report.ok").data).toMatchObject({
        outDir: join(reviewsDir, "2026-08-08-codebase-standard-1"), level: "standard", round: 1,
      });
      expect(readFileSync(join(reviewsDir, "2026-08-08-codebase-standard-1", "README.md"), "utf8")).toContain("@ deadbee (2026-08-08)");
      expect(cliEnvelope(runCli([...base, "--level", "deep"], { cwd: dir }), "ok", "audit.report.ok").data).toMatchObject({
        outDir: join(reviewsDir, "2026-08-08-codebase-deep-1"), level: "deep", round: 1,
      });
      expect(cliEnvelope(runCli([...base, "--round", "2"], { cwd: dir }), "ok", "audit.report.ok").data).toMatchObject({
        outDir: join(reviewsDir, "2026-08-08-codebase-standard-2"), round: 2,
      });
      expect(cliEnvelope(runCli([...base, "--reviews-dir", join(dir, "elsewhere")], { cwd: dir }), "ok", "audit.report.ok").data).toMatchObject({
        outDir: join(dir, "elsewhere", "2026-08-08-codebase-standard-1"),
      });
      const badLevel = runCli([...base, "--level", "thorough"], { cwd: dir });
      expect(badLevel.exitCode).toBe(2);
      expect(cliEnvelope(badLevel, "usage", "command.invalid-input").message).toContain("--level must be one of");
    });

    withTempDir("mstar-slice4-cli-", (dir) => {
      const findingsFile = join(dir, "findings.json");
      writeFileSync(findingsFile, JSON.stringify(FINDINGS));
      const reviewsDir = join(dir, "reviews");
      const result = runCli(["audit", "report", findingsFile, "--reviews-dir", reviewsDir, "--date", "2026-08-08"], { cwd: dir });
      expect(result.exitCode).toBe(0);
      expect(readFileSync(join(reviewsDir, "2026-08-08-codebase-standard-1", "README.md"), "utf8")).toContain("@ unknown (2026-08-08)");
    });
  });

  test("enriched metadata, confidence/evidence fidelity, dispositions, and proposedDiff render end-to-end", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const findingsFile = join(dir, "findings.json");
      const proposedDiff = ["--- a/AGENTS.md", "+++ b/AGENTS.md", "@@ -1 +1 @@", "-Be careful.", "+Preserve the recovery path."].join("\n");
      writeFileSync(findingsFile, JSON.stringify({
        findings: [
          { title: "Legacy row", priority: "P2", effort: "S", risk: "LOW", category: "tests", description: "Legacy finding." },
          {
            title: "Unparameterized sink in export path", priority: "P1", effort: "S", risk: "HIGH", category: "security",
            description: "User-controlled CSV export interpolates raw SQL.", confidence: "HIGH", fingerprint: "sql-export-sink",
            evidence: ["src/export.ts:88 — f-string builds the query", { file: "src/export.ts", line: 120, description: "same sink in the retry path" }],
            trace: [
              { kind: "entrypoint", file: "src/routes/export.ts", line: 10, scope: "GET /export", description: "query param reaches the exporter" },
              { kind: "propagation", file: "src/export.ts", line: 64, scope: "buildQuery", description: "parameter concatenated into SQL" },
              { kind: "sink", file: "src/export.ts", line: 88, scope: "runExport", description: "query executed" },
            ],
            severity: { likelihood: "high", impact: "high", overall: "medium" },
            proposedDiff,
          },
        ],
        needsVerification: [{ lead: "SSRF in webhook fetcher", how: "confirm caller supplies the URL", evidence: "src/hooks.ts:77" }],
        hardeningChecked: [
          { kind: "Hardening", text: "no CSP header - middleware escapes all output" },
          { kind: "Checked and clean", text: "orders SQL sink parameterized end to end" },
        ],
      }));
      const outDir = join(dir, "audit-2026-08-08");
      const result = runCli(["audit", "report", findingsFile, "--dir", outDir, "--sha", "deadbee", "--date", "2026-08-08"]);
      expect(result.exitCode).toBe(0);
      const report = readFileSync(join(outDir, "README.md"), "utf8");
      expect(report).toContain("Evidence | Fingerprint | Likelihood | Severity impact | Severity |");
      expect(report).toContain("| 001 | Legacy row | tests | Legacy finding. | S | LOW | MED |  | — | — | — | — |");
      expect(report).toContain("| HIGH | src/export.ts:88 — f-string builds the query | sql-export-sink | high | high | medium |");
      expect(report).toContain("src/export.ts:120 — same sink in the retry path");
      expect(report).toContain("## Needs verification");
      expect(report).toContain("- SSRF in webhook fetcher: confirm caller supplies the URL (src/hooks.ts:77)");
      expect(report).toContain("## Hardening & checked notes");
      expect(report).toContain(`**Proposed diff**\n\n${"```"}diff\n${proposedDiff}\n${"```"}`);
      expect(report).not.toContain("## Execution order & status");
      expect(report).not.toContain("- **Planned at**:");
    });
  });

  // see packages/commands/test/audit.test.ts (parseFindings matrix covers invalid fields in-process).
  test("invalid payload smoke, missing args, and nonexistent findings file refuse cleanly", () => {
    const missingArgs = runCli(["audit", "report"]);
    expect(missingArgs.exitCode).toBe(2);
    expect(cliEnvelope(missingArgs, "usage", "command.invalid-input").message).toContain("findings");

    withTempDir("mstar-slice4-cli-", (dir) => {
      const missingFile = runCli(["audit", "report", join(dir, "nope.json"), "--dir", join(dir, "out")]);
      expect(missingFile.exitCode).toBe(1);
      expect(cliEnvelope(missingFile, "refused", "audit.scaffold.refused").message).toContain("findings file not found");

      const findingsFile = join(dir, "findings.json");
      writeFileSync(findingsFile, JSON.stringify([{ title: "X", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", proposedDiff: "  \n" }]));
      const badDiff = runCli(["audit", "report", findingsFile, "--dir", join(dir, "out")]);
      expect(badDiff.exitCode).toBe(2);
      expect(cliEnvelope(badDiff, "usage", "command.invalid-input").message).toContain("findings[0].proposedDiff");
      expect(existsSync(join(dir, "out"))).toBe(false);
    });
  });

  test("gate rejections surface as usage exit 2 with field path only and preserve existing README", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const outDir = join(dir, "out");
      const findingsFile = join(dir, "findings.json");
      writeFileSync(findingsFile, JSON.stringify([
        { title: "A", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", fingerprint: "zeta-first" },
        { title: "B", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", fingerprint: "alpha-second" },
      ]));
      const order = runCli(["audit", "report", findingsFile, "--dir", outDir]);
      expect(order.exitCode).toBe(2);
      expect(cliEnvelope(order, "usage", "command.invalid-input").message).toContain("audit.finding.fingerprint.order");
      expect(existsSync(outDir)).toBe(false);

      writeFileSync(findingsFile, JSON.stringify([{ title: "X", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", evidence: [{ file: "../escape.ts", line: 1, description: "d" }] }]));
      const pathFail = runCli(["audit", "report", findingsFile, "--dir", outDir]);
      expect(pathFail.exitCode).toBe(2);
      const pathMsg = cliEnvelope(pathFail, "usage", "command.invalid-input").message;
      expect(pathMsg).toContain("audit.finding.path.unsafe");
      expect(pathMsg).not.toContain("../escape.ts");

      writeFileSync(findingsFile, JSON.stringify([{ title: "X", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", fingerprint: "leak-AKIAIOSFODNN7EXAMPLE" }]));
      const secretFail = runCli(["audit", "report", findingsFile, "--dir", outDir]);
      expect(secretFail.exitCode).toBe(2);
      const secretMsg = cliEnvelope(secretFail, "usage", "command.invalid-input").message;
      expect(secretMsg).toContain("audit.finding.fingerprint.secret");
      expect(secretMsg).not.toContain("AKIAIOSFODNN7");

      mkdirSync(outDir, { recursive: true });
      const readme = join(outDir, "README.md");
      writeFileSync(readme, "# pre-existing index\n");
      writeFileSync(findingsFile, JSON.stringify([{ title: "X", priority: "P1", effort: "M", risk: "LOW", category: "perf", description: "d", fingerprint: "-bad-grammar" }]));
      expect(runCli(["audit", "report", findingsFile, "--dir", outDir]).exitCode).toBe(2);
      expect(readFileSync(readme, "utf8")).toBe("# pre-existing index\n");
    });
  });
});

describe("mstar audit scan secret-scan — tracked-file credential scan", () => {
  test("seeded secrets in tracked files report findings without leaking raw values; nested path scopes scan", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      const pkg = join(dir, "packages", "engine");
      mkdirSync(pkg, { recursive: true });
      const awsKey = "AKIAIOSFODNN7" + "EXAMPLE";
      const stripeKey = "sk_live_" + "Z9y8X7W6V5U4T3S2R1Q0P9O8N7";
      writeFileSync(join(pkg, "config.ts"), `token = "${awsKey}"\nkey = "${stripeKey}"\n`);
      writeFileSync(join(dir, ".env.production"), "SECRET=placeholder\n");
      execFileSync("git", ["add", "-A"], { cwd: dir });

      const result = runCli(["audit", "scan", "secret-scan", dir]);
      expect(result.exitCode).toBe(1);
      const findings = cliEnvelope(result, "refused", "audit.secret-scan.findings").details?.findings ?? [];
      expect(findings.find(({ type }) => type === "aws-access-key")).toEqual({ file: join(pkg, "config.ts"), line: 1, type: "aws-access-key" });
      expect(findings.some(({ type }) => type === "env-file")).toBe(true);
      expect(result.stdout + result.stderr).not.toContain(awsKey);
      expect(result.stdout + result.stderr).not.toContain(stripeKey);
      expect(result.stdout + result.stderr).not.toContain("SECRET=placeholder");

      const nested = runCli(["audit", "scan", "secret-scan", pkg]);
      expect(nested.exitCode).toBe(1);
      const nestedFindings = cliEnvelope(nested, "refused", "audit.secret-scan.findings").details?.findings ?? [];
      expect(nestedFindings.find(({ type }) => type === "stripe-live-key")).toEqual({ file: join(pkg, "config.ts"), line: 2, type: "stripe-live-key" });
    });
  });

  test("clean repo passes; untracked files are skipped; non-git/missing dirs refuse with exit 2", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      writeFileSync(join(dir, "main.ts"), "const key = process.env.API_KEY;\n");
      execFileSync("git", ["add", "-A"], { cwd: dir });
      const token = randomBytes(24).toString("hex");
      writeFileSync(join(dir, "leak.ts"), `token = "${token}"\n`);
      const clean = runCli(["audit", "scan", "secret-scan", dir]);
      expect(clean.exitCode).toBe(0);
      expect(cliEnvelope(clean, "ok", "audit.scan.ok").data).toMatchObject({ findings: [], unreadableFiles: 0, filesScanned: 1 });

      const missing = runCli(["audit", "scan", "secret-scan", join(dir, "no-such-dir")]);
      expect(missing.exitCode).toBe(2);
      expect(cliEnvelope(missing, "usage", "command.invalid-input").message).toContain("not a directory");
    });
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "main.ts"), "const ok = 1;\n");
      const nonGit = runCli(["audit", "scan", "secret-scan", dir]);
      expect(nonGit.exitCode).toBe(2);
      expect(cliEnvelope(nonGit, "usage", "command.invalid-input").message).toContain("not a git repository or git unavailable");
    });
  });

  test("unreadable tracked file forces non-zero even with no findings", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      const locked = join(dir, "locked.txt");
      writeFileSync(locked, "benign content\n");
      execFileSync("git", ["add", "-A"], { cwd: dir });
      chmodSync(locked, 0o000);
      try {
        const result = runCli(["audit", "scan", "secret-scan", dir]);
        expect(result.exitCode).not.toBe(0);
        const envelope = cliEnvelope(result, "refused", "audit.secret-scan.incomplete");
        expect(envelope.message).toContain("failed to read");
        expect(envelope.details?.unreadableFiles).toBe(1);
      } finally {
        chmodSync(locked, 0o644);
      }
    });
  });
});

describe("mstar audit scan supply-chain — lockfile + workflow checks", () => {
  test("missing or duplicate lockfiles fail exit 1; single lockfile + SHA-pinned workflow passes exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const missing = runCli(["audit", "scan", "supply-chain", dir]);
      expect(missing.exitCode).toBe(1);
      expect(cliEnvelope(missing, "refused", "audit.supply-chain.findings").details?.findings?.map(({ kind }) => kind)).toContain("lockfile-missing");

      writeFileSync(join(dir, "package-lock.json"), "{}\n");
      writeFileSync(join(dir, "yarn.lock"), "{}\n");
      const dup = runCli(["audit", "scan", "supply-chain", dir]);
      expect(dup.exitCode).toBe(1);
      expect(cliEnvelope(dup, "refused", "audit.supply-chain.findings").details?.findings?.map(({ kind }) => kind)).toContain("lockfile-duplicate");
    });
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "bun.lock"), "{}\n");
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      const sha = "a".repeat(40);
      writeFileSync(join(dir, ".github", "workflows", "ci.yml"), ["name: ci", "on:", "  push:", "jobs:", "  build:", "    steps:", `      - uses: actions/checkout@${sha}`].join("\n") + "\n");
      const clean = runCli(["audit", "scan", "supply-chain", dir]);
      expect(clean.exitCode).toBe(0);
      expect(cliEnvelope(clean, "ok", "audit.scan.ok").data).toMatchObject({ ok: true, violations: [], findings: [] });
    });
  });
});

describe("mstar audit validate — review report credential validation", () => {
  test("help/schema publish audit.validate and clean report returns ok exit 0", () => {
    withTempDir("mstar-audit-validate-", (dir) => {
      const report = join(dir, "README.md");
      writeFileSync(report, "# Codebase audit — standard round 1\n\n## Findings\nClean.\n");
      const help = runCli(["audit", "--help"]);
      expect(help.exitCode).toBe(0);
      expect(help.stdout).toContain("validate");
      const schema = runCli(["schema", "--command", "audit.validate"]);
      expect(schema.exitCode).toBe(0);
      const descriptor = (JSON.parse(schema.stdout) as { data: { descriptor: { id: string; effects: string[]; required: string[]; input: { properties: Record<string, unknown> } } } }).data.descriptor;
      expect(descriptor).toMatchObject({ id: "audit.validate", effects: ["read", "validate"], required: ["report"] });
      expect(Object.keys(descriptor.input.properties).sort()).toEqual(["list", "offset", "report"]);

      const result = runCli(["audit", "validate", report]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "audit.validate.ok").data).toEqual({
        ok: true, violations: [], secrets: [], counts: { violations: 0, secrets: 0 }, page: { list: null, offset: 0, nextOffset: null },
      });
    });
  });

  test("invalid offset argv parses as usage exit 2", () => {
    withTempDir("mstar-audit-validate-refused-", (dir) => {
      const clean = join(dir, "README.md");
      writeFileSync(clean, "# Codebase audit\n\nClean.\n");
      for (const args of [["--offset=-1"], ["--offset=1.5"]]) {
        const invalid = runCli(["audit", "validate", clean, ...args]);
        expect(invalid.exitCode).toBe(2);
        expect(cliEnvelope(invalid, "usage", "command.invalid-input").details?.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ path: "offset" })]));
      }
    });
  });
});

describe("mstar audit verbs", () => {
  test("help lists only published verbs; retired verbs exit 2", () => {
    const help = runCli(["audit", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const verb of ["report", "scan", "validate"]) expect(help.stdout).toContain(verb);
    expect(help.stdout).not.toMatch(/^\s+promote\b/m);
    expect(help.stdout).not.toContain("--delivery-kind");
    for (const retired of ["scaffold", "secret-scan", "supply-chain"]) expect(runCli(["audit", retired, "x"]).exitCode).toBe(2);
    expect(runCli(["audit", "promote", "some-dir", "--delivery-kind", "development"]).exitCode).toBe(2);
  });
});

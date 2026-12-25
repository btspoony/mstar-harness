import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AUDIT_VALIDATE_PAGE_SIZE } from "@mstar-harness/engine/kernel";
import { setArtifactStore } from "@mstar-harness/engine/workflow";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { getAuditCommandDefinitions } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  setArtifactStore(undefined);
});

function tempRoot(prefix = "mstar-audit-"): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function command(id: string) {
  const found = getAuditCommandDefinitions().find((definition) => definition.id === id);
  if (found === undefined) throw new Error(`missing ${id}`);
  return found;
}

function context(cwd: string, spawnOverride?: InvocationContext["effects"]["spawn"]): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) {
        if (spawnOverride !== undefined) return spawnOverride(request);
        try {
          const stdout = execFileSync(request.argv[0]!, request.argv.slice(1), {
            cwd: request.cwd,
            env: { ...process.env, ...request.env },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            signal: request.signal,
          });
          return { exitCode: 0, signal: null, stdout, stderr: "" };
        } catch (error) {
          const failure = error as NodeJS.ErrnoException & { status?: number | null; stdout?: Buffer | string; stderr?: Buffer | string; signal?: NodeJS.Signals | null };
          return { exitCode: failure.status ?? 1, signal: failure.signal ?? null, stdout: String(failure.stdout ?? ""), stderr: String(failure.stderr ?? failure.message) };
        }
      },
      async startDashboard() { throw new Error("not available"); },
      async startView() { throw new Error("not available"); },
      async openBrowser() { throw new Error("not available"); },
    },
  };
}

function gitInit(root: string): void {
  execFileSync("git", ["init", "--quiet"], { cwd: root });
}

const VALID_FINDING = { title: "X", description: "d", priority: "P1", effort: "M", risk: "LOW", category: "perf" };
const CLEAN_REPORT = "# Codebase audit — standard round 1\n\n## Findings\nNo credential patterns here.\n";
const SECRET_REPORT = `${CLEAN_REPORT}\nconst password = "fixture-credential-0001";\n`;

type ValidateDetails = {
  ok: boolean;
  violations: Array<{ ok: boolean; severity: string; code: string; message: string; fix?: string }>;
  secrets: Array<{ line: number; type: string }>;
  counts: { violations: number; secrets: number };
  page: { list: "violations" | "secrets" | null; offset: number; nextOffset: number | null };
};

describe("audit family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "audit").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});

describe("audit command family", () => {
  test("scaffold writes the run report into the declared --dir override", async () => {
    const root = tempRoot();
    const findings = path.join(root, "findings.json");
    const outDir = path.join(root, "audit-2026-09-27");
    writeFileSync(findings, JSON.stringify([{ ...VALID_FINDING, title: "Leaked credential", description: "Credential is exposed", category: "security", evidence: ["settings.ts:9"] }]));
    const result = await command("audit.report").execute({ findings, dir: outDir, sha: "abc1234", date: "2026-09-27", repo: "fixture" }, context(root));
    expect(result.status).toBe("ok");
    expect(result.data).toMatchObject({ outDir, file: path.join(outDir, "README.md"), date: "2026-09-27", level: "standard", round: 1 });
    expect(readFileSync(path.join(outDir, "README.md"), "utf8")).toContain("Credential is exposed");
    expect(readdirSync(outDir)).toEqual(["README.md"]);
  });

  test("--dir rejects --level/--round; defaults resolve under {REVIEW_DIR}/<date>-codebase-<level>-<round>", async () => {
    const root = realpathSync(tempRoot());
    gitInit(root);
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    const findings = path.join(root, "findings.json");
    writeFileSync(findings, JSON.stringify([VALID_FINDING]));

    const pinned = await command("audit.report").execute({ findings, dir: path.join(root, "pinned"), level: "thorough", round: "0", date: "2026-09-27" }, context(root));
    expect(pinned).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(existsSync(path.join(root, "pinned"))).toBe(false);

    const reviewsDir = path.join(root, ".mstar", "reviews");
    expect(await command("audit.report").execute({ findings, sha: "abc1234", date: "2026-09-27" }, context(root))).toMatchObject({
      status: "ok", data: { outDir: path.join(reviewsDir, "2026-09-27-codebase-standard-1"), level: "standard", round: 1 },
    });
    expect(await command("audit.report").execute({ findings, sha: "abc1234", date: "2026-09-27", level: "deep" }, context(root))).toMatchObject({
      status: "ok", data: { outDir: path.join(reviewsDir, "2026-09-27-codebase-deep-1"), level: "deep", round: 1 },
    });
    expect(await command("audit.report").execute({ findings, sha: "abc1234", date: "2026-09-27", round: "2" }, context(root))).toMatchObject({
      status: "ok", data: { outDir: path.join(reviewsDir, "2026-09-27-codebase-standard-2"), round: 2 },
    });
    const elsewhere = path.join(root, "elsewhere");
    expect(await command("audit.report").execute({ findings, sha: "abc1234", date: "2026-09-27", reviewsDir: elsewhere }, context(root))).toMatchObject({
      status: "ok", data: { outDir: path.join(elsewhere, "2026-09-27-codebase-standard-1") },
    });
    for (const bad of [{ level: "thorough" }, { round: "0" }, { round: "two" }]) {
      expect(await command("audit.report").execute({ findings, sha: "abc1234", ...bad }, context(root))).toMatchObject({ status: "usage", exitCode: 2 });
    }
  });

  // see packages/commands/src/families/audit.impl.ts (parseFindings): migrated from CLI subprocess matrix.
  test.each([
    ["malformed JSON", "not json", "not valid JSON"],
    ["JSON null root", "null", "must be an array or an object with a findings array"],
    ["empty object", "{}", "must be an array or an object with a findings array"],
    ["findings: null", JSON.stringify({ findings: null }), "must be an array or an object with a findings array"],
    ["retired rejected key", JSON.stringify({ findings: [VALID_FINDING], rejected: [{ title: "Add dark mode", reason: "nope" }] }), '"rejected" is not a scaffold input'],
    ["invalid hardeningChecked kind", JSON.stringify({ findings: [VALID_FINDING], hardeningChecked: [{ kind: "Note", text: "x" }] }), "kind must be Hardening|Checked and clean"],
    ["invalid priority enum", JSON.stringify([{ ...VALID_FINDING, priority: "P9" }]), "priority must be one of P1|P2|P3"],
    ["missing description", JSON.stringify([{ title: "X", priority: "P1", effort: "M", risk: "LOW", category: "perf" }]), "needs non-empty title and description"],
    ["confidence: null", JSON.stringify([{ ...VALID_FINDING, confidence: null }]), "confidence must be one of"],
    ["confidence: CERTAIN", JSON.stringify([{ ...VALID_FINDING, confidence: "CERTAIN" }]), "confidence must be one of"],
    ["evidence string", JSON.stringify([{ ...VALID_FINDING, evidence: "src/a.ts:1" }]), "evidence must be an array"],
    ["evidence number entry", JSON.stringify([{ ...VALID_FINDING, evidence: [42] }]), "evidence[0]"],
    ["evidence missing file", JSON.stringify([{ ...VALID_FINDING, evidence: [{ line: 1, description: "missing" }] }]), "evidence[0]"],
    ["evidence string line", JSON.stringify([{ ...VALID_FINDING, evidence: [{ file: "src/a.ts", line: "88", description: "d" }] }]), "line must be a positive integer"],
    ["evidence line 0", JSON.stringify([{ ...VALID_FINDING, evidence: [{ file: "src/a.ts", line: 0, description: "d" }] }]), "line must be a positive integer"],
    ["evidence blank desc", JSON.stringify([{ ...VALID_FINDING, evidence: [{ file: "src/a.ts", description: "   " }] }]), "evidence[0]"],
    ["blank fixSketch", JSON.stringify([{ ...VALID_FINDING, fixSketch: "" }]), "fixSketch must be a non-empty string"],
    ["blank verification", JSON.stringify([{ ...VALID_FINDING, verification: "   " }]), "verification must be a non-empty string"],
    ["fingerprint: null", JSON.stringify([{ ...VALID_FINDING, fingerprint: null }]), "fingerprint must be a non-empty string"],
    ["fingerprint: 42", JSON.stringify([{ ...VALID_FINDING, fingerprint: 42 }]), "fingerprint must be a non-empty string"],
    ["fingerprint: empty", JSON.stringify([{ ...VALID_FINDING, fingerprint: "" }]), "fingerprint must be a non-empty string"],
    ["trace non-array", JSON.stringify([{ ...VALID_FINDING, trace: "not-an-array" }]), "trace must be an array"],
    ["trace empty", JSON.stringify([{ ...VALID_FINDING, trace: [] }]), "audit.finding.trace.empty"],
    ["trace missing scope", JSON.stringify([{ ...VALID_FINDING, trace: [{ kind: "entrypoint", file: "src/a.ts", line: 1, description: "d" }] }]), "trace"],
    ["trace bad kind", JSON.stringify([{ ...VALID_FINDING, trace: [{ kind: "middle", file: "src/a.ts", line: 1, scope: "s", description: "d" }] }]), "trace"],
    ["severity missing overall", JSON.stringify([{ ...VALID_FINDING, severity: { likelihood: "high", impact: "high" } }]), "severity"],
    ["severity bad rank", JSON.stringify([{ ...VALID_FINDING, severity: { likelihood: "high", impact: "high", overall: "CERTAIN" } }]), "severity"],
    ["proposedDiff empty", JSON.stringify([{ ...VALID_FINDING, proposedDiff: "" }]), "proposedDiff"],
    ["proposedDiff blank", JSON.stringify([{ ...VALID_FINDING, proposedDiff: "   \n" }]), "proposedDiff"],
    ["proposedDiff null", JSON.stringify([{ ...VALID_FINDING, proposedDiff: null }]), "proposedDiff"],
    ["proposedDiff number", JSON.stringify([{ ...VALID_FINDING, proposedDiff: 42 }]), "proposedDiff"],
  ] as const)("parseFindings rejects %s without writing or echoing values", async (_label, payload, messageFragment) => {
    const root = tempRoot();
    const findings = path.join(root, "findings.json");
    const outDir = path.join(root, "out");
    writeFileSync(findings, payload);
    const result = await command("audit.report").execute({ findings, dir: outDir, date: "2026-09-28" }, context(root));
    expect(result).toMatchObject({ status: "usage", exitCode: 2 });
    if (result.status === "ok") throw new Error("expected usage refusal");
    expect(result.message).toContain(messageFragment);
    expect(result.message).not.toContain("CERTAIN");
    expect(result.message).not.toContain("src/a.ts");
    expect(existsSync(outDir)).toBe(false);
  });

  test("secret scan and supply-chain checks surface real engine findings without disclosing secret values", async () => {
    const secretRoot = tempRoot();
    gitInit(secretRoot);
    writeFileSync(path.join(secretRoot, "credentials.ts"), 'const token = "ghp_abcdefghijklmnopqrstuvwxyz1234567890";\n');
    execFileSync("git", ["add", "credentials.ts"], { cwd: secretRoot });
    const secret = await command("audit.scan").execute({ kind: "secret-scan", path: secretRoot }, context(secretRoot));
    expect(secret.details).toMatchObject({ findings: expect.arrayContaining([expect.objectContaining({ file: path.join(secretRoot, "credentials.ts"), line: 1 })]) });
    expect(JSON.stringify(secret)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz1234567890");

    const scRoot = tempRoot();
    writeFileSync(path.join(scRoot, "package-lock.json"), "{}\n");
    writeFileSync(path.join(scRoot, "bun.lock"), "{}\n");
    mkdirSync(path.join(scRoot, ".github", "workflows"), { recursive: true });
    writeFileSync(path.join(scRoot, ".github", "workflows", "ci.yml"), "on: pull_request_target\njobs:\n  test:\n    steps:\n      - uses: actions/checkout@main\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}\n");
    const sc = await command("audit.scan").execute({ kind: "supply-chain", path: scRoot }, context(scRoot));
    expect(sc).toMatchObject({ status: "refused", code: "audit.supply-chain.findings", exitCode: 1 });
    expect(sc.message.split("\n")[0]).toMatch(/^\d+ supply-chain findings$/);
    expect(sc.details).toMatchObject({
      helpRoute: "mstar audit scan --help",
      findings: expect.arrayContaining([
        expect.objectContaining({ kind: "lockfile-duplicate" }),
        expect.objectContaining({ kind: "action-unpinned", file: ".github/workflows/ci.yml" }),
        expect.objectContaining({ kind: "pull_request_target-head", file: ".github/workflows/ci.yml" }),
      ]),
    });
  });

  test("uncoded secret-scan throws classify internal vs cancelled with unknown commitState", async () => {
    const base = context(tempRoot(), async () => { throw new Error("boom"); });
    const internal = await command("audit.scan").execute({ kind: "secret-scan" }, base);
    expect(internal).toMatchObject({ status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false });
    expect((internal as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));

    const cancelled = await command("audit.scan").execute({ kind: "secret-scan" }, { ...base, signal: AbortSignal.abort() });
    expect(cancelled).toMatchObject({ status: "error", code: "command.cancelled", category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled" });
    expect((cancelled as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });
});

describe("audit.validate parity", () => {
  test("a report carrying one credential is refused with counts and {line, type} rows", async () => {
    const root = tempRoot("mstar-audit-validate-");
    const report = path.join(root, "README.md");
    writeFileSync(report, SECRET_REPORT);
    const result = await executeCommand("audit.validate", { report }, context(root));
    expect(result).toMatchObject({ status: "refused", code: "audit.validate.secrets-found", exitCode: 1 });
    if (result.status === "ok") throw new Error("expected a refused envelope");
    expect(result.message).toContain(`1 credential finding(s) in ${report}`);
    expect(result.message).toContain("mstar-audit Hard Rule 4");
    const details = result.details as ValidateDetails;
    expect(details.ok).toBe(false);
    expect(details.counts).toEqual({ violations: 1, secrets: 1 });
    expect(details.page).toEqual({ list: null, offset: 0, nextOffset: null });
    expect(details.secrets).toHaveLength(1);
    expect(Object.keys(details.secrets[0]!).sort()).toEqual(["line", "type"]);
    expect(details.secrets[0]!.type).toBe("password");
    expect(details.violations[0]).toMatchObject({ ok: false, severity: "high", code: "audit.secrets.found" });
  });

  test("both lists page together with nextOffset as handle and list narrows one", async () => {
    const root = tempRoot("mstar-audit-validate-");
    const report = path.join(root, "many.md");
    const total = AUDIT_VALIDATE_PAGE_SIZE + 2;
    const lines = Array.from({ length: total }, (_, index) => `const password = "fixture-credential-${String(index).padStart(4, "0")}";`);
    writeFileSync(report, `${CLEAN_REPORT}\n${lines.join("\n")}\n`);

    const first = (await executeCommand("audit.validate", { report }, context(root))).details as ValidateDetails;
    expect(first.counts).toEqual({ violations: total, secrets: total });
    expect(first.violations).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(first.secrets).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(first.page).toEqual({ list: null, offset: 0, nextOffset: AUDIT_VALIDATE_PAGE_SIZE });

    const second = (await executeCommand("audit.validate", { report, offset: first.page.nextOffset! }, context(root))).details as ValidateDetails;
    expect([second.violations.length, second.secrets.length]).toEqual([2, 2]);
    expect(second.secrets.every((row) => Object.keys(row).sort().join(",") === "line,type")).toBe(true);
    expect(second.page).toEqual({ list: null, offset: AUDIT_VALIDATE_PAGE_SIZE, nextOffset: null });

    const secretsOnly = (await executeCommand("audit.validate", { report, list: "secrets", offset: first.page.nextOffset! }, context(root))).details as ValidateDetails;
    expect(secretsOnly.violations).toEqual([]);
    expect(secretsOnly.secrets).toHaveLength(2);
    expect(secretsOnly.page).toEqual({ list: "secrets", offset: AUDIT_VALIDATE_PAGE_SIZE, nextOffset: null });

    const violationsOnly = (await executeCommand("audit.validate", { report, list: "violations" }, context(root))).details as ValidateDetails;
    expect(violationsOnly.secrets).toEqual([]);
    expect(violationsOnly.violations).toHaveLength(AUDIT_VALIDATE_PAGE_SIZE);
    expect(violationsOnly.page).toEqual({ list: "violations", offset: 0, nextOffset: AUDIT_VALIDATE_PAGE_SIZE });
  });

  test("missing and unreadable reports refuse without throwing", async () => {
    const root = tempRoot("mstar-audit-validate-");
    const missing = await executeCommand("audit.validate", { report: path.join(root, "missing.md") }, context(root));
    expect(missing).toMatchObject({ status: "refused", code: "audit.validate.report-missing", exitCode: 1 });
    expect(String((missing.details as { recovery?: unknown }).recovery)).toContain("mstar harness paths");

    const asDirectory = path.join(root, "as-directory.md");
    mkdirSync(asDirectory, { recursive: true });
    const unreadable = await executeCommand("audit.validate", { report: asDirectory }, context(root));
    expect(unreadable).toMatchObject({ status: "refused", code: "audit.validate.report-unreadable", exitCode: 1 });
    expect(String((unreadable.details as { recovery?: unknown }).recovery)).toContain("mstar harness paths");
  });

  test("clean report returns ok and invalid offsets return usage exit 2", async () => {
    const root = tempRoot("mstar-audit-validate-");
    const report = path.join(root, "README.md");
    writeFileSync(report, CLEAN_REPORT);
    expect(await executeCommand("audit.validate", { report }, context(root))).toMatchObject({
      status: "ok", code: "audit.validate.ok", exitCode: 0,
      data: { ok: true, violations: [], secrets: [], counts: { violations: 0, secrets: 0 }, page: { list: null, offset: 0, nextOffset: null } },
    });
    expect(await executeCommand("audit.validate", { report, list: "secrets", offset: 4 }, context(root))).toMatchObject({
      status: "ok", data: { page: { list: "secrets", offset: 4, nextOffset: null } },
    });
    for (const offset of [-1, 1.5, "1"]) {
      expect(await executeCommand("audit.validate", { report, offset }, context(root))).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    }
  });
});

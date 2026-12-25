import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "../../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/dist/mstar-harness.js");
const SCRIPT_ENTRY = join(REPO_ROOT, "scripts/lint-test-hygiene.ts");

const tempRoots: string[] = [];
const CLI_TEST_TIMEOUT_MS = 15_000;

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=t3-lint-test@example.invalid", "-c", "user.name=T3 Lint Test", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

function makeRepo(initialFiles: Record<string, string> = {}): { root: string; baseSha: string } {
  const raw = mkdtempSync(join(tmpdir(), "mstar-lint-t3-"));
  const root = realpathSync(raw);
  tempRoots.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  writeFiles(root, { "README.md": "# Fixture\n", ...initialFiles });
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  const baseSha = git(root, ["rev-parse", "HEAD"]);
  return { root, baseSha };
}

function commitChanges(root: string, files: Record<string, string>, message = "change"): void {
  writeFiles(root, files);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", message]);
}

type CliRun = {
  exitCode: number;
  stdout: string;
  stderr: string;
  envelope?: Record<string, unknown>;
};

function runCli(cwd: string, args: string[]): CliRun {
  const proc = spawnSync("node", [CLI_ENTRY, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, MSTAR_CLI_PROJECT_ROOT: cwd },
  });
  const stdout = proc.stdout ?? "";
  const stderr = proc.stderr ?? "";
  let envelope: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(stdout);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      envelope = parsed as Record<string, unknown>;
    }
  } catch {
    envelope = undefined;
  }
  return { exitCode: proc.status ?? 1, stdout, stderr, envelope };
}

function violationCodes(env?: Record<string, unknown>): string[] {
  const details = env?.details as { results?: { violations?: { code?: string }[] }[] } | undefined;
  return (details?.results ?? []).flatMap((r) => (r.violations ?? []).map((v) => v.code ?? ""));
}

function allMarkers(env?: Record<string, unknown>): string[] {
  const container = (env?.status === "ok" ? env.data : env?.details) as { results?: { markers?: string[] }[] } | undefined;
  return (container?.results ?? []).flatMap((r) => r.markers ?? []);
}

function recoveryOf(env?: Record<string, unknown>): string {
  const details = env?.details as { recovery?: string } | undefined;
  return String(details?.recovery ?? env?.recovery ?? "");
}

describe("mstar lint T3 CLI contract", () => {
  test("lint --help documents test-hygiene, locked-paths, and arch-boundary", () => {
    const res = runCli(REPO_ROOT, ["lint", "--help"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("test-hygiene");
    expect(res.stdout).toContain("locked-paths");
    expect(res.stdout).toContain("arch-boundary");
    for (const token of [
      "twin-file",
      "bloated-file-growth",
      "accretion-ratio",
      "ratchet",
      "invariant_paths",
      "twin_file",
      "bloated_file_growth",
      "max_test_file_lines",
      "accretion_ratio",
      "max_test_to_prod_ratio",
    ]) {
      expect(res.stdout).toContain(token);
    }
  });

  describe("test-hygiene", () => {
    test("requires --diff-base <ref>", () => {
      const { root } = makeRepo();
      const res = runCli(root, ["lint", "--type", "test-hygiene"]);
      expect(res.exitCode).toBe(2);
      expect(res.envelope?.status).toBe("usage");
      expect(String(res.envelope?.message ?? "")).toContain("--diff-base");
    });

    test("flags touched internal relative mock, ignores external package mock and untouched historical mock", () => {
      const { root, baseSha } = makeRepo({
        "test/service.test.ts": [
          'vi.mock("./historical");',
          'vi.mock("pg");',
          "export const ok = 1;",
          "",
        ].join("\n"),
      });
      commitChanges(root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "test/service.test.ts": [
          'vi.mock("./historical");',
          'vi.mock("pg");',
          'vi.mock("./dep");',
          "export const ok = 1;",
          "",
        ].join("\n"),
      });
      const res = runCli(root, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.status).toBe("refused");
      expect(violationCodes(res.envelope)).toEqual(["lint.test-hygiene.internal-mock"]);
      const findings = (res.envelope?.details as { findings: { message: string; line: number }[] }).findings;
      expect(findings).toHaveLength(1);
      expect(findings[0]!.line).toBe(3);
      expect(findings[0]!.message).toContain("./dep");
      expect(recoveryOf(res.envelope)).toContain("/codebase-test-rebalance");
    });

    test("flags test-only export and allows normal export", () => {
      const { root, baseSha } = makeRepo({
        "src/mod.ts": "export function run(): number { return 1; }\n",
      });
      commitChanges(root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/mod.ts": [
          "export function run(): number { return 1; }",
          "export function helper(): number { return 2; }",
          "export function __testOnlyReset(): void {}",
          "",
        ].join("\n"),
      });
      const res = runCli(root, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(violationCodes(res.envelope)).toEqual(["lint.test-hygiene.test-only-export"]);
      const findings = (res.envelope?.details as { findings: { message: string; line: number }[] }).findings;
      expect(findings).toHaveLength(1);
      expect(findings[0]!.line).toBe(3);
      expect(findings[0]!.message).toContain("__testOnlyReset");
    });

    test("flags new non-invariant src mirror test unless paired with contract test or listed in invariant_paths", () => {
      const solo = makeRepo();
      commitChanges(solo.root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/foo.test.ts": "export const t = 1;\n",
      });
      const soloRes = runCli(solo.root, ["lint", "--type", "test-hygiene", "--diff-base", solo.baseSha]);
      expect(soloRes.exitCode).toBe(1);
      expect(violationCodes(soloRes.envelope)).toEqual(["lint.test-hygiene.non-invariant-mirror"]);

      const paired = makeRepo();
      commitChanges(paired.root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/foo.test.ts": "export const t = 1;\n",
        "test/foo.contract.test.ts": "export const c = 1;\n",
      });
      const pairedRes = runCli(paired.root, ["lint", "--type", "test-hygiene", "--diff-base", paired.baseSha]);
      expect(pairedRes.exitCode).toBe(0);
      expect(pairedRes.envelope?.status).toBe("ok");

      const invariant = makeRepo();
      commitChanges(invariant.root, {
        ".mstarc": "[testing]\nratchet=error\ninvariant_paths=src/core/**\n",
        "src/core/calc.test.ts": "export const t = 1;\n",
      });
      const invariantRes = runCli(invariant.root, ["lint", "--type", "test-hygiene", "--diff-base", invariant.baseSha]);
      expect(invariantRes.exitCode).toBe(0);
      expect(invariantRes.envelope?.status).toBe("ok");

      const docOnly = makeRepo({ "test/README.md": "# Tests\n" });
      commitChanges(docOnly.root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/foo.test.ts": "export const t = 1;\n",
        "test/README.md": "# Updated\n",
        "test/fixtures/data.json": "{}\n",
      });
      const docOnlyRes = runCli(docOnly.root, ["lint", "--type", "test-hygiene", "--diff-base", docOnly.baseSha]);
      expect(docOnlyRes.exitCode).toBe(1);
      expect(violationCodes(docOnlyRes.envelope)).toEqual(["lint.test-hygiene.non-invariant-mirror"]);

      const deletedTest = makeRepo({ "test/old.test.ts": "export const old = 1;\n" });
      git(deletedTest.root, ["rm", "-q", "test/old.test.ts"]);
      commitChanges(deletedTest.root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/foo.test.ts": "export const t = 1;\n",
      });
      const deletedTestRes = runCli(deletedTest.root, ["lint", "--type", "test-hygiene", "--diff-base", deletedTest.baseSha]);
      expect(deletedTestRes.exitCode).toBe(1);
      expect(violationCodes(deletedTestRes.envelope)).toEqual(["lint.test-hygiene.non-invariant-mirror"]);

      const emptyMirror = makeRepo();
      commitChanges(emptyMirror.root, {
        ".mstarc": "[testing]\nratchet=error\n",
        "src/empty.test.ts": "",
      });
      const emptyMirrorRes = runCli(emptyMirror.root, ["lint", "--type", "test-hygiene", "--diff-base", emptyMirror.baseSha]);
      expect(emptyMirrorRes.exitCode).toBe(1);
      expect(violationCodes(emptyMirrorRes.envelope)).toEqual(["lint.test-hygiene.non-invariant-mirror"]);
    }, CLI_TEST_TIMEOUT_MS);

    test("ratchet=warn exits 0 with markers and stderr warning count; ratchet=off exits 0 cleanly", () => {
      const warn = makeRepo();
      commitChanges(warn.root, {
        ".mstarc": "[testing]\nratchet=warn\n",
        "src/bar.test.ts": 'vi.mock("./dep");\n',
      });
      const warnRes = runCli(warn.root, ["lint", "--type", "test-hygiene", "--diff-base", warn.baseSha]);
      expect(warnRes.exitCode).toBe(0);
      expect(warnRes.envelope?.status).toBe("ok");
      expect(allMarkers(warnRes.envelope).length).toBeGreaterThanOrEqual(2);
      expect(warnRes.stderr).toContain("test-hygiene warnings: 2");

      const off = makeRepo();
      commitChanges(off.root, {
        ".mstarc": "[testing]\nratchet=off\n",
        "src/bar.test.ts": 'vi.mock("./dep");\n',
      });
      const offRes = runCli(off.root, ["lint", "--type", "test-hygiene", "--diff-base", off.baseSha]);
      expect(offRes.exitCode).toBe(0);
      expect(offRes.envelope?.status).toBe("ok");
      expect(allMarkers(offRes.envelope)).toEqual([]);
      expect(offRes.stderr).toBe("");
    }, CLI_TEST_TIMEOUT_MS);

    test("refuses invalid [testing] ratchet value with testing.invalid-value and recovery", () => {
      const { root, baseSha } = makeRepo();
      commitChanges(root, {
        ".mstarc": "[testing]\nratchet=strict\n",
      });
      const res = runCli(root, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("testing.invalid-value");
      expect(recoveryOf(res.envelope)).toContain(".mstarc");
      expect(recoveryOf(res.envelope)).toContain("mstar lint --help");
    });

    test("detects same-dir and cross-layer twin-file additions and allows pure git mv", () => {
      const sameDir = makeRepo({ "test/widget.test.ts": "export const w = 1;\n" });
      commitChanges(sameDir.root, {
        ".mstarc": "[testing]\nratchet=error\ntwin_file=error\n",
        "test/widget-family.test.ts": "export const w2 = 2;\n",
      });
      const sameDirRes = runCli(sameDir.root, ["lint", "--type", "test-hygiene", "--diff-base", sameDir.baseSha]);
      expect(sameDirRes.exitCode).toBe(1);
      expect(violationCodes(sameDirRes.envelope)).toEqual(["lint.test-hygiene.twin-file"]);

      const crossLayer = makeRepo({ "test/widget.test.ts": "export const w = 1;\n" });
      commitChanges(crossLayer.root, {
        ".mstarc": "[testing]\nratchet=error\ntwin_file=error\ninvariant_paths=src/**\n",
        "src/widget.test.ts": "export const w2 = 2;\n",
      });
      const crossLayerRes = runCli(crossLayer.root, ["lint", "--type", "test-hygiene", "--diff-base", crossLayer.baseSha]);
      expect(crossLayerRes.exitCode).toBe(1);
      expect(violationCodes(crossLayerRes.envelope)).toEqual(["lint.test-hygiene.twin-file"]);

      const moved = makeRepo({
        ".mstarc": "[testing]\nratchet=error\ntwin_file=error\n",
        "src/x.test.ts": "export const x = 1;\n",
      });
      mkdirSync(join(moved.root, "test"), { recursive: true });
      git(moved.root, ["mv", "src/x.test.ts", "test/x.test.ts"]);
      git(moved.root, ["commit", "-q", "-m", "move test"]);
      const movedRes = runCli(moved.root, ["lint", "--type", "test-hygiene", "--diff-base", moved.baseSha]);
      expect(movedRes.exitCode).toBe(0);
      expect(movedRes.envelope?.status).toBe("ok");
      expect(movedRes.stderr).toBe("");
    }, CLI_TEST_TIMEOUT_MS);

    test("checks bloated-file-growth for warn, error, shrinking, and net-zero edits", () => {
      const bloated = Array.from({ length: 1501 }, (_, i) => `export const line${i} = ${i};`).join("\n") + "\n";

      const growWarn = makeRepo({
        ".mstarc": "[testing]\nratchet=error\nbloated_file_growth=warn\nmax_test_file_lines=1500\n",
        "test/big.test.ts": bloated,
      });
      commitChanges(growWarn.root, { "test/big.test.ts": `${bloated}export const extra = 1;\n` });
      const growWarnRes = runCli(growWarn.root, ["lint", "--type", "test-hygiene", "--diff-base", growWarn.baseSha]);
      expect(growWarnRes.exitCode).toBe(0);
      expect(growWarnRes.stderr).toContain("test-hygiene warnings: 1");
      expect(allMarkers(growWarnRes.envelope).some((m) => m.includes("bloated-file-growth"))).toBe(true);

      const growErr = makeRepo({
        ".mstarc": "[testing]\nratchet=error\nbloated_file_growth=error\nmax_test_file_lines=1500\n",
        "test/big.test.ts": bloated,
      });
      commitChanges(growErr.root, { "test/big.test.ts": `${bloated}export const extra = 1;\n` });
      const growErrRes = runCli(growErr.root, ["lint", "--type", "test-hygiene", "--diff-base", growErr.baseSha]);
      expect(growErrRes.exitCode).toBe(1);
      expect(violationCodes(growErrRes.envelope)).toEqual(["lint.test-hygiene.bloated-file-growth"]);

      const netZero = makeRepo({
        ".mstarc": "[testing]\nratchet=error\nbloated_file_growth=error\nmax_test_file_lines=1500\n",
        "test/big.test.ts": bloated,
      });
      commitChanges(netZero.root, { "test/big.test.ts": bloated.replace("line0 = 0", "line0 = 99") });
      const netZeroRes = runCli(netZero.root, ["lint", "--type", "test-hygiene", "--diff-base", netZero.baseSha]);
      expect(netZeroRes.exitCode).toBe(0);

      const shrink = makeRepo({
        ".mstarc": "[testing]\nratchet=error\nbloated_file_growth=error\nmax_test_file_lines=1500\n",
        "test/big.test.ts": `${bloated}export const extra = 1;\n`,
      });
      commitChanges(shrink.root, { "test/big.test.ts": bloated });
      const shrinkRes = runCli(shrink.root, ["lint", "--type", "test-hygiene", "--diff-base", shrink.baseSha]);
      expect(shrinkRes.exitCode).toBe(0);
    }, CLI_TEST_TIMEOUT_MS);

    test("checks accretion-ratio thresholds, pure-test diffs, and warn vs error modes", () => {
      const makeLines = (prefix: string, count: number): string =>
        Array.from({ length: count }, (_, i) => `export const ${prefix}${i} = ${i};`).join("\n") + "\n";

      const small = makeRepo({ ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n" });
      commitChanges(small.root, { "src/a.ts": makeLines("p", 5), "test/a.test.ts": makeLines("t", 40) });
      expect(runCli(small.root, ["lint", "--type", "test-hygiene", "--diff-base", small.baseSha]).exitCode).toBe(0);

      const pureTest = makeRepo({ ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n" });
      commitChanges(pureTest.root, { "test/a.test.ts": makeLines("t", 100) });
      expect(runCli(pureTest.root, ["lint", "--type", "test-hygiene", "--diff-base", pureTest.baseSha]).exitCode).toBe(0);

      const overWarn = makeRepo({ ".mstarc": "[testing]\nratchet=error\naccretion_ratio=warn\nmax_test_to_prod_ratio=1.5\n" });
      commitChanges(overWarn.root, { "src/a.ts": makeLines("p", 20), "test/a.test.ts": makeLines("t", 90) });
      const overWarnRes = runCli(overWarn.root, ["lint", "--type", "test-hygiene", "--diff-base", overWarn.baseSha]);
      expect(overWarnRes.exitCode).toBe(0);
      expect(overWarnRes.stderr).toContain("test-hygiene warnings: 1");
      expect(allMarkers(overWarnRes.envelope).some((m) => m.includes("accretion-ratio"))).toBe(true);

      const overErr = makeRepo({ ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n" });
      commitChanges(overErr.root, { "src/a.ts": makeLines("p", 20), "test/a.test.ts": makeLines("t", 90) });
      const overErrRes = runCli(overErr.root, ["lint", "--type", "test-hygiene", "--diff-base", overErr.baseSha]);
      expect(overErrRes.exitCode).toBe(1);
      expect(violationCodes(overErrRes.envelope)).toEqual(["lint.test-hygiene.accretion-ratio"]);
    }, CLI_TEST_TIMEOUT_MS);

    test("subtracts deleted test files from net accretion ratio", () => {
      const makeLines = (prefix: string, count: number): string =>
        Array.from({ length: count }, (_, i) => `export const ${prefix}${i} = ${i};`).join("\n") + "\n";

      const repo = makeRepo({
        ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n",
        "test/old.test.ts": makeLines("old", 100),
      });
      git(repo.root, ["rm", "-q", "test/old.test.ts"]);
      commitChanges(repo.root, {
        "test/new.test.ts": makeLines("new", 100),
        "src/a.ts": makeLines("p", 10),
      });
      const res = runCli(repo.root, ["lint", "--type", "test-hygiene", "--diff-base", repo.baseSha]);
      expect(res.exitCode).toBe(0);
      expect(res.envelope?.status).toBe("ok");
    }, CLI_TEST_TIMEOUT_MS);

    test("counts test-directory support files in accretion-ratio totals and offsets deleted lines", () => {
      const makeLines = (prefix: string, count: number): string =>
        Array.from({ length: count }, (_, i) => `export const ${prefix}${i} = ${i};`).join("\n") + "\n";

      const bloated = makeRepo({
        ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n",
        "packages/cli/test/harness.ts": makeLines("old", 10),
        "packages/cli/src/app.ts": makeLines("base", 10),
      });
      commitChanges(bloated.root, {
        "packages/cli/test/harness.ts": makeLines("old", 10) + makeLines("h", 120),
        "packages/cli/src/app.ts": makeLines("base", 10) + makeLines("p", 20),
      });
      const bloatedRes = runCli(bloated.root, ["lint", "--type", "test-hygiene", "--diff-base", bloated.baseSha]);
      expect(bloatedRes.exitCode).toBe(1);
      expect(violationCodes(bloatedRes.envelope)).toEqual(["lint.test-hygiene.accretion-ratio"]);

      const offset = makeRepo({
        ".mstarc": "[testing]\nratchet=error\naccretion_ratio=error\nmax_test_to_prod_ratio=1.5\n",
        "packages/cli/test/harness.ts": makeLines("old", 100),
        "packages/cli/src/app.ts": makeLines("base", 10),
      });
      commitChanges(offset.root, {
        "packages/cli/test/harness.ts": makeLines("h", 120),
        "packages/cli/src/app.ts": makeLines("base", 10) + makeLines("p", 20),
      });
      const offsetRes = runCli(offset.root, ["lint", "--type", "test-hygiene", "--diff-base", offset.baseSha]);
      expect(offsetRes.exitCode).toBe(0);
      expect(offsetRes.envelope?.status).toBe("ok");
    }, CLI_TEST_TIMEOUT_MS);

    test("handles mixed error and warn modes accurately across exit code and stderr", () => {
      const bloated = Array.from({ length: 1501 }, (_, i) => `export const b${i} = ${i};`).join("\n") + "\n";
      const mixed = makeRepo({
        ".mstarc": "[testing]\nratchet=error\ntwin_file=error\nbloated_file_growth=warn\nmax_test_file_lines=1500\n",
        "test/widget.test.ts": "export const w = 1;\n",
        "test/big.test.ts": bloated,
      });
      commitChanges(mixed.root, {
        "test/widget-family.test.ts": "export const w2 = 2;\n",
        "test/big.test.ts": `${bloated}export const extra = 1;\n`,
      });
      const res = runCli(mixed.root, ["lint", "--type", "test-hygiene", "--diff-base", mixed.baseSha]);
      expect(res.exitCode).toBe(1);
      expect(violationCodes(res.envelope)).toEqual(["lint.test-hygiene.twin-file"]);
      expect(res.stderr).toContain("test-hygiene warnings: 1");
      expect(allMarkers(res.envelope).some((m) => m.includes("bloated-file-growth"))).toBe(true);
    }, CLI_TEST_TIMEOUT_MS);

    test("refuses invalid v2 [testing] keys with testing.invalid-value and actionable recovery", () => {
      for (const snippet of [
        "[testing]\nmax_test_file_lines=0\n",
        "[testing]\nmax_test_to_prod_ratio=-1\n",
        "[testing]\ntwin_file=strict\n",
      ]) {
        const { root, baseSha } = makeRepo();
        commitChanges(root, { ".mstarc": snippet });
        const res = runCli(root, ["lint", "--type", "test-hygiene", "--diff-base", baseSha]);
        expect(res.exitCode).toBe(1);
        expect(res.envelope?.code).toBe("testing.invalid-value");
        const rec = recoveryOf(res.envelope);
        for (const key of [
          "ratchet",
          "invariant_paths",
          "twin_file",
          "bloated_file_growth",
          "max_test_file_lines",
          "accretion_ratio",
          "max_test_to_prod_ratio",
          "mstar lint --help",
        ]) {
          expect(rec).toContain(key);
        }
      }
    }, CLI_TEST_TIMEOUT_MS);
  });

  describe("locked-paths", () => {
    test("requires --diff-base <ref>", () => {
      const { root } = makeRepo();
      const res = runCli(root, ["lint", "--type", "locked-paths"]);
      expect(res.exitCode).toBe(2);
      expect(res.envelope?.status).toBe("usage");
    });

    test("passes silently when .mstar/locked-paths.json is absent", () => {
      const { root, baseSha } = makeRepo({ "test/a.test.ts": "export const a = 1;\n" });
      commitChanges(root, { "test/a.test.ts": "export const a = 2;\n" });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(0);
      expect(res.envelope?.status).toBe("ok");
      expect((res.envelope?.data as { present: boolean }).present).toBe(false);
    });

    test("refuses modifying a locked file under legacy manifest without unlocked_records", () => {
      const { root, baseSha } = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      commitChanges(root, { "test/locked.test.ts": "export const a = 2;\n" });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.locked-paths.modified");
      expect(recoveryOf(res.envelope)).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');
    });

    test("refuses deleting or renaming away a locked file without unlocked_records", () => {
      const del = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      git(del.root, ["rm", "-q", "test/locked.test.ts"]);
      git(del.root, ["commit", "-q", "-m", "delete locked"]);
      const delRes = runCli(del.root, ["lint", "--type", "locked-paths", "--diff-base", del.baseSha]);
      expect(delRes.exitCode).toBe(1);
      expect(delRes.envelope?.code).toBe("lint.locked-paths.modified");

      const ren = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      git(ren.root, ["mv", "test/locked.test.ts", "test/moved.test.ts"]);
      git(ren.root, ["commit", "-q", "-m", "rename locked"]);
      const renRes = runCli(ren.root, ["lint", "--type", "locked-paths", "--diff-base", ren.baseSha]);
      expect(renRes.exitCode).toBe(1);
      expect(renRes.envelope?.code).toBe("lint.locked-paths.modified");
    }, CLI_TEST_TIMEOUT_MS);

    test("passes when matching unlocked_records entry with non-empty reason exists and echoes unlock marker", () => {
      const { root, baseSha } = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({
          paths: ["test/locked.test.ts"],
          reason: "acceptance lock",
          unlocked_records: [
            {
              path: "test/locked.test.ts",
              reason: "contract updated by issue #42",
              actor: "owner",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
        }),
      });
      commitChanges(root, { "test/locked.test.ts": "export const a = 2;\n" });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(0);
      expect(res.envelope?.status).toBe("ok");
      const markers = allMarkers(res.envelope);
      expect(markers.some((m) => m.includes("contract updated by issue #42"))).toBe(true);
      const unlocked = (res.envelope?.data as { unlocked: { path: string }[] }).unlocked;
      expect(unlocked).toHaveLength(1);
      expect(unlocked[0]!.path).toBe("test/locked.test.ts");
    });

    test("fails closed on malformed .mstar/locked-paths.json", () => {
      const { root, baseSha } = makeRepo({
        ".mstar/locked-paths.json": "{not valid json",
      });
      commitChanges(root, { "README.md": "# Changed\n" });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.locked-paths.invalid-schema");
      expect(recoveryOf(res.envelope)).toContain(".mstar/locked-paths.json");
      expect(recoveryOf(res.envelope)).toContain("mstar lint --help");
    });

    test("fails closed when .mstar/locked-paths.json is modified to invalid JSON alongside modifying a locked file", () => {
      const { root, baseSha } = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      commitChanges(root, {
        ".mstar/locked-paths.json": "{broken",
        "test/locked.test.ts": "export const a = 2;\n",
      });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.locked-paths.invalid-schema");
    });

    test("fails closed when .mstar/locked-paths.json is deleted alongside modifying a locked file", () => {
      const { root, baseSha } = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      git(root, ["rm", "-q", ".mstar/locked-paths.json"]);
      commitChanges(root, { "test/locked.test.ts": "export const a = 2;\n" });
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.locked-paths.modified");
      const codes = violationCodes(res.envelope);
      expect(codes).toContain("lint.locked-paths.modified");
      expect(codes.length).toBeGreaterThanOrEqual(2);
    });

    test("detects mode-only edits on locked files", () => {
      const { root, baseSha } = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      chmodSync(join(root, "test/locked.test.ts"), 0o755);
      git(root, ["add", "test/locked.test.ts"]);
      git(root, ["commit", "-q", "-m", "chmod locked"]);
      const res = runCli(root, ["lint", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.locked-paths.modified");
    });

    test("refuses removing a locked entry without an unlock record and allows keeping it with a valid unlock record", () => {
      const removed = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      commitChanges(removed.root, {
        ".mstar/locked-paths.json": JSON.stringify({ paths: [], reason: "acceptance lock" }),
        "test/locked.test.ts": "export const a = 2;\n",
      });
      const removedRes = runCli(removed.root, ["lint", "--type", "locked-paths", "--diff-base", removed.baseSha]);
      expect(removedRes.exitCode).toBe(1);
      expect(removedRes.envelope?.code).toBe("lint.locked-paths.modified");

      const unlocked = makeRepo({
        "test/locked.test.ts": "export const a = 1;\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["test/locked.test.ts"], reason: "acceptance lock" }),
      });
      commitChanges(unlocked.root, {
        ".mstar/locked-paths.json": JSON.stringify({
          paths: ["test/locked.test.ts"],
          reason: "acceptance lock",
          unlocked_records: [
            {
              path: "test/locked.test.ts",
              reason: "approved contract update",
              actor: "owner",
              timestamp: "2026-12-25T00:00:00Z",
            },
          ],
        }),
        "test/locked.test.ts": "export const a = 2;\n",
      });
      const unlockedRes = runCli(unlocked.root, ["lint", "--type", "locked-paths", "--diff-base", unlocked.baseSha]);
      expect(unlockedRes.exitCode).toBe(0);
      expect(unlockedRes.envelope?.status).toBe("ok");
      expect(allMarkers(unlockedRes.envelope).some((m) => m.includes("approved contract update"))).toBe(true);
    }, CLI_TEST_TIMEOUT_MS);
  });

  describe("arch-boundary", () => {
    test("is a zero-overhead no-op when [architecture] is absent", () => {
      const { root } = makeRepo({
        "src/a.ts": 'import { b } from "./b.js";\nexport { b };\n',
        "src/b.ts": "export const b = 1;\n",
      });
      const res = runCli(root, ["lint", "--type", "arch-boundary"]);
      expect(res.exitCode).toBe(0);
      expect(res.envelope?.status).toBe("ok");
      expect(res.envelope?.data).toMatchObject({ checkedFiles: 0, rules: 0 });
    });

    test("flags static import, re-export, and dynamic literal import while ignoring comments and string literals", () => {
      const { root } = makeRepo({
        ".mstarc": "[architecture]\ndeny_import=src/domain/**->src/infra/**\n",
        "src/infra/db.ts": "export const db = 1;\n",
        "src/domain/ok.ts": [
          '// import { db } from "../infra/db.js";',
          '/* export { db } from "../infra/db.js"; */',
          'export const text = \'import { db } from "../infra/db.js"\';',
          "",
        ].join("\n"),
        "src/domain/bad.ts": [
          'import { db } from "../infra/db.js";',
          'export { db as reExported } from "../infra/db.js";',
          'export const load = () => import("../infra/db.js");',
          "export const v = db;",
          "",
        ].join("\n"),
      });
      const res = runCli(root, ["lint", "--type", "arch-boundary"]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("lint.arch-boundary.forbidden-import");
      const rows = (res.envelope?.details as { results: { file: string; violations: { line: number; message: string }[] }[] }).results;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.file).toBe(join(root, "src/domain/bad.ts"));
      expect(rows[0]!.violations.map((v) => v.line)).toEqual([1, 2, 3]);
      expect(rows[0]!.violations[0]!.message).toContain("src/domain/**->src/infra/**");
      expect(recoveryOf(res.envelope)).toContain("deny_import");
    });

    test("scopes checks to touched files when --diff-base is supplied", () => {
      const { root, baseSha } = makeRepo({
        ".mstarc": "[architecture]\ndeny_import=src/domain/**->src/infra/**\n",
        "src/infra/db.ts": "export const db = 1;\n",
        "src/domain/legacy.ts": 'import { db } from "../infra/db.js";\nexport { db };\n',
        "src/domain/clean.ts": "export const c = 1;\n",
      });
      commitChanges(root, { "src/domain/clean.ts": "export const c = 2;\n" });
      const res = runCli(root, ["lint", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(res.exitCode).toBe(0);
      expect(res.envelope?.status).toBe("ok");
    });

    test("refuses invalid deny_import rule with architecture.invalid-rule and recovery", () => {
      const { root } = makeRepo({
        ".mstarc": "[architecture]\ndeny_import=src/a/**\n",
      });
      const res = runCli(root, ["lint", "--type", "arch-boundary"]);
      expect(res.exitCode).toBe(1);
      expect(res.envelope?.code).toBe("architecture.invalid-rule");
      expect(recoveryOf(res.envelope)).toContain(".mstarc");
      expect(recoveryOf(res.envelope)).toContain("mstar lint --help");
    });

    test("does not fall back to cwd git checkout for explicit non-git targets and rejects dash-prefixed refs", () => {
      const { root, baseSha } = makeRepo();
      const nonGit = realpathSync(mkdtempSync(join(tmpdir(), "mstar-lint-nongit-")));
      tempRoots.push(nonGit);
      writeFiles(nonGit, {
        ".mstarc": "[architecture]\ndeny_import=src/domain/**->src/infra/**\n",
        "src/infra/db.ts": "export const db = 1;\n",
        "src/domain/bad.ts": 'import { db } from "../infra/db.js";\nexport { db };\n',
      });

      const lockedRes = runCli(root, ["lint", nonGit, "--type", "locked-paths", "--diff-base", baseSha]);
      expect(lockedRes.exitCode).toBe(2);
      expect(lockedRes.envelope?.status).toBe("usage");

      const hygieneRes = runCli(root, ["lint", nonGit, "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(hygieneRes.exitCode).toBe(2);
      expect(hygieneRes.envelope?.status).toBe("usage");

      const archRes = runCli(root, ["lint", nonGit, "--type", "arch-boundary"]);
      expect(archRes.exitCode).toBe(1);
      expect(archRes.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      const archDiffRes = runCli(root, ["lint", nonGit, "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archDiffRes.exitCode).toBe(2);
      expect(archDiffRes.envelope?.status).toBe("usage");

      const dashRefRes = runCli(root, ["lint", "--type", "test-hygiene", "--diff-base", "-n"]);
      expect(dashRefRes.exitCode).toBe(2);
      expect(dashRefRes.envelope?.status).toBe("usage");
    }, CLI_TEST_TIMEOUT_MS);

    test("supports explicit file targets for arch-boundary, test-hygiene, and locked-paths", () => {
      const { root, baseSha } = makeRepo({
        ".mstarc": "[architecture]\ndeny_import=src/domain/**->src/infra/**\n[testing]\nratchet=error\n",
        ".mstar/locked-paths.json": JSON.stringify({ paths: ["src/locked.ts"], reason: "acceptance lock" }),
        "src/infra/db.ts": "export const db = 1;\n",
        "src/domain/bad.ts": "export const bad = 0;\n",
        "src/foo.test.ts": "export const t = 1;\n",
        "src/locked.ts": "export const l = 1;\n",
      });
      commitChanges(root, {
        "src/domain/bad.ts": 'import { db } from "../infra/db.js";\nexport const bad = db;\n',
        "src/foo.test.ts": 'vi.mock("./dep");\nexport const t = 2;\n',
        "src/locked.ts": "export const l = 2;\n",
      });

      const archNoBase = runCli(root, ["lint", "src/domain/bad.ts", "--type", "arch-boundary"]);
      expect(archNoBase.exitCode).toBe(1);
      expect(archNoBase.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      const archWithBase = runCli(root, ["lint", "src/domain/bad.ts", "--type", "arch-boundary", "--diff-base", baseSha]);
      expect(archWithBase.exitCode).toBe(1);
      expect(archWithBase.envelope?.code).toBe("lint.arch-boundary.forbidden-import");

      const hygieneFile = runCli(root, ["lint", "src/foo.test.ts", "--type", "test-hygiene", "--diff-base", baseSha]);
      expect(hygieneFile.exitCode).toBe(1);
      expect(violationCodes(hygieneFile.envelope)).toEqual(["lint.test-hygiene.internal-mock"]);

      const lockedFile = runCli(root, ["lint", "src/locked.ts", "--type", "locked-paths", "--diff-base", baseSha]);
      expect(lockedFile.exitCode).toBe(1);
      expect(lockedFile.envelope?.code).toBe("lint.locked-paths.modified");
    }, CLI_TEST_TIMEOUT_MS);
  });

  describe("scripts/lint-test-hygiene.ts", () => {
    test("--help exits 0 and prints usage", () => {
      const proc = spawnSync("bun", [SCRIPT_ENTRY, "--help"], { cwd: REPO_ROOT, encoding: "utf8" });
      expect(proc.status).toBe(0);
      expect(proc.stdout).toContain("--diff-base");
    });

    test("rejects dash-prefixed --diff-base ref with exit 2", () => {
      const proc = spawnSync("bun", [SCRIPT_ENTRY, "--diff-base", "-n"], { cwd: REPO_ROOT, encoding: "utf8" });
      expect(proc.status).toBe(2);
      expect(proc.stderr).toContain("--diff-base");
    });

    test("runs all three checks against a temp repo and propagates violations", () => {
      const clean = makeRepo({ "src/a.ts": "export const a = 1;\n" });
      commitChanges(clean.root, { "src/a.ts": "export const a = 2;\n" });
      const cleanRun = spawnSync("bun", [SCRIPT_ENTRY, "--diff-base", clean.baseSha], { cwd: clean.root, encoding: "utf8" });
      expect(cleanRun.status).toBe(0);

      const dirty = makeRepo({
        ".mstarc": "[architecture]\ndeny_import=src/a/**->src/b/**\n",
        "src/b/mod.ts": "export const b = 1;\n",
      });
      commitChanges(dirty.root, { "src/a/mod.ts": 'import { b } from "../b/mod.js";\nexport { b };\n' });
      const dirtyRun = spawnSync("bun", [SCRIPT_ENTRY, "--diff-base", dirty.baseSha], { cwd: dirty.root, encoding: "utf8" });
      expect(dirtyRun.status).toBe(1);
    }, CLI_TEST_TIMEOUT_MS);

    test("exits 2 with stderr notice when no diff base can be resolved", () => {
      const single = makeRepo({ "src/a.ts": "export const a = 1;\n" });
      const res = spawnSync("bun", [SCRIPT_ENTRY], { cwd: single.root, encoding: "utf8" });
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("no resolvable diff base");
    }, CLI_TEST_TIMEOUT_MS);
  });
});

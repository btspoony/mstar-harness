/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withTempDir } from "./harness";
import { cliEnvelope, expectUsageDiagnostic, violationCodes } from "./support/cli-assertions";
import { DESIGN_LEVEL1 } from "./support/cli-content-fixtures";

// ---------------------------------------------------------------------------
// see skills/mstar-design-md/SKILL.md - mstar lint --type design-md
// ---------------------------------------------------------------------------

describe("mstar lint --type design-md — tokens / parity / completeness", () => {
  test("valid Level 1 DESIGN.md → tokens OK, completeness MVP, exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "DESIGN.md"), DESIGN_LEVEL1);
      const result = runCli(["lint", dir, "--type", "design-md"]);
      expect(result.exitCode).toBe(0);
      const envelope = cliEnvelope(result, "ok", "lint.ok");
      expect(envelope.data?.completeness).toMatchObject({ level: "MVP" });
    });
  });

  test("invalid token value → design-md.tokens.color-format, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "DESIGN.md"), DESIGN_LEVEL1.replace('"#ffffff"', '"not-a-color"'));
      const result = runCli(["lint", dir, "--type", "design-md"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("design-md.tokens.color-format");
    });
  });

  test("light/dark key mismatch → design-md.parity.missing-dark, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "DESIGN.md"), DESIGN_LEVEL1);
      // Dark theme missing gray-900 (and background-100 value differs).
      writeFileSync(
        join(dir, "DESIGN.dark.md"),
        DESIGN_LEVEL1.replace('gray-1000: "#171717"', 'gray-1000: "#000000"').replace('  gray-900: "#666666"\n', ""),
      );
      const result = runCli(["lint", dir, "--type", "design-md"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("design-md.parity.missing-dark");
    });
  });

  test("no DESIGN.md in dir → exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const result = runCli(["lint", dir, "--type", "design-md"]);
      expect(result.exitCode).toBe(1);
      expect(cliEnvelope(result, "refused").message).toContain("design file not found");
    });
  });

  test("without a target, lints the repo-root DESIGN.md", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      writeFileSync(join(dir, "DESIGN.md"), DESIGN_LEVEL1);
      const result = runCli(["lint", "--type", "design-md"], { cwd: dir });
      expect(result.exitCode).toBe(0);
      const envelope = cliEnvelope(result, "ok", "lint.ok");
      expect(envelope.data?.completeness).toMatchObject({ level: "MVP" });
    });
  });

  test("without a target and no repo-root DESIGN.md → lint.corpus.absent with recovery, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      const result = runCli(["lint", "--type", "design-md"], { cwd: dir });
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "lint.corpus.absent");
      expect(envelope.details?.recovery).toEqual(expect.any(String));
      expect(String(envelope.details?.recovery ?? "")).toContain("DESIGN.md");
    });
  });
});

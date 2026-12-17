/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withTempDir } from "./harness";
import { cliEnvelope, violationCodes } from "./support/cli-assertions";
import { KNOWLEDGE_GOOD } from "./support/cli-content-fixtures";

// see docs/specs/architecture/document-corpus.md
// ---------------------------------------------------------------------------
// mstar lint --type compound
// ---------------------------------------------------------------------------

describe("mstar lint --type compound — knowledge-doc schema", () => {
  test("valid knowledge doc → schema OK, exit 0", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, KNOWLEDGE_GOOD);
      const result = runCli(["lint", doc, "--type", "compound"]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "lint.ok").data?.results).toEqual([
        expect.objectContaining({ file: doc, violations: [], markers: [] }),
      ]);
    });
  });

  test("doc missing required field → compound.schema.missing-field, exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const doc = join(dir, "doc.md");
      writeFileSync(doc, "---\ndate: 2026-08-08\n---\n");
      const result = runCli(["lint", doc, "--type", "compound"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("compound.schema.missing-field");
    });
  });

  test("missing <doc-path> arg → usage, exit 2", () => {
    const result = runCli(["lint", "--type", "compound"]);
    expect(result.exitCode).toBe(2);
    expect(cliEnvelope(result, "usage").message).toContain("compound");
  });

  test("nonexistent doc → exit 1", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const result = runCli(["lint", join(dir, "nope.md"), "--type", "compound"]);
      expect(result.exitCode).toBe(1);
      expect(cliEnvelope(result, "refused").message).toContain("not found");
    });
  });
});

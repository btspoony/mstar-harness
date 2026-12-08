/**
 * Compass frontmatter parser parity — engine-parity guard for the shared
 * parser (upstream 2.0.3 moved the parser into the engine as
 * `iteration.parseCompassFrontmatter`; the CLI re-imports from there and the
 * dsh plugin mirrors that import — no local copy anywhere).
 *
 * Both sides assert the SAME shared fixtures + golden vectors (lives in
 * `packages/dsh/tests/fixtures/compass/` — referenced by relative path, so a
 * contract change updates one fixture set and both suites re-verify). A
 * drift on either side fails that side's package suite.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCompassFrontmatter } from "@mstar-harness/engine/workflow";

/** Shared compass fixtures/golden asserted by BOTH the CLI and dsh suites. */
const FIXTURES = resolve(import.meta.dir, "../../dsh/tests/fixtures/compass");

function goldenFor(fixture: string): Record<string, unknown> {
  const golden = JSON.parse(readFileSync(join(FIXTURES, "golden.json"), "utf8")) as Record<string, Record<string, unknown>>;
  return golden[fixture]!;
}

describe("parseCompassFrontmatter — shared golden vectors (parity with packages/dsh)", () => {
  for (const fixture of ["delivery-compass.md", "flow-plans.md", "empty-plans.md"]) {
    test(`${fixture} → the shared golden doc`, () => {
      expect(parseCompassFrontmatter(join(FIXTURES, fixture))).toEqual(goldenFor(fixture));
    });
  }
});

describe("parseCompassFrontmatter — structural errors carry the file path", () => {
  test("a dangling list item refuses with the document path, line and reason", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-compass-"));
    const file = join(dir, "broken.md");
    writeFileSync(file, "---\niteration_id: v1\n- dangling\n---\n");
    try {
      // Document-relative diagnostic: `---` is line 1, so `- dangling` is
      // line 3, and the shared reader names the structural reason.
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      expect(() => parseCompassFrontmatter(file)).toThrow(
        /broken\.md:3: list item outside a list key: "- dangling"/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("unterminated fence → throws with the file path", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-compass-"));
    const file = join(dir, "broken.md");
    writeFileSync(file, "---\niteration_id: v1\n");
    try {
      expect(() => parseCompassFrontmatter(file)).toThrow(/unterminated YAML frontmatter in .*broken\.md/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

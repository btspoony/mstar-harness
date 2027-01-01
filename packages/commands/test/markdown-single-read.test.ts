import { describe, expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { lintFilesWithCode, runLintInRepo, withRepo } from "./validation-lint.test-support.js";

describe("markdown --wrap single read with forward links", () => {
  test("opens a selected source once when it was first parsed as a forward heading target", async () => {
    await withRepo({
      "docs/a.md": "# A\n\n[b heading](b.md#b)\n",
      "docs/b.md": "# B\n\nA paragraph that runs\nacross two physical lines.\n",
    }, async (dir) => {
      const sourcePath = join(dir, "docs", "b.md");
      const spy = spyOn(nodeFs, "readFileSync");
      try {
        const result = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
        expect(result.status).toBe("refused");
        expect(lintFilesWithCode(result, "lint.markdown.paragraph-wrapped")).toEqual([sourcePath]);
        const opens = spy.mock.calls.filter(([target]) => typeof target === "string" && target.endsWith(join("docs", "b.md")));
        expect(opens.length).toBe(1);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

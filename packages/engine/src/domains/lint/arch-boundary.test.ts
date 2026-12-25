/**
 * see packages/engine/src/domains/lint/arch-boundary.ts — unit tests for path
 * normalization, glob matching, import extraction, and deny_import boundary checks.
 */
import { describe, expect, test } from "bun:test";
import {
  checkArchBoundaries,
  extractImports,
  matchRepoGlob,
  normalizeRepoPath,
  resolveImportTarget,
} from "./arch-boundary.js";

describe("normalizeRepoPath", () => {
  test("converts separators and collapses redundant segments", () => {
    expect(normalizeRepoPath(".\\packages\\engine\\src\\a.ts")).toBe("packages/engine/src/a.ts");
    expect(normalizeRepoPath("./packages//engine/./sub/../src/a.ts")).toBe("packages/engine/src/a.ts");
    expect(normalizeRepoPath("packages/cli/")).toBe("packages/cli");
    expect(normalizeRepoPath("./")).toBe("");
  });
});

describe("matchRepoGlob", () => {
  test("supports **/, /**, **, *, ?, and regex metacharacters", () => {
    expect(matchRepoGlob("packages/cli/src/index.ts", "packages/cli/**")).toBe(true);
    expect(matchRepoGlob("packages/client/src/index.ts", "packages/cli/**")).toBe(false);
    expect(matchRepoGlob("a.test.ts", "**/*.test.ts")).toBe(true);
    expect(matchRepoGlob("packages/engine/src/a.test.ts", "**/*.test.ts")).toBe(true);
    expect(matchRepoGlob("packages/engine/src/a.ts", "packages/**/src/?.ts")).toBe(true);
    expect(matchRepoGlob("packages/engine/src/ab.ts", "packages/**/src/?.ts")).toBe(false);
    expect(matchRepoGlob("src/a.ts", "src/*.ts")).toBe(true);
    expect(matchRepoGlob("src/sub/a.ts", "src/*.ts")).toBe(false);
    expect(matchRepoGlob("src/file(1)+v2.ts", "src/file(1)+v2.ts")).toBe(true);
    expect(matchRepoGlob("src/file1+v2.ts", "src/file(1)+v2.ts")).toBe(false);
    expect(matchRepoGlob("a/b/c.ts", "a**c.ts")).toBe(true);
    expect(matchRepoGlob("packages/cli", "packages/cli/**")).toBe(false);
    expect(matchRepoGlob("packages/src/a.ts", "packages/**/src/?.ts")).toBe(true);
  });

  test("handles adversarial repeated globstars in linear time without backtracking", () => {
    const deep = `${"a/".repeat(60)}file.ts`;
    const started = performance.now();
    expect(matchRepoGlob(deep, "**/**/**/**/**/z")).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("extractImports", () => {
  test("extracts static, multiline, type, side-effect, re-export, and dynamic imports", () => {
    const src = [
      'import foo from "./foo.js";',
      "import {",
      "  alpha,",
      "  beta,",
      '} from "./multi.js";',
      'import type { Widget } from "./widget.js";',
      'import "./polyfill.js";',
      'export { helper } from "./helper.js";',
      'export * from "./star.js";',
      'export type * from "./types.js";',
      'const mod = await import("./dyn.js");',
      "const mod2 = await import('./dyn2.js');",
    ].join("\n");

    expect(extractImports(src)).toEqual([
      { specifier: "./foo.js", line: 1, kind: "static-import" },
      { specifier: "./multi.js", line: 5, kind: "static-import" },
      { specifier: "./widget.js", line: 6, kind: "static-import" },
      { specifier: "./polyfill.js", line: 7, kind: "side-effect-import" },
      { specifier: "./helper.js", line: 8, kind: "re-export" },
      { specifier: "./star.js", line: 9, kind: "re-export" },
      { specifier: "./types.js", line: 10, kind: "re-export" },
      { specifier: "./dyn.js", line: 11, kind: "dynamic-import" },
      { specifier: "./dyn2.js", line: 12, kind: "dynamic-import" },
    ]);
  });

  test("ignores comments, string literals, template text, and member calls", () => {
    const src = [
      '// import x from "./comment-line.js";',
      '/* export * from "./comment-block.js"; */',
      'const s1 = \'import a from "./sq.js"\';',
      'const s2 = "import(\\"./dq.js\\")";',
      'const s3 = `export { b } from "./tpl.js"`;',
      'const s4 = loader.import("./member.js");',
      'import real from "./real.js";',
    ].join("\n");

    expect(extractImports(src)).toEqual([{ specifier: "./real.js", line: 7, kind: "static-import" }]);
  });

  test("handles multiline import containing a comment with a brace", () => {
    const src = ["import {", "  one, // note }", "  two,", '} from "./two.js";'].join("\n");
    expect(extractImports(src)).toEqual([{ specifier: "./two.js", line: 4, kind: "static-import" }]);
  });

  test("does not let string literals containing import or export braces swallow following statements", () => {
    const importSrc = [
      'const example = "import {";',
      'import { db } from "../infra/db.js";',
      "",
    ].join("\n");
    expect(extractImports(importSrc)).toEqual([
      { specifier: "../infra/db.js", line: 2, kind: "static-import" },
    ]);

    const exportSrc = [
      'const example = "export {";',
      'export { db } from "../infra/db.js";',
      "",
    ].join("\n");
    expect(extractImports(exportSrc)).toEqual([
      { specifier: "../infra/db.js", line: 2, kind: "re-export" },
    ]);
  });

  test("extracts compact forms, quote-matched specifiers, and dynamic imports with nested calls", () => {
    const src = [
      'import{a}from"./a.js";',
      'import type{T}from"./t.js";',
      'export{b}from"./b.js";',
      'export*from"./s.js";',
      'const q = import("./a\'b.js");',
      'const d = import("./x.js", getOpts());',
      'const m = myimport("./ignored.js");',
      'importtype{X}from"./ignored2.js";',
      'import afrom"./ignored3.js";',
    ].join("\n");
    expect(extractImports(src)).toEqual([
      { specifier: "./a.js", line: 1, kind: "static-import" },
      { specifier: "./t.js", line: 2, kind: "static-import" },
      { specifier: "./b.js", line: 3, kind: "re-export" },
      { specifier: "./s.js", line: 4, kind: "re-export" },
      { specifier: "./a'b.js", line: 5, kind: "dynamic-import" },
      { specifier: "./x.js", line: 6, kind: "dynamic-import" },
    ]);
  });
});

describe("resolveImportTarget", () => {
  test("resolves relative specifiers and preserves bare specifiers", () => {
    expect(resolveImportTarget("packages/engine/src/kernel/a.ts", "../../../cli/src/main.js")).toBe(
      "packages/cli/src/main.js",
    );
    expect(resolveImportTarget("packages/engine/src/kernel/a.ts", "./b.js")).toBe(
      "packages/engine/src/kernel/b.js",
    );
    expect(resolveImportTarget("packages/engine/src/kernel/a.ts", "zod")).toBe("zod");
  });
});

describe("checkArchBoundaries", () => {
  test("returns a zero-overhead pass when rules are empty", () => {
    const result = checkArchBoundaries(
      [{ path: "packages/engine/src/kernel/a.ts", text: 'import x from "zod";' }],
      [],
    );
    expect(result).toEqual({ ok: true, checkedFiles: 0, violations: [] });
  });

  test("flags relative imports matching .ts rules via .js extension and reports file:line and rule", () => {
    const rule = {
      from: "packages/engine/src/kernel/**",
      to: "packages/engine/src/domains/**/*.ts",
      raw: "packages/engine/src/kernel/**->packages/engine/src/domains/**/*.ts",
    };
    const result = checkArchBoundaries(
      [
        {
          path: "./packages/engine/src/kernel/a.ts",
          text: ['import { ok } from "./b.js";', 'import { bad } from "../domains/lint/lint.js";'].join("\n"),
        },
        {
          path: "packages/engine/src/domains/lint/other.ts",
          text: 'import { anything } from "./lint.js";',
        },
      ],
      [rule],
    );

    expect(result.ok).toBe(false);
    expect(result.checkedFiles).toBe(1);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      ok: false,
      severity: "high",
      code: "lint.arch-boundary.forbidden-import",
      file: "packages/engine/src/kernel/a.ts",
      line: 2,
      rule: rule.raw,
      specifier: "../domains/lint/lint.js",
      resolvedTarget: "packages/engine/src/domains/lint/lint.js",
    });
    expect(result.violations[0].message).toContain("packages/engine/src/kernel/a.ts:2");
    expect(result.violations[0].message).toContain(rule.raw);
    expect(result.violations[0].fix).toContain("deny_import");
  });

  test("flags forbidden bare specifiers", () => {
    const rule = {
      from: "packages/engine/src/kernel/**",
      to: "zod",
      raw: "packages/engine/src/kernel/**->zod",
    };
    const result = checkArchBoundaries(
      [{ path: "packages/engine/src/kernel/a.ts", text: 'import { z } from "zod";' }],
      [rule],
    );
    expect(result.ok).toBe(false);
    expect(result.violations[0]?.resolvedTarget).toBe("zod");
    expect(result.violations[0]?.line).toBe(1);
  });
});

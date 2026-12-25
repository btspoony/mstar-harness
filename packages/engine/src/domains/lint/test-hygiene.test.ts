/**
 * see packages/engine/src/domains/lint/test-hygiene.ts — unit tests for
 * diff-scoped internal-mock, test-only-export, and src-mirror test ratchets.
 */
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MAX_TEST_FILE_LINES,
  DEFAULT_MAX_TEST_TO_PROD_RATIO,
  MIN_ACCRETION_NET_TEST_LINES,
  analyzeTestHygiene,
  isContractOrE2ETestPath,
  isSrcMirrorTestPath,
  isTestFilePath,
  isTestSourcePath,
} from "./test-hygiene.js";

describe("path classifiers", () => {
  test("classifies test, src-mirror, and contract/e2e paths", () => {
    expect(isTestFilePath("packages/a/src/foo.test.ts")).toBe(true);
    expect(isTestFilePath("packages/a/__tests__/foo.js")).toBe(true);
    expect(isTestFilePath("packages/a/src/foo.ts")).toBe(false);

    expect(isSrcMirrorTestPath("packages/a/src/foo.test.ts")).toBe(true);
    expect(isSrcMirrorTestPath("packages/a/test/foo.test.ts")).toBe(false);

    expect(isContractOrE2ETestPath("packages/a/test/foo.test.ts")).toBe(true);
    expect(isContractOrE2ETestPath("packages/a/e2e/login.spec.ts")).toBe(true);
    expect(isContractOrE2ETestPath("packages/a/src/foo.contract.test.ts")).toBe(true);
    expect(isContractOrE2ETestPath("packages/a/test/README.md")).toBe(false);
    expect(isContractOrE2ETestPath("test/__tests__/README.md")).toBe(false);
    expect(isContractOrE2ETestPath("packages/a/test/fixtures/data.json")).toBe(false);
    expect(isContractOrE2ETestPath("packages/a/src/foo.test.ts")).toBe(false);

    expect(isTestSourcePath("packages/cli/test/harness.ts")).toBe(true);
    expect(isTestSourcePath("packages/engine/test/support/fixtures.ts")).toBe(true);
    expect(isTestSourcePath("packages/commands/test/navigation-family.test-support.ts")).toBe(true);
    expect(isTestSourcePath("tests/helper.ts")).toBe(true);
    expect(isTestSourcePath("e2e/setup.ts")).toBe(true);
    expect(isTestSourcePath("integration/db.ts")).toBe(true);
    expect(isTestSourcePath("packages/cli/src/harness.ts")).toBe(false);
    expect(isTestSourcePath("packages/commands/src/families/validation.ts")).toBe(false);
    expect(isTestSourcePath("packages/engine/src/testing-utils.ts")).toBe(false);
  });
});

describe("analyzeTestHygiene", () => {
  test("ratchet off returns empty pass without inspecting findings", () => {
    const result = analyzeTestHygiene({
      ratchet: "off",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/foo.test.ts"],
      files: [
        {
          path: "packages/a/src/foo.test.ts",
          text: 'vi.mock("./dep.js");',
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(result).toEqual({ ok: true, ratchet: "off", findings: [], violations: [], markers: [] });
  });

  test("flags touched internal relative mocks and ignores external, commented, and untouched lines", () => {
    const text = [
      'vi.mock("./untouched.js");',
      'vi.mock("node:fs");',
      'mock.module("ioredis");',
      '// jest.mock("./commented.js");',
      'const sample = \'vi.mock("./literal.js")\';',
      'vi.mock("./service.js");',
      'mock.module("../repo.js");',
    ].join("\n");

    const result = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["packages/a/src/**"],
      allDiffPaths: ["packages/a/src/foo.test.ts"],
      files: [{ path: "packages/a/src/foo.test.ts", text, added: false, touchedRanges: [[2, 7]] }],
    });

    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "internal-mock", line: 6 },
      { kind: "internal-mock", line: 7 },
    ]);
    expect(result.violations).toHaveLength(2);
    expect(result.violations[0]?.code).toBe("lint.test-hygiene.internal-mock");
    expect(result.markers).toHaveLength(2);
  });

  test("flags touched test-only exports and ignores normal exports, strings, and untouched lines", () => {
    const text = [
      "export function __testOnlyUntouched() {}",
      "export function normalHelper() {}",
      "export function __testOnlyReset() {}",
      "export const fooForTesting = 1;",
      "export { internal } /* for testing */",
      'export { other }; const note = "for testing";',
    ].join("\n");

    const result = analyzeTestHygiene({
      ratchet: "warn",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [{ path: "packages/a/src/service.ts", text, added: false, touchedRanges: [[2, 6]] }],
    });

    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "test-only-export", line: 3 },
      { kind: "test-only-export", line: 4 },
      { kind: "test-only-export", line: 5 },
    ]);
    expect(result.markers).toHaveLength(3);
    expect(result.markers[0]).toContain("[test-only-export]");
  });

  test("flags added non-invariant src mirror unless paired with contract/e2e test, invariant glob, or modified", () => {
    const baseFile = {
      path: "packages/a/src/handler.test.ts",
      text: "export const ok = true;",
      added: true,
      touchedRanges: [[1, 1]] as const,
    };

    const flagged = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/handler.ts", "packages/a/src/handler.test.ts"],
      files: [baseFile],
    });
    expect(flagged.ok).toBe(false);
    expect(flagged.findings).toHaveLength(1);
    expect(flagged.findings[0]?.code).toBe("lint.test-hygiene.non-invariant-mirror");
    expect(flagged.findings[0]?.fix).toContain("invariant_paths");

    const paired = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/handler.test.ts", "packages/a/test/handler.test.ts"],
      files: [baseFile],
    });
    expect(paired.ok).toBe(true);
    expect(paired.findings).toEqual([]);

    const invariant = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["packages/a/src/*.test.ts"],
      allDiffPaths: ["packages/a/src/handler.test.ts"],
      files: [baseFile],
    });
    expect(invariant.ok).toBe(true);
    expect(invariant.findings).toEqual([]);

    const nonTestInTestDir = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/handler.test.ts", "packages/a/test/README.md", "test/__tests__/README.md", "packages/a/test/fixtures/data.json"],
      files: [baseFile],
    });
    expect(nonTestInTestDir.ok).toBe(false);
    expect(nonTestInTestDir.findings[0]?.code).toBe("lint.test-hygiene.non-invariant-mirror");

    const modified = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/handler.test.ts"],
      files: [{ ...baseFile, added: false }],
    });
    expect(modified.ok).toBe(true);
    expect(modified.findings).toEqual([]);
  });

  test("flags multiline internal mock calls when any line in the call is touched", () => {
    const text = [
      "vi.mock(",
      '  "./dep.js",',
      "  () => ({ ok: true })",
      ");",
    ].join("\n");

    const touchedSpec = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["packages/a/src/**"],
      allDiffPaths: ["packages/a/src/foo.test.ts"],
      files: [{ path: "packages/a/src/foo.test.ts", text, added: false, touchedRanges: [[2, 2]] }],
    });
    expect(touchedSpec.ok).toBe(false);
    expect(touchedSpec.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "internal-mock", line: 1 },
    ]);

    const untouched = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["packages/a/src/**"],
      allDiffPaths: ["packages/a/src/foo.test.ts"],
      files: [{ path: "packages/a/src/foo.test.ts", text, added: false, touchedRanges: [[3, 4]] }],
    });
    expect(untouched.ok).toBe(true);
    expect(untouched.findings).toEqual([]);
  });

  test("flags named re-exports of test-only identifiers even without a testing comment", () => {
    const text = [
      "export { a, __testOnlyReset as reset };",
      "export { b as __testOnlyAlias };",
      "export { normal, other };",
    ].join("\n");

    const result = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [{ path: "packages/a/src/service.ts", text, added: false, touchedRanges: [[1, 3]] }],
    });
    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "test-only-export", line: 1 },
      { kind: "test-only-export", line: 2 },
    ]);
  });

  test("flags multiline export function and multi-declarator export const test-only bindings", () => {
    const multiline = ["export function", "__testOnlyReset() {}", ""].join("\n");
    const touchLine2 = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [{ path: "packages/a/src/service.ts", text: multiline, added: false, touchedRanges: [[2, 2]] }],
    });
    expect(touchLine2.ok).toBe(false);
    expect(touchLine2.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "test-only-export", line: 2 },
    ]);

    const touchLine1 = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [{ path: "packages/a/src/service.ts", text: multiline, added: false, touchedRanges: [[1, 1]] }],
    });
    expect(touchLine1.ok).toBe(false);
    expect(touchLine1.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "test-only-export", line: 2 },
    ]);

    const multiFlagged = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const normal = 1, __testOnlyReset = () => {};\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(multiFlagged.ok).toBe(false);
    expect(multiFlagged.findings.map((f) => ({ kind: f.kind, line: f.line }))).toEqual([
      { kind: "test-only-export", line: 1 },
    ]);

    const multiClean = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const normal = helper(1, 2), ok = 3;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(multiClean.ok).toBe(true);
    expect(multiClean.findings).toEqual([]);

    const leadingOperator = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const x = foo\n  + bar,\n  __testOnlyReset = 1;\n",
          added: false,
          touchedRanges: [[3, 3]],
        },
      ],
    });
    expect(leadingOperator.ok).toBe(false);
    expect(leadingOperator.findings).toHaveLength(1);
    expect(leadingOperator.findings[0]).toMatchObject({ kind: "test-only-export", line: 3 });
    expect(leadingOperator.findings[0]?.message).toContain("__testOnlyReset");

    const unspacedComparison = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const x = a<b, __testOnlyReset = 1;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(unspacedComparison.ok).toBe(false);
    expect(unspacedComparison.findings).toHaveLength(1);
    expect(unspacedComparison.findings[0]).toMatchObject({ kind: "test-only-export", line: 1 });
    expect(unspacedComparison.findings[0]?.message).toContain("__testOnlyReset");

    const genericTypeAnnotation = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const m: Map<string, number> = new Map(), __testOnlyReset = 1;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(genericTypeAnnotation.ok).toBe(false);
    expect(genericTypeAnnotation.findings).toHaveLength(1);
    expect(genericTypeAnnotation.findings[0]).toMatchObject({ kind: "test-only-export", line: 1 });
    expect(genericTypeAnnotation.findings[0]?.message).toContain("__testOnlyReset");
    expect(genericTypeAnnotation.findings[0]?.message).not.toContain("number");

    const genericCallClean = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const x = fn<string, number>(1), ok = 2;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(genericCallClean.ok).toBe(true);
    expect(genericCallClean.findings).toEqual([]);

    const genericObjectLiteral = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const map: Record<string, { id: string; name: string }> = build(), __testOnlyReset = 1;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(genericObjectLiteral.ok).toBe(false);
    expect(genericObjectLiteral.findings).toHaveLength(1);
    expect(genericObjectLiteral.findings[0]).toMatchObject({ kind: "test-only-export", line: 1 });
    expect(genericObjectLiteral.findings[0]?.message).toContain("__testOnlyReset");

    const multilineGeneric = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const map: Record<\n  string,\n  { id: string; name: string }\n> = build(), __testOnlyReset = 1;\n",
          added: false,
          touchedRanges: [[4, 4]],
        },
      ],
    });
    expect(multilineGeneric.ok).toBe(false);
    expect(multilineGeneric.findings).toHaveLength(1);
    expect(multilineGeneric.findings[0]).toMatchObject({ kind: "test-only-export", line: 4 });
    expect(multilineGeneric.findings[0]?.message).toContain("__testOnlyReset");

    const destructuredObject = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { a, __testOnlyReset, b: { c: __testOnlyDeep = fn(1, 2) } } = obj;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(destructuredObject.ok).toBe(false);
    expect(destructuredObject.findings.map((f) => f.message)).toEqual([
      expect.stringContaining("__testOnlyReset"),
      expect.stringContaining("__testOnlyDeep"),
    ]);

    const destructuredArray = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const [first, __testOnlyReset] = arr;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(destructuredArray.ok).toBe(false);
    expect(destructuredArray.findings).toHaveLength(1);
    expect(destructuredArray.findings[0]?.message).toContain("__testOnlyReset");

    const destructuredAliasClean = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { __testOnlyInternal: publicApi } = obj;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(destructuredAliasClean.ok).toBe(true);
    expect(destructuredAliasClean.findings).toEqual([]);

    const multilineComparison = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const x = a<b\n  , __testOnlyReset = c > d;\n",
          added: false,
          touchedRanges: [[2, 2]],
        },
      ],
    });
    expect(multilineComparison.ok).toBe(false);
    expect(multilineComparison.findings).toHaveLength(1);
    expect(multilineComparison.findings[0]).toMatchObject({ kind: "test-only-export", line: 2 });
    expect(multilineComparison.findings[0]?.message).toContain("__testOnlyReset");

    const privateAfterStringExport = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: 'export const publicApi = "ok"\nconst normal = 1, helperForTesting = 2;\n',
          added: false,
          touchedRanges: [[2, 2]],
        },
      ],
    });
    expect(privateAfterStringExport.ok).toBe(true);
    expect(privateAfterStringExport.findings).toEqual([]);

    const computedKeyClean = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { [helperForTesting]: value, [testOnlyKey]: other } = obj;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(computedKeyClean.ok).toBe(true);
    expect(computedKeyClean.findings).toEqual([]);

    const computedKeyFlaggedValue = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { [normalKey]: __testOnlyValue } = obj;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(computedKeyFlaggedValue.ok).toBe(false);
    expect(computedKeyFlaggedValue.findings).toHaveLength(1);
    expect(computedKeyFlaggedValue.findings[0]?.message).toContain("__testOnlyValue");

    const templateDefault = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { a = `${host}/x`, __testOnlyReset, __testOnlyKey: publicApi } = cfg;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(templateDefault.ok).toBe(false);
    expect(templateDefault.findings).toHaveLength(1);
    expect(templateDefault.findings[0]?.message).toContain("__testOnlyReset");
    expect(templateDefault.findings[0]?.message).not.toContain("__testOnlyKey");

    const genericDefault = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { a = new Map<string, __testOnlyOut>(), ok } = cfg;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(genericDefault.ok).toBe(true);
    expect(genericDefault.findings).toEqual([]);

    const nestedArrayAfterColon = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/src/service.ts"],
      files: [
        {
          path: "packages/a/src/service.ts",
          text: "export const { props: [__testOnlyReset], [helperForTesting]: ok, other: [{ nested: __testOnlyDeep }] } = cfg;\n",
          added: false,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(nestedArrayAfterColon.ok).toBe(false);
    expect(nestedArrayAfterColon.findings.map((f) => f.message)).toEqual([
      expect.stringContaining("__testOnlyReset"),
      expect.stringContaining("__testOnlyDeep"),
    ]);
  });

  test("exports default thresholds for bloated-file-growth and accretion-ratio", () => {
    expect(DEFAULT_MAX_TEST_FILE_LINES).toBe(1500);
    expect(DEFAULT_MAX_TEST_TO_PROD_RATIO).toBe(1.5);
    expect(MIN_ACCRETION_NET_TEST_LINES).toBe(80);
  });

  test("ratchet off master switch disables all new checks even when per-check modes are error", () => {
    const oversized = "export const a = 1;\n".repeat(1600);
    const result = analyzeTestHygiene({
      ratchet: "off",
      twinFileMode: "error",
      bloatedFileGrowthMode: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/a/test/foo.test.ts"],
      allDiffPaths: ["packages/a/test/foo-extra.test.ts"],
      diffTotals: { testAdded: 200, testDeleted: 0, prodAdded: 10 },
      files: [
        {
          path: "packages/a/test/foo-extra.test.ts",
          text: oversized,
          added: true,
          touchedRanges: [[1, 1600]],
          addedLines: 1600,
          deletedLines: 0,
        },
      ],
    });
    expect(result).toEqual({ ok: true, ratchet: "off", findings: [], violations: [], markers: [] });
  });

  test("twin-file flags same-dir twins, cross-layer src/test twins, and same-diff twins, while skipping index, deleted move sources, and other packages", () => {
    const sameDir = analyzeTestHygiene({
      ratchet: "warn",
      invariantPaths: [],
      existingTestPaths: ["packages/a/test/foo.test.ts"],
      allDiffPaths: ["packages/a/test/foo-extra.test.ts"],
      files: [
        {
          path: "packages/a/test/foo-extra.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(sameDir.ok).toBe(true);
    expect(sameDir.findings).toHaveLength(1);
    expect(sameDir.findings[0]).toMatchObject({
      kind: "twin-file",
      code: "lint.test-hygiene.twin-file",
      file: "packages/a/test/foo-extra.test.ts",
      line: 1,
      enforcement: "warn",
    });
    expect(sameDir.markers).toHaveLength(1);
    expect(sameDir.violations).toEqual([]);

    const crossLayer = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["packages/a/src/**"],
      existingTestPaths: ["packages/a/src/router.test.ts"],
      allDiffPaths: ["packages/a/test/router.test.ts"],
      files: [
        {
          path: "packages/a/test/router.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(crossLayer.ok).toBe(false);
    expect(crossLayer.findings[0]).toMatchObject({
      kind: "twin-file",
      code: "lint.test-hygiene.twin-file",
      enforcement: "error",
    });
    expect(crossLayer.findings[0]?.message).toContain("packages/a/src/router.test.ts");

    const rootCrossLayer = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: ["src/**"],
      existingTestPaths: ["src/parser.test.ts"],
      allDiffPaths: ["test/parser-v2.test.ts"],
      files: [
        {
          path: "test/parser-v2.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(rootCrossLayer.ok).toBe(false);
    expect(rootCrossLayer.findings[0]).toMatchObject({ kind: "twin-file", enforcement: "error" });

    const indexExcluded = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/a/src/index.test.ts"],
      allDiffPaths: ["packages/a/test/index.test.ts"],
      files: [
        {
          path: "packages/a/test/index.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(indexExcluded.ok).toBe(true);
    expect(indexExcluded.findings).toEqual([]);

    const gitMove = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/a/src/widget.test.ts"],
      deletedPaths: ["packages/a/src/widget.test.ts"],
      allDiffPaths: ["packages/a/src/widget.test.ts", "packages/a/test/widget.test.ts"],
      files: [
        {
          path: "packages/a/test/widget.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(gitMove.ok).toBe(true);
    expect(gitMove.findings).toEqual([]);

    const twoAddedTwins = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/auth.test.ts", "packages/a/test/auth-commands.test.ts"],
      files: [
        {
          path: "packages/a/test/auth.test.ts",
          text: "export const a = 1;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
        {
          path: "packages/a/test/auth-commands.test.ts",
          text: "export const b = 2;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(twoAddedTwins.ok).toBe(false);
    expect(twoAddedTwins.findings).toHaveLength(2);
    expect(twoAddedTwins.findings[0]?.message).toContain("packages/a/test/auth-commands.test.ts");
    expect(twoAddedTwins.findings[1]?.message).toContain("packages/a/test/auth.test.ts");

    const otherPackage = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/b/test/widget.test.ts"],
      allDiffPaths: ["packages/a/test/widget.test.ts"],
      files: [
        {
          path: "packages/a/test/widget.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(otherPackage.ok).toBe(true);
    expect(otherPackage.findings).toEqual([]);

    const multiSuffix = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/a/test/widget.test.ts"],
      allDiffPaths: ["packages/a/test/widget-extra-v2.test.ts"],
      files: [
        {
          path: "packages/a/test/widget-extra-v2.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(multiSuffix.ok).toBe(true);
    expect(multiSuffix.findings).toEqual([]);
  });

  test("twin-file strips plain source extensions inside __tests__ without flagging distinct siblings", () => {
    const plainTwin = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/pkg/__tests__/foo.ts"],
      allDiffPaths: ["packages/pkg/__tests__/foo-extra.ts"],
      files: [
        {
          path: "packages/pkg/__tests__/foo-extra.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(plainTwin.ok).toBe(false);
    expect(plainTwin.findings).toHaveLength(1);
    expect(plainTwin.findings[0]).toMatchObject({
      kind: "twin-file",
      code: "lint.test-hygiene.twin-file",
      file: "packages/pkg/__tests__/foo-extra.ts",
      line: 1,
      enforcement: "error",
    });
    expect(plainTwin.findings[0]?.message).toContain("packages/pkg/__tests__/foo.ts");

    const mixedExtTwin = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/pkg/__tests__/foo.ts"],
      allDiffPaths: ["packages/pkg/__tests__/foo-extra.test.ts"],
      files: [
        {
          path: "packages/pkg/__tests__/foo-extra.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(mixedExtTwin.ok).toBe(false);
    expect(mixedExtTwin.findings).toHaveLength(1);
    expect(mixedExtTwin.findings[0]).toMatchObject({
      kind: "twin-file",
      code: "lint.test-hygiene.twin-file",
      file: "packages/pkg/__tests__/foo-extra.test.ts",
      line: 1,
      enforcement: "error",
    });
    expect(mixedExtTwin.findings[0]?.message).toContain("packages/pkg/__tests__/foo.ts");

    const distinctSibling = analyzeTestHygiene({
      ratchet: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/pkg/__tests__/foo.ts"],
      allDiffPaths: ["packages/pkg/__tests__/bar.ts"],
      files: [
        {
          path: "packages/pkg/__tests__/bar.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(distinctSibling.ok).toBe(true);
    expect(distinctSibling.findings).toEqual([]);
  });

  test("bloated-file-growth flags oversized added or growing test files and ignores exact-limit, shrinking, or net-zero", () => {
    const exact1500 = "x\n".repeat(1500);
    const over1501 = "x\n".repeat(1501);

    const exact = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: exact1500,
          added: false,
          touchedRanges: [[1, 1]],
          addedLines: 10,
          deletedLines: 0,
        },
      ],
    });
    expect(exact.ok).toBe(true);
    expect(exact.findings).toEqual([]);

    const growing = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: over1501,
          added: false,
          touchedRanges: [[1, 1]],
          addedLines: 5,
          deletedLines: 2,
        },
      ],
    });
    expect(growing.ok).toBe(false);
    expect(growing.findings).toHaveLength(1);
    expect(growing.findings[0]).toMatchObject({
      kind: "bloated-file-growth",
      code: "lint.test-hygiene.bloated-file-growth",
      file: "packages/a/test/big.test.ts",
      line: 1,
      enforcement: "error",
    });

    const shrinking = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: over1501,
          added: false,
          touchedRanges: [[1, 1]],
          addedLines: 2,
          deletedLines: 10,
        },
      ],
    });
    expect(shrinking.ok).toBe(true);
    expect(shrinking.findings).toEqual([]);

    const netZero = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: over1501,
          added: false,
          touchedRanges: [[1, 1]],
          addedLines: 5,
          deletedLines: 5,
        },
      ],
    });
    expect(netZero.ok).toBe(true);
    expect(netZero.findings).toEqual([]);

    const addedOver = analyzeTestHygiene({
      ratchet: "warn",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: over1501,
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(addedOver.ok).toBe(true);
    expect(addedOver.findings).toHaveLength(1);
    expect(addedOver.findings[0]?.enforcement).toBe("warn");
    expect(addedOver.markers).toHaveLength(1);
    expect(addedOver.violations).toEqual([]);

    const trailingNoNewline = "x\n".repeat(1499) + "x";
    const noExtraLine = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      invariantPaths: [],
      allDiffPaths: ["packages/a/test/big.test.ts"],
      files: [
        {
          path: "packages/a/test/big.test.ts",
          text: trailingNoNewline,
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(noExtraLine.ok).toBe(true);
    expect(noExtraLine.findings).toEqual([]);

    const growingHelper = analyzeTestHygiene({
      ratchet: "warn",
      bloatedFileGrowthMode: "error",
      twinFileMode: "error",
      invariantPaths: [],
      existingTestPaths: ["packages/cli/test/harness.ts"],
      allDiffPaths: ["packages/cli/test/harness.ts", "packages/cli/test/harness.test.ts"],
      files: [
        {
          path: "packages/cli/test/harness.ts",
          text: over1501,
          added: false,
          touchedRanges: [[1, 1]],
          addedLines: 5,
          deletedLines: 0,
        },
        {
          path: "packages/cli/test/harness.test.ts",
          text: "export const ok = true;\n",
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(growingHelper.ok).toBe(false);
    expect(growingHelper.findings).toHaveLength(1);
    expect(growingHelper.findings[0]).toMatchObject({
      kind: "bloated-file-growth",
      code: "lint.test-hygiene.bloated-file-growth",
      file: "packages/cli/test/harness.ts",
      line: 1,
      enforcement: "error",
    });
  });

  test("accretion-ratio respects 80-line floor, pure-test diffs, shrinking diffs, and threshold ratio", () => {
    const exceeding = analyzeTestHygiene({
      ratchet: "warn",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 120, testDeleted: 0, prodAdded: 40 },
    });
    expect(exceeding.ok).toBe(true);
    expect(exceeding.findings).toHaveLength(1);
    expect(exceeding.findings[0]).toMatchObject({
      kind: "accretion-ratio",
      code: "lint.test-hygiene.accretion-ratio",
      file: ".",
      enforcement: "warn",
    });
    expect(exceeding.findings[0]?.line).toBeUndefined();
    expect(exceeding.markers[0]).toContain("[accretion-ratio] .:");
    expect(exceeding.violations).toEqual([]);

    const belowFloor = analyzeTestHygiene({
      ratchet: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 79, testDeleted: 0, prodAdded: 10 },
    });
    expect(belowFloor.ok).toBe(true);
    expect(belowFloor.findings).toEqual([]);

    const pureTest = analyzeTestHygiene({
      ratchet: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 200, testDeleted: 0, prodAdded: 0 },
    });
    expect(pureTest.ok).toBe(true);
    expect(pureTest.findings).toEqual([]);

    const shrinking = analyzeTestHygiene({
      ratchet: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 20, testDeleted: 100, prodAdded: 10 },
    });
    expect(shrinking.ok).toBe(true);
    expect(shrinking.findings).toEqual([]);

    const smallFix = analyzeTestHygiene({
      ratchet: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 30, testDeleted: 0, prodAdded: 5 },
    });
    expect(smallFix.ok).toBe(true);
    expect(smallFix.findings).toEqual([]);

    const exactRatio = analyzeTestHygiene({
      ratchet: "error",
      accretionRatioMode: "error",
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 150, testDeleted: 0, prodAdded: 100 },
    });
    expect(exactRatio.ok).toBe(true);
    expect(exactRatio.findings).toEqual([]);

    const errorMode = analyzeTestHygiene({
      ratchet: "warn",
      accretionRatioMode: "error",
      maxTestToProdRatio: 1.0,
      invariantPaths: [],
      allDiffPaths: [],
      files: [],
      diffTotals: { testAdded: 100, testDeleted: 10, prodAdded: 80 },
    });
    expect(errorMode.ok).toBe(false);
    expect(errorMode.violations).toHaveLength(1);
    expect(errorMode.violations[0]?.code).toBe("lint.test-hygiene.accretion-ratio");
  });

  test("mixed enforcement modes gate ok strictly on error findings while keeping all markers", () => {
    const oversized = "x\n".repeat(1600);
    const onlyWarnings = analyzeTestHygiene({
      ratchet: "error",
      twinFileMode: "warn",
      bloatedFileGrowthMode: "warn",
      accretionRatioMode: "warn",
      invariantPaths: [],
      existingTestPaths: ["packages/a/test/foo.test.ts"],
      allDiffPaths: ["packages/a/test/foo-extra.test.ts"],
      diffTotals: { testAdded: 200, testDeleted: 0, prodAdded: 20 },
      files: [
        {
          path: "packages/a/test/foo-extra.test.ts",
          text: oversized,
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(onlyWarnings.ok).toBe(true);
    expect(onlyWarnings.findings.map((f) => f.kind)).toEqual([
      "twin-file",
      "bloated-file-growth",
      "accretion-ratio",
    ]);
    expect(onlyWarnings.markers).toHaveLength(3);
    expect(onlyWarnings.violations).toEqual([]);

    const mixedError = analyzeTestHygiene({
      ratchet: "warn",
      twinFileMode: "warn",
      bloatedFileGrowthMode: "error",
      accretionRatioMode: "off",
      invariantPaths: [],
      existingTestPaths: ["packages/a/test/foo.test.ts"],
      allDiffPaths: ["packages/a/test/foo-extra.test.ts"],
      diffTotals: { testAdded: 200, testDeleted: 0, prodAdded: 20 },
      files: [
        {
          path: "packages/a/test/foo-extra.test.ts",
          text: oversized,
          added: true,
          touchedRanges: [[1, 1]],
        },
      ],
    });
    expect(mixedError.ok).toBe(false);
    expect(mixedError.findings.map((f) => ({ kind: f.kind, enforcement: f.enforcement }))).toEqual([
      { kind: "twin-file", enforcement: "warn" },
      { kind: "bloated-file-growth", enforcement: "error" },
    ]);
    expect(mixedError.markers).toHaveLength(2);
    expect(mixedError.violations).toHaveLength(1);
    expect(mixedError.violations[0]?.code).toBe("lint.test-hygiene.bloated-file-growth");
  });
});

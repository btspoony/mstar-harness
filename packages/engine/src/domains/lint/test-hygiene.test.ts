/**
 * see packages/engine/src/domains/lint/test-hygiene.ts — unit tests for
 * diff-scoped internal-mock, test-only-export, and src-mirror test ratchets.
 */
import { describe, expect, test } from "bun:test";
import {
  analyzeTestHygiene,
  isContractOrE2ETestPath,
  isSrcMirrorTestPath,
  isTestFilePath,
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
});

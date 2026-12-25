/**
 * see packages/engine/src/kernel/mstarc.ts — diff-scoped test-hygiene ratchet
 * for internal mocks, test-only exports, and new non-invariant `src` mirrors.
 */
import type { TestingRatchetMode, ValidationResult } from "../../kernel/index.js";
import { matchRepoGlob, normalizeRepoPath } from "./arch-boundary.js";
import { SOURCE_CODE, SOURCE_COMMENT, scanSource } from "./comment-scan.js";

/** Category of test-hygiene ratchet finding. */
export type TestHygieneKind = "internal-mock" | "test-only-export" | "non-invariant-mirror";

/** Single test-hygiene finding emitted by `analyzeTestHygiene`. */
export type TestHygieneFinding = {
  kind: TestHygieneKind;
  code: string;
  file: string;
  line?: number;
  message: string;
  fix: string;
};

/** One file and its 1-based inclusive touched line ranges in a diff. */
export type TestHygieneFileInput = {
  path: string;
  text: string;
  added: boolean;
  touchedRanges: readonly (readonly [number, number])[];
};

/** Input bundle for `analyzeTestHygiene`. */
export type TestHygieneInput = {
  ratchet: TestingRatchetMode;
  invariantPaths: readonly string[];
  files: readonly TestHygieneFileInput[];
  allDiffPaths: readonly string[];
};

/** Aggregate outcome of `analyzeTestHygiene`. */
export type TestHygieneResult = {
  ok: boolean;
  ratchet: TestingRatchetMode;
  findings: TestHygieneFinding[];
  violations: (ValidationResult & { file: string; line?: number })[];
  markers: string[];
};

const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TESTS_DIR_RE = /(?:^|\/)__tests__\//;
const SRC_MIRROR_TEST_RE = /(?:^|\/)src\/.+\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const CONTRACT_OR_E2E_DIR_RE = /(?:^|\/)(?:test|tests|e2e|integration)\//;
const CONTRACT_OR_E2E_NAME_RE = /\.(?:contract|integration|e2e)\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const INTERNAL_MOCK_RE =
  /\b(?:mock\.module|vi\.mock|vi\.doMock|jest\.mock|jest\.doMock)\s*\(\s*(["'`])(\.\.?\/(?:(?!\1)[^\r\n])+)\1/g;

const EXPORT_DECL_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)\b/g;
const TEST_ONLY_PREFIX_RE = /^(?:__testOnly|testOnly|_forTest)/i;
const TEST_ONLY_SUFFIX_RE = /(?:_forTest|ForTest|ForTesting|__testOnly)$/;

const EXPORT_BRACE_BLOCK_RE = /\bexport\s*(?:type\s+)?\{([^}]*)\}/g;
const EXPORT_BRACE_RE = /\bexport\s*(?:type\s+)?\{[^}]*\}/;
const TEST_ONLY_COMMENT_RE = /\b(?:for testing|test-only|test only)\b/i;

const INTERNAL_MOCK_FIX =
  "Replace internal relative mocks with real contract-integration tests, run /codebase-test-rebalance, or keep pure-core invariant tests mock-free.";
const TEST_ONLY_EXPORT_FIX =
  "Remove the test-only export seam and verify observable behavior through the public contract (or run /codebase-test-rebalance).";
const NON_INVARIANT_MIRROR_FIX =
  "Add a contract-integration or hermetic-e2e test in the diff, run /codebase-test-rebalance, or declare pure-core paths under [testing] invariant_paths in .mstarc.";

/** Return true when `repoPath` is a test file path or inside `__tests__/`. */
export function isTestFilePath(repoPath: string): boolean {
  const norm = normalizeRepoPath(repoPath);
  return TEST_FILE_RE.test(norm) || TESTS_DIR_RE.test(norm);
}

/** Return true when `repoPath` is a colocated `src/*.test.*` or `src/*.spec.*` file. */
export function isSrcMirrorTestPath(repoPath: string): boolean {
  return SRC_MIRROR_TEST_RE.test(normalizeRepoPath(repoPath));
}

/** Return true when `repoPath` belongs to a contract, integration, or E2E test surface. */
export function isContractOrE2ETestPath(repoPath: string): boolean {
  const norm = normalizeRepoPath(repoPath);
  return (CONTRACT_OR_E2E_DIR_RE.test(norm) && isTestFilePath(norm)) || CONTRACT_OR_E2E_NAME_RE.test(norm);
}

function isRangeTouched(
  startLine: number,
  endLine: number,
  ranges: readonly (readonly [number, number])[],
): boolean {
  for (const [start, end] of ranges) {
    if (startLine <= end && endLine >= start) return true;
  }
  return false;
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isLineTouched(line: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [start, end] of ranges) {
    if (line >= start && line <= end) return true;
  }
  return false;
}

function isTestOnlyIdentifier(name: string): boolean {
  return TEST_ONLY_PREFIX_RE.test(name) || TEST_ONLY_SUFFIX_RE.test(name);
}

type LineViews = {
  maskedText: string;
  rawLines: string[];
  maskedLines: string[];
  commentLines: string[];
  lineOffsets: number[];
  scan: Uint8Array;
};

function buildLineViews(text: string): LineViews {
  const scan = scanSource(text, "c");
  const rawLines: string[] = [];
  const maskedLines: string[] = [];
  const commentLines: string[] = [];
  const lineOffsets: number[] = [];
  let maskedText = "";
  for (let i = 0; i < text.length; i += 1) {
    maskedText += scan[i] === SOURCE_COMMENT && text[i] !== "\n" && text[i] !== "\r" ? " " : text[i];
  }
  let offset = 0;
  while (offset <= text.length) {
    let end = text.indexOf("\n", offset);
    if (end === -1) end = text.length;
    const lineEnd = end > offset && text[end - 1] === "\r" ? end - 1 : end;
    lineOffsets.push(offset);
    rawLines.push(text.slice(offset, lineEnd));
    let masked = "";
    let comment = "";
    for (let i = offset; i < lineEnd; i += 1) {
      if (scan[i] === SOURCE_COMMENT) {
        masked += " ";
        comment += text[i];
      } else {
        masked += text[i];
        comment += " ";
      }
    }
    maskedLines.push(masked);
    commentLines.push(comment);
    if (end === text.length) break;
    offset = end + 1;
  }
  return { maskedText, rawLines, maskedLines, commentLines, lineOffsets, scan };
}

/**
 * Analyze diffed files for internal collaborator mocking, test-only exports,
 * and newly added non-invariant `src` mirror tests under the configured ratchet.
 */
export function analyzeTestHygiene(input: TestHygieneInput): TestHygieneResult {
  if (input.ratchet === "off") {
    return { ok: true, ratchet: "off", findings: [], violations: [], markers: [] };
  }

  const hasContractOrE2EInDiff = input.allDiffPaths.some((p) => isContractOrE2ETestPath(p));
  const findings: TestHygieneFinding[] = [];

  for (const file of input.files) {
    const normPath = normalizeRepoPath(file.path);
    const isTest = isTestFilePath(normPath);
    const views = buildLineViews(file.text);

    if (isTest) {
      INTERNAL_MOCK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INTERNAL_MOCK_RE.exec(views.maskedText)) !== null) {
        if (views.scan[m.index] !== SOURCE_CODE) continue;
        const startLine = lineNumberAt(file.text, m.index);
        const endLine = lineNumberAt(file.text, m.index + m[0].length - 1);
        if (!isRangeTouched(startLine, endLine, file.touchedRanges)) continue;
        const specifier = m[2]!;
        findings.push({
          kind: "internal-mock",
          code: "lint.test-hygiene.internal-mock",
          file: normPath,
          line: startLine,
          message: `Internal collaborator mock "${specifier}" introduced in test file`,
          fix: INTERNAL_MOCK_FIX,
        });
      }
    } else {
      const emittedLines = new Set<number>();

      for (let idx = 0; idx < views.maskedLines.length; idx += 1) {
        const line = idx + 1;
        if (!isLineTouched(line, file.touchedRanges)) continue;
        const maskedLine = views.maskedLines[idx]!;
        const lineOffset = views.lineOffsets[idx]!;

        EXPORT_DECL_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = EXPORT_DECL_RE.exec(maskedLine)) !== null) {
          if (views.scan[lineOffset + m.index] !== SOURCE_CODE) continue;
          const ident = m[1]!;
          if (!isTestOnlyIdentifier(ident)) continue;
          findings.push({
            kind: "test-only-export",
            code: "lint.test-hygiene.test-only-export",
            file: normPath,
            line,
            message: `Test-only export "${ident}" introduced in production source`,
            fix: TEST_ONLY_EXPORT_FIX,
          });
          emittedLines.add(line);
        }
      }

      EXPORT_BRACE_BLOCK_RE.lastIndex = 0;
      let blockMatch: RegExpExecArray | null;
      while ((blockMatch = EXPORT_BRACE_BLOCK_RE.exec(views.maskedText)) !== null) {
        if (views.scan[blockMatch.index] !== SOURCE_CODE) continue;
        const body = blockMatch[1]!;
        const bodyStart = blockMatch.index + blockMatch[0].indexOf(body);
        const itemRe = /[^,]+/g;
        let itemMatch: RegExpExecArray | null;
        while ((itemMatch = itemRe.exec(body)) !== null) {
          const rawItem = itemMatch[0].trim();
          if (rawItem === "") continue;
          const cleaned = rawItem.replace(/^type\s+/, "");
          const parts = cleaned.split(/\s+as\s+/);
          const flaggedName = parts.find((part) => isTestOnlyIdentifier(part.trim()))?.trim();
          if (flaggedName === undefined) continue;
          const nameOffset = bodyStart + itemMatch.index + itemMatch[0].indexOf(flaggedName);
          const itemLine = lineNumberAt(file.text, nameOffset);
          if (!isLineTouched(itemLine, file.touchedRanges)) continue;
          findings.push({
            kind: "test-only-export",
            code: "lint.test-hygiene.test-only-export",
            file: normPath,
            line: itemLine,
            message: `Test-only export "${flaggedName}" introduced in production source`,
            fix: TEST_ONLY_EXPORT_FIX,
          });
          emittedLines.add(itemLine);
        }
      }

      for (let idx = 0; idx < views.rawLines.length; idx += 1) {
        const line = idx + 1;
        if (emittedLines.has(line) || !isLineTouched(line, file.touchedRanges)) continue;
        const commentLine = views.commentLines[idx]!;
        const lineOffset = views.lineOffsets[idx]!;
        const braceMatch = EXPORT_BRACE_RE.exec(views.rawLines[idx]!);
        if (
          braceMatch !== null &&
          views.scan[lineOffset + braceMatch.index] === SOURCE_CODE &&
          TEST_ONLY_COMMENT_RE.test(commentLine)
        ) {
          findings.push({
            kind: "test-only-export",
            code: "lint.test-hygiene.test-only-export",
            file: normPath,
            line,
            message: "Test-only export block marked for testing in production source",
            fix: TEST_ONLY_EXPORT_FIX,
          });
        }
      }
    }

    if (
      file.added &&
      isSrcMirrorTestPath(normPath) &&
      !input.invariantPaths.some((glob) => matchRepoGlob(normPath, glob)) &&
      !hasContractOrE2EInDiff
    ) {
      findings.push({
        kind: "non-invariant-mirror",
        code: "lint.test-hygiene.non-invariant-mirror",
        file: normPath,
        line: 1,
        message: `New non-invariant src mirror test "${normPath}" added without a contract/integration/E2E test in the diff`,
        fix: NON_INVARIANT_MIRROR_FIX,
      });
    }
  }

  const markers: string[] = [];
  const violations: (ValidationResult & { file: string; line?: number })[] = [];
  for (const finding of findings) {
    const loc = finding.line !== undefined ? `:${finding.line}` : "";
    markers.push(`test-hygiene [${finding.kind}] ${finding.file}${loc}: ${finding.message}`);
    if (input.ratchet === "error") {
      violations.push({
        ok: false,
        severity: "medium",
        code: finding.code,
        file: finding.file,
        line: finding.line,
        message: finding.message,
        fix: finding.fix,
      });
    }
  }

  return {
    ok: violations.length === 0,
    ratchet: input.ratchet,
    findings,
    violations,
    markers,
  };
}

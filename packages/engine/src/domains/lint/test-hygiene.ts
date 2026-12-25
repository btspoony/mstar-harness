/**
 * see packages/engine/src/kernel/mstarc.ts — diff-scoped test-hygiene ratchet
 * for internal mocks, test-only exports, and new non-invariant `src` mirrors.
 */
import type { TestingRatchetMode, ValidationResult } from "../../kernel/index.js";
import { matchRepoGlob, normalizeRepoPath } from "./arch-boundary.js";
import { SOURCE_CODE, SOURCE_COMMENT, scanSource } from "./comment-scan.js";

/** Default line threshold above which growing test files trigger `bloated-file-growth`. */
export const DEFAULT_MAX_TEST_FILE_LINES = 1500;
/** Default max ratio of net added test lines to added production lines. */
export const DEFAULT_MAX_TEST_TO_PROD_RATIO = 1.5;
/** Minimum net added test lines before `accretion-ratio` is evaluated. */
export const MIN_ACCRETION_NET_TEST_LINES = 80;

/** Category of test-hygiene ratchet finding. */
export type TestHygieneKind =
  | "internal-mock"
  | "test-only-export"
  | "non-invariant-mirror"
  | "twin-file"
  | "bloated-file-growth"
  | "accretion-ratio";

/** Single test-hygiene finding emitted by `analyzeTestHygiene`. */
export type TestHygieneFinding = {
  kind: TestHygieneKind;
  code: string;
  file: string;
  line?: number;
  enforcement: "warn" | "error";
  message: string;
  fix: string;
};

/** One file and its 1-based inclusive touched line ranges in a diff. */
export type TestHygieneFileInput = {
  path: string;
  text: string;
  added: boolean;
  touchedRanges: readonly (readonly [number, number])[];
  addedLines?: number;
  deletedLines?: number;
};

/** Input bundle for `analyzeTestHygiene`. */
export type TestHygieneInput = {
  ratchet: TestingRatchetMode;
  invariantPaths: readonly string[];
  files: readonly TestHygieneFileInput[];
  allDiffPaths: readonly string[];
  twinFileMode?: TestingRatchetMode;
  bloatedFileGrowthMode?: TestingRatchetMode;
  maxTestFileLines?: number;
  accretionRatioMode?: TestingRatchetMode;
  maxTestToProdRatio?: number;
  existingTestPaths?: readonly string[];
  deletedPaths?: readonly string[];
  diffTotals?: { testAdded: number; testDeleted: number; prodAdded: number };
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
const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TWIN_SUFFIX_RE = /-(?:family|commands|cli|unit|extra|v2|more)$/;
const TESTS_DIR_RE = /(?:^|\/)__tests__\//;
const SRC_MIRROR_TEST_RE = /(?:^|\/)src\/.+\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const CONTRACT_OR_E2E_DIR_RE = /(?:^|\/)(?:test|tests|e2e|integration)\//;
const CONTRACT_OR_E2E_NAME_RE = /\.(?:contract|integration|e2e)\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const INTERNAL_MOCK_RE =
  /\b(?:mock\.module|vi\.mock|vi\.doMock|jest\.mock|jest\.doMock)\s*\(\s*(["'`])(\.\.?\/(?:(?!\1)[^\r\n])+)\1/g;

const EXPORT_FUNC_CLASS_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)\b/g;
const EXPORT_VAR_RE = /\bexport\s+(?:const|let|var)\s+/g;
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
const TWIN_FILE_FIX =
  "Consolidate the new test into its surviving peer file, remove or rename the obsolete peer in the same diff, or adjust [testing] twin_file in .mstarc.";
const BLOATED_FILE_GROWTH_FIX =
  "Split focused contract tests out of the oversized file or shrink redundant cases in the same diff, or adjust [testing] max_test_file_lines / bloated_file_growth in .mstarc.";
const ACCRETION_RATIO_FIX =
  "Trim redundant assertions, replace boilerplate with shared fixtures or parameterized cases, or adjust [testing] max_test_to_prod_ratio / accretion_ratio in .mstarc.";

function repoDirname(normPath: string): string {
  const idx = normPath.lastIndexOf("/");
  return idx === -1 ? "" : normPath.slice(0, idx);
}

function repoBasename(normPath: string): string {
  const idx = normPath.lastIndexOf("/");
  return idx === -1 ? normPath : normPath.slice(idx + 1);
}

function packageRootOf(normPath: string): string {
  const parts = normPath.split("/");
  if (parts.length < 2) return "";
  if (parts[0] === "packages" && parts.length >= 3) {
    return `${parts[0]}/${parts[1]}`;
  }
  if (parts[0] === "src" || parts[0] === "test" || parts[0] === "tests") {
    return "";
  }
  return parts[0]!;
}

function isUnderPackageLayer(normPath: string, pkgRoot: string, layer: "src" | "test"): boolean {
  const base = pkgRoot === "" ? "" : `${pkgRoot}/`;
  if (layer === "src") {
    return normPath.startsWith(`${base}src/`);
  }
  return normPath.startsWith(`${base}test/`) || normPath.startsWith(`${base}tests/`);
}

function canonicalStem(normPath: string): string {
  const base = repoBasename(normPath);
  const withoutTestExt = TEST_FILE_RE.test(base)
    ? base.replace(TEST_FILE_RE, "")
    : TESTS_DIR_RE.test(normPath)
      ? base.replace(SOURCE_EXT_RE, "")
      : base;
  return withoutTestExt.replace(TWIN_SUFFIX_RE, "");
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return text.charCodeAt(text.length - 1) === 10 ? count : count + 1;
}

function findTwinPeer(normPath: string, sortedPeers: readonly string[]): string | undefined {
  const pkgRoot = packageRootOf(normPath);
  const dir = repoDirname(normPath);
  const stem = canonicalStem(normPath);
  const inSrc = isUnderPackageLayer(normPath, pkgRoot, "src");
  const inTest = isUnderPackageLayer(normPath, pkgRoot, "test");

  for (const peer of sortedPeers) {
    if (peer === normPath) continue;
    if (packageRootOf(peer) !== pkgRoot) continue;
    const peerStem = canonicalStem(peer);
    if (peerStem !== stem) continue;
    if (repoDirname(peer) === dir) return peer;
    if (stem !== "index") {
      const peerInSrc = isUnderPackageLayer(peer, pkgRoot, "src");
      const peerInTest = isUnderPackageLayer(peer, pkgRoot, "test");
      if ((inSrc && peerInTest) || (inTest && peerInSrc)) return peer;
    }
  }
  return undefined;
}

/** Return true when `repoPath` is a test file path or inside `__tests__/`. */
export function isTestFilePath(repoPath: string): boolean {
  const norm = normalizeRepoPath(repoPath);
  return TEST_FILE_RE.test(norm) || TESTS_DIR_RE.test(norm);
}

/** Return true when `repoPath` is a test file or source file inside a test directory. */
export function isTestSourcePath(repoPath: string): boolean {
  const norm = normalizeRepoPath(repoPath);
  return isTestFilePath(norm) || CONTRACT_OR_E2E_DIR_RE.test(norm);
}

/** Return true when `repoPath` is a colocated `src/*.test.*` or `src/*.spec.*` file. */
export function isSrcMirrorTestPath(repoPath: string): boolean {
  return SRC_MIRROR_TEST_RE.test(normalizeRepoPath(repoPath));
}

/** Return true when `repoPath` belongs to a contract, integration, or E2E test surface. */
export function isContractOrE2ETestPath(repoPath: string): boolean {
  const norm = normalizeRepoPath(repoPath);
  return (CONTRACT_OR_E2E_DIR_RE.test(norm) && TEST_FILE_RE.test(norm)) || CONTRACT_OR_E2E_NAME_RE.test(norm);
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

function nextNonWsCodeOffset(text: string, scan: Uint8Array, from: number): number {
  let i = from;
  while (i < text.length) {
    if (scan[i] !== SOURCE_CODE || /\s/.test(text[i]!)) {
      i += 1;
      continue;
    }
    return i;
  }
  return -1;
}

function isContinuationBeforeNewline(text: string, scan: Uint8Array, nlIndex: number): boolean {
  let i = nlIndex - 1;
  while (i >= 0 && (scan[i] === SOURCE_COMMENT || (scan[i] === SOURCE_CODE && /[ \t\r]/.test(text[i]!)))) i -= 1;
  if (i < 0 || scan[i] !== SOURCE_CODE) return false;
  const ch = text[i]!;
  if (",=:?|&+-*/%.<".includes(ch)) return true;
  if (ch === ">" && i > 0 && text[i - 1] === "=") return true;
  const wordEnd = i + 1;
  while (i >= 0 && scan[i] === SOURCE_CODE && /[A-Za-z0-9_$]/.test(text[i]!)) i -= 1;
  const word = text.slice(i + 1, wordEnd);
  return word === "as" || word === "satisfies" || word === "const" || word === "let" || word === "var";
}

function isContinuationAfterNewline(text: string, scan: Uint8Array, nlIndex: number): boolean {
  const next = nextNonWsCodeOffset(text, scan, nlIndex + 1);
  if (next === -1) return false;
  const ch = text[next]!;
  if (",=:?.|&+-*/%<>".includes(ch)) return true;
  let end = next;
  while (end < text.length && scan[end] === SOURCE_CODE && /[A-Za-z0-9_$]/.test(text[end]!)) end += 1;
  const word = text.slice(next, end);
  return word === "as" || word === "satisfies";
}

function hasBalancedAngleClose(text: string, scan: Uint8Array, openIndex: number): boolean {
  let depth = 1;
  let parens = 0;
  let brackets = 0;
  let braces = 0;

  for (let i = openIndex + 1; i < text.length; i += 1) {
    if (scan[i] !== SOURCE_CODE) continue;
    const ch = text[i]!;
    if (ch === "(") parens += 1;
    else if (ch === ")") {
      if (parens === 0) return false;
      parens -= 1;
    } else if (ch === "[") brackets += 1;
    else if (ch === "]") {
      if (brackets === 0) return false;
      brackets -= 1;
    } else if (ch === "{") braces += 1;
    else if (ch === "}") {
      if (braces === 0) return false;
      braces -= 1;
    } else if (parens === 0 && brackets === 0 && braces === 0) {
      if (ch === ";") return false;
      if (ch === "\n") {
        if (!isContinuationBeforeNewline(text, scan, i) && !isContinuationAfterNewline(text, scan, i)) {
          return false;
        }
        continue;
      }
      if (
        (ch === "&" && text[i + 1] === "&") ||
        (ch === "|" && text[i + 1] === "|") ||
        ((ch === "=" || ch === "!") && text[i + 1] === "=") ||
        (ch === "=" && text[i - 1] !== "=" && text[i + 1] !== ">")
      ) {
        return false;
      }
      if (ch === "<") {
        depth += 1;
      } else if (ch === ">" && text[i - 1] !== "=") {
        depth -= 1;
        if (depth === 0) return true;
      }
    }
  }
  return false;
}

function skipTemplateLiteral(text: string, scan: Uint8Array, startIndex: number): number {
  let i = startIndex + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return i + 1;
    if (ch === "$" && text[i + 1] === "{") {
      i += 2;
      let braces = 1;
      while (i < text.length && braces > 0) {
        if (scan[i] === SOURCE_CODE && text[i] === "`") {
          i = skipTemplateLiteral(text, scan, i);
          continue;
        }
        if (scan[i] === SOURCE_CODE) {
          if (text[i] === "{") braces += 1;
          else if (text[i] === "}") braces -= 1;
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return text.length;
}

function skipComputedKey(text: string, scan: Uint8Array, openIndex: number): number {
  let brackets = 1;
  let i = openIndex + 1;
  while (i < text.length && brackets > 0) {
    if (scan[i] === SOURCE_CODE && text[i] === "`") {
      i = skipTemplateLiteral(text, scan, i);
      continue;
    }
    if (scan[i] === SOURCE_CODE) {
      if (text[i] === "[") brackets += 1;
      else if (text[i] === "]") brackets -= 1;
    }
    i += 1;
  }
  return i;
}

function extractDestructuredBindings(
  text: string,
  scan: Uint8Array,
  openIndex: number,
): { bindings: Array<{ name: string; offset: number }>; endIndex: number } {
  const bindings: Array<{ name: string; offset: number }> = [];
  const stack: Array<"object" | "array"> = [text[openIndex] === "{" ? "object" : "array"];
  let expectKey = true;
  let expectPropKey = text[openIndex] === "{";
  let inDefault = false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let i = openIndex + 1;

  const isTopEntry = (): boolean =>
    parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0;

  while (i < text.length && stack.length > 0) {
    if (scan[i] === SOURCE_CODE && text[i] === "`") {
      i = skipTemplateLiteral(text, scan, i);
      continue;
    }
    if (scan[i] !== SOURCE_CODE) {
      i += 1;
      continue;
    }
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (inDefault) {
      if (ch === "(") parenDepth += 1;
      else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
      else if (ch === "[") bracketDepth += 1;
      else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
      else if (ch === "{") braceDepth += 1;
      else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
      else if (
        ch === "<" &&
        i > 0 &&
        /[A-Za-z0-9_$>]/.test(text[i - 1]!) &&
        i + 1 < text.length &&
        /[^\s=<]/.test(text[i + 1]!) &&
        hasBalancedAngleClose(text, scan, i)
      ) {
        angleDepth += 1;
      } else if (ch === ">" && angleDepth > 0 && (i === 0 || text[i - 1] !== "=")) {
        angleDepth -= 1;
      } else if (isTopEntry()) {
        if (ch === ",") {
          inDefault = false;
          expectKey = true;
          expectPropKey = stack[stack.length - 1] === "object";
        } else if (ch === "}" || ch === "]") {
          inDefault = false;
          stack.pop();
          expectKey = false;
          expectPropKey = false;
        }
      }
      i += 1;
      continue;
    }
    if (ch === "}" || ch === "]") {
      stack.pop();
      expectKey = false;
      expectPropKey = false;
      i += 1;
      continue;
    }
    if (ch === ",") {
      expectKey = true;
      expectPropKey = stack[stack.length - 1] === "object";
      i += 1;
      continue;
    }
    if (ch === "=") {
      inDefault = true;
      expectKey = false;
      expectPropKey = false;
      i += 1;
      continue;
    }
    if (ch === "[" && expectPropKey && stack[stack.length - 1] === "object") {
      i = skipComputedKey(text, scan, i);
      expectKey = false;
      expectPropKey = false;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "object" : "array");
      expectKey = true;
      expectPropKey = ch === "{";
      i += 1;
      continue;
    }
    if (ch === ".") {
      i += 1;
      continue;
    }
    if (ch === ":") {
      expectKey = true;
      expectPropKey = false;
      i += 1;
      continue;
    }
    if (expectKey) {
      const identMatch = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (identMatch !== null) {
        const afterIdent = nextNonWsCodeOffset(text, scan, i + identMatch[0].length);
        if (stack[stack.length - 1] !== "object" || afterIdent === -1 || text[afterIdent] !== ":") {
          bindings.push({ name: identMatch[0], offset: i });
        }
        i += identMatch[0].length;
        expectKey = false;
        expectPropKey = false;
        continue;
      }
    }
    i += 1;
  }
  return { bindings, endIndex: Math.max(openIndex, i - 1) };
}

function extractExportVarDeclarators(
  text: string,
  scan: Uint8Array,
  startOffset: number,
): Array<{ name: string; offset: number }> {
  const declarators: Array<{ name: string; offset: number }> = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let expectBinding = true;

  for (let i = startOffset; i < text.length; i += 1) {
    if (scan[i] !== SOURCE_CODE) continue;
    const ch = text[i]!;
    if (expectBinding) {
      if (/\s/.test(ch)) continue;
      if (ch === "{" || ch === "[") {
        const parsed = extractDestructuredBindings(text, scan, i);
        declarators.push(...parsed.bindings);
        i = parsed.endIndex;
        expectBinding = false;
        continue;
      }
      const identMatch = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (identMatch !== null) {
        declarators.push({ name: identMatch[0], offset: i });
        i += identMatch[0].length - 1;
        expectBinding = false;
        continue;
      }
      expectBinding = false;
    }

    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    else if (
      ch === "<" &&
      i > 0 &&
      /[A-Za-z0-9_$>]/.test(text[i - 1]!) &&
      i + 1 < text.length &&
      /[^\s=<]/.test(text[i + 1]!) &&
      hasBalancedAngleClose(text, scan, i)
    ) {
      angleDepth += 1;
    } else if (ch === ">" && angleDepth > 0 && (i === 0 || text[i - 1] !== "=")) {
      angleDepth -= 1;
    } else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && angleDepth === 0) {
      if (ch === ",") {
        expectBinding = true;
      } else if (ch === ";") {
        break;
      } else if (
        ch === "\n" &&
        !isContinuationBeforeNewline(text, scan, i) &&
        !isContinuationAfterNewline(text, scan, i)
      ) {
        break;
      }
    }
  }
  return declarators;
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

  const twinFileMode = input.twinFileMode ?? input.ratchet;
  const bloatedFileGrowthMode = input.bloatedFileGrowthMode ?? "warn";
  const accretionRatioMode = input.accretionRatioMode ?? "warn";
  const maxTestFileLines = input.maxTestFileLines ?? DEFAULT_MAX_TEST_FILE_LINES;
  const maxTestToProdRatio = input.maxTestToProdRatio ?? DEFAULT_MAX_TEST_TO_PROD_RATIO;

  const deletedSet = new Set((input.deletedPaths ?? []).map(normalizeRepoPath));
  const peerSet = new Set<string>();
  if (twinFileMode !== "off") {
    for (const p of input.existingTestPaths ?? []) {
      const norm = normalizeRepoPath(p);
      if (norm !== "" && !deletedSet.has(norm) && isTestFilePath(norm)) {
        peerSet.add(norm);
      }
    }
    for (const f of input.files) {
      if (f.added) {
        const norm = normalizeRepoPath(f.path);
        if (norm !== "" && isTestFilePath(norm)) {
          peerSet.add(norm);
        }
      }
    }
  }
  const sortedPeers = [...peerSet].sort();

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
          enforcement: input.ratchet,
          message: `Internal collaborator mock "${specifier}" introduced in test file`,
          fix: INTERNAL_MOCK_FIX,
        });
      }

      if (twinFileMode !== "off" && file.added) {
        const twin = findTwinPeer(normPath, sortedPeers);
        if (twin !== undefined) {
          findings.push({
            kind: "twin-file",
            code: "lint.test-hygiene.twin-file",
            file: normPath,
            line: 1,
            enforcement: twinFileMode,
            message: `New test file "${normPath}" duplicates surviving peer "${twin}" (stem "${canonicalStem(normPath)}")`,
            fix: TWIN_FILE_FIX,
          });
        }
      }
    } else {
      const emittedLines = new Set<number>();

      EXPORT_FUNC_CLASS_RE.lastIndex = 0;
      let fcMatch: RegExpExecArray | null;
      while ((fcMatch = EXPORT_FUNC_CLASS_RE.exec(views.maskedText)) !== null) {
        if (views.scan[fcMatch.index] !== SOURCE_CODE) {
          EXPORT_FUNC_CLASS_RE.lastIndex = fcMatch.index + 1;
          continue;
        }
        const ident = fcMatch[1]!;
        if (!isTestOnlyIdentifier(ident)) continue;
        const startLine = lineNumberAt(file.text, fcMatch.index);
        const identOffset = fcMatch.index + fcMatch[0].lastIndexOf(ident);
        const identLine = lineNumberAt(file.text, identOffset);
        if (!isRangeTouched(startLine, identLine, file.touchedRanges)) continue;
        findings.push({
          kind: "test-only-export",
          code: "lint.test-hygiene.test-only-export",
          file: normPath,
          line: identLine,
          enforcement: input.ratchet,
          message: `Test-only export "${ident}" introduced in production source`,
          fix: TEST_ONLY_EXPORT_FIX,
        });
        emittedLines.add(identLine);
      }

      EXPORT_VAR_RE.lastIndex = 0;
      let varMatch: RegExpExecArray | null;
      while ((varMatch = EXPORT_VAR_RE.exec(views.maskedText)) !== null) {
        if (views.scan[varMatch.index] !== SOURCE_CODE) {
          EXPORT_VAR_RE.lastIndex = varMatch.index + 1;
          continue;
        }
        const exportLine = lineNumberAt(file.text, varMatch.index);
        const declarators = extractExportVarDeclarators(
          views.maskedText,
          views.scan,
          varMatch.index + varMatch[0].length,
        );
        for (let d = 0; d < declarators.length; d += 1) {
          const decl = declarators[d]!;
          if (!isTestOnlyIdentifier(decl.name)) continue;
          const declLine = lineNumberAt(file.text, decl.offset);
          const touched = d === 0
            ? isRangeTouched(exportLine, declLine, file.touchedRanges)
            : isLineTouched(declLine, file.touchedRanges);
          if (!touched) continue;
          findings.push({
            kind: "test-only-export",
            code: "lint.test-hygiene.test-only-export",
            file: normPath,
            line: declLine,
            enforcement: input.ratchet,
            message: `Test-only export "${decl.name}" introduced in production source`,
            fix: TEST_ONLY_EXPORT_FIX,
          });
          emittedLines.add(declLine);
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
            enforcement: input.ratchet,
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
            enforcement: input.ratchet,
            message: "Test-only export block marked for testing in production source",
            fix: TEST_ONLY_EXPORT_FIX,
          });
        }
      }
    }

    if (bloatedFileGrowthMode !== "off" && isTestSourcePath(normPath)) {
      const currentLines = countLines(file.text);
      const netDelta = (file.addedLines ?? 0) - (file.deletedLines ?? 0);
      if (currentLines > maxTestFileLines && (file.added || netDelta > 0)) {
        const reason = file.added ? "added above threshold" : `grew by +${netDelta} net lines`;
        findings.push({
          kind: "bloated-file-growth",
          code: "lint.test-hygiene.bloated-file-growth",
          file: normPath,
          line: 1,
          enforcement: bloatedFileGrowthMode,
          message: `Test file "${normPath}" has ${currentLines} lines (> ${maxTestFileLines}) and ${reason}`,
          fix: BLOATED_FILE_GROWTH_FIX,
        });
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
        enforcement: input.ratchet,
        message: `New non-invariant src mirror test "${normPath}" added without a contract/integration/E2E test in the diff`,
        fix: NON_INVARIANT_MIRROR_FIX,
      });
    }
  }

  if (accretionRatioMode !== "off" && input.diffTotals !== undefined) {
    const netTestLines = input.diffTotals.testAdded - input.diffTotals.testDeleted;
    if (
      input.diffTotals.prodAdded > 0 &&
      netTestLines >= MIN_ACCRETION_NET_TEST_LINES &&
      netTestLines / input.diffTotals.prodAdded > maxTestToProdRatio
    ) {
      const ratio = (netTestLines / input.diffTotals.prodAdded).toFixed(2);
      findings.push({
        kind: "accretion-ratio",
        code: "lint.test-hygiene.accretion-ratio",
        file: ".",
        enforcement: accretionRatioMode,
        message: `Diff adds ${netTestLines} net test lines for ${input.diffTotals.prodAdded} added production lines (ratio ${ratio}x > ${maxTestToProdRatio}x)`,
        fix: ACCRETION_RATIO_FIX,
      });
    }
  }

  const markers: string[] = [];
  const violations: (ValidationResult & { file: string; line?: number })[] = [];
  for (const finding of findings) {
    const loc = finding.line !== undefined ? `:${finding.line}` : "";
    markers.push(`test-hygiene [${finding.kind}] ${finding.file}${loc}: ${finding.message}`);
    if (finding.enforcement === "error") {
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

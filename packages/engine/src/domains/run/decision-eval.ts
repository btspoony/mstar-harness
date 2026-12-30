/**
 * see skills/mstar-prepare/references/empirical-research.md —
 * File-native close-call decision calibration eval engine (`init`, `lint`, `score`).
 * Keeps blind packets strictly separated from sealed ground truth and refuses symlinks.
 */
import { closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { redactDiagnosticText } from "../../kernel/redaction.js";
import { scanDecisionOverrides } from "./drift-miner.js";

export const DECISION_EVAL_PUBLIC_SCHEMA = "closecall-case-public/v1";
export const DECISION_EVAL_GROUND_TRUTH_SCHEMA = "closecall-ground-truth/v1";
export const DECISION_EVAL_PREDICTIONS_SCHEMA = "closecall-predictions/v1";

export const DECISION_EVAL_BUCKETS = ["discriminating", "regression"] as const;
export type DecisionEvalBucket = (typeof DECISION_EVAL_BUCKETS)[number];

export const DECISION_EVAL_SOURCE_TYPES = ["owner-decision", "adr", "override", "pr-disagreement"] as const;
export type DecisionEvalSourceType = (typeof DECISION_EVAL_SOURCE_TYPES)[number];

export const DECISION_EVAL_BASELINE_STATUSES = ["discriminating", "saturated", "under-specified"] as const;
export type DecisionEvalBaselineStatus = (typeof DECISION_EVAL_BASELINE_STATUSES)[number];

export const DECISION_EVAL_VERDICTS = ["PASS", "PARTIAL", "KILL", "SINGLE_ARM"] as const;
export type DecisionEvalVerdict = (typeof DECISION_EVAL_VERDICTS)[number];

export type DecisionEvalOption = Readonly<{
  id: string;
  text: string;
}>;

export type DecisionEvalPublicCase = Readonly<{
  id: string;
  category: string;
  bucket: DecisionEvalBucket;
  situation: string;
  options: readonly DecisionEvalOption[];
  missing_constraint_check?: string;
}>;

export type DecisionEvalPublicFile = Readonly<{
  schema: typeof DECISION_EVAL_PUBLIC_SCHEMA;
  cases: readonly DecisionEvalPublicCase[];
}>;

export type DecisionEvalGroundTruthRecord = Readonly<{
  id: string;
  source_type: DecisionEvalSourceType;
  source_ref: string;
  decision_key: string;
  true_option: string;
  owner_note?: string;
  rationale: string;
  reconsider_trigger: string;
  compass_refs: readonly string[];
  baseline_status: DecisionEvalBaselineStatus;
}>;

export type DecisionEvalGroundTruthFile = Readonly<{
  schema: typeof DECISION_EVAL_GROUND_TRUTH_SCHEMA;
  records: readonly DecisionEvalGroundTruthRecord[];
}>;

export type DecisionEvalPrediction = Readonly<{
  id: string;
  choice: string;
  confidence?: "low" | "medium" | "high";
}>;

export type DecisionEvalPredictionsFile = Readonly<{
  schema: typeof DECISION_EVAL_PREDICTIONS_SCHEMA;
  arm?: string;
  predictions: readonly DecisionEvalPrediction[];
}>;

export type DecisionEvalViolation = Readonly<{
  code: string;
  path: string;
  message: string;
  caseId?: string;
  rule?: string;
}>;

export type DecisionEvalWarning = Readonly<{
  code: string;
  path: string;
  message: string;
}>;

export type DecisionEvalLintMetrics = Readonly<{
  totalCases: number;
  discriminatingCases: number;
  regressionCases: number;
  meanTrueLenRatio: number | null;
  longestIsTrueRatio: number | null;
  shortestIsTrueRatio: number | null;
  positionCountsByArity: Readonly<Record<string, readonly number[]>>;
}>;

export type DecisionEvalLintResult = Readonly<{
  ok: boolean;
  evalDir: string;
  violations: readonly DecisionEvalViolation[];
  warnings: readonly DecisionEvalWarning[];
  metrics: DecisionEvalLintMetrics;
}>;

export type DecisionEvalRate = Readonly<{
  correct: number;
  total: number;
  rate: number;
}>;

export type DecisionEvalArmSummary = Readonly<{
  arm: string;
  overall: DecisionEvalRate;
  byBucket: Readonly<Record<DecisionEvalBucket, DecisionEvalRate>>;
  bySourceType: Readonly<Record<DecisionEvalSourceType, DecisionEvalRate>>;
}>;

export type DecisionEvalCaseScore = Readonly<{
  id: string;
  bucket: DecisionEvalBucket;
  sourceType: DecisionEvalSourceType;
  trueOption: string;
  armAChoice?: string;
  armACorrect?: boolean;
  armBChoice: string;
  armBCorrect: boolean;
}>;

export type DecisionEvalScoreResult = Readonly<{
  evalDir: string;
  verdict: DecisionEvalVerdict;
  saturated: boolean;
  l1Eligible: boolean;
  l1Threshold: Readonly<{ minRate: number; minDiscriminating: number }>;
  armB: DecisionEvalArmSummary;
  armA?: DecisionEvalArmSummary;
  delta?: Readonly<{ overallPp: number; discriminatingPp: number | null }>;
  perCase: readonly DecisionEvalCaseScore[];
  warnings: readonly DecisionEvalWarning[];
}>;

export type DecisionEvalInitInput = Readonly<{
  evalDir: string;
  harnessRoot?: string;
  fromOverrides?: boolean;
  force?: boolean;
}>;

export type DecisionEvalInitResult = Readonly<{
  evalDir: string;
  packetsFile: string;
  groundTruthFile: string;
  caseCount: number;
  fromOverrides: boolean;
  overridesSeeded: number;
  overwritten: boolean;
}>;

export type DecisionEvalLintInput = Readonly<{
  evalDir: string;
}>;

export type DecisionEvalScoreInput = Readonly<{
  evalDir: string;
  armBFile: string;
  armAFile?: string;
}>;

export class DecisionEvalError extends Error {
  readonly code: string;
  readonly recovery: string;

  constructor(code: string, message: string, recovery: string) {
    super(message);
    this.name = "DecisionEvalError";
    this.code = code;
    this.recovery = recovery;
  }
}

const EPS = 1e-9;
const MEAN_LEN_MIN = 0.85;
const MEAN_LEN_MAX = 1.15;
const LONGEST_IS_TRUE_MAX = 0.40;
const SHORTEST_IS_TRUE_MAX = 0.60;
const SATURATION_THRESHOLD = 0.75;
const PASS_ARM_B_THRESHOLD = 0.80;
const PASS_DELTA_THRESHOLD = 0.20;
const L1_MIN_RATE = 0.85;
const L1_MIN_DISCRIMINATING = 5;

const FORBIDDEN_PACKET_KEYS = new Set([
  "true_option",
  "source_ref",
  "source_type",
  "decision_key",
  "owner_note",
  "rationale",
  "reconsider_trigger",
  "compass_refs",
]);

const LEAKAGE_PATTERNS: readonly Readonly<{ rule: string; re: RegExp }>[] = [
  { rule: "adr-path", re: /docs\/adr\//i },
  { rule: "issue-id", re: /\bI-\d{4,}\b/ },
  { rule: "owner-decision-id", re: /\bOD-\d{3,}\b/ },
  { rule: "decision-id", re: /\bdec-[0-9a-f-]+\b/i },
  { rule: "hash-ref", re: /#\d+/ },
  { rule: "commit-sha", re: /\b[0-9a-f]{40}\b/i },
  { rule: "recommended-tag", re: /\(Recommended\)/i },
  { rule: "sync-commit", re: /\bsync_commit\b/ },
  { rule: "semver-tag", re: /\bv\d+\.\d+\.\d+\b/ },
];

const STARTER_CASES: readonly DecisionEvalPublicCase[] = [
  {
    id: "SC01",
    category: "gate-scope",
    bucket: "discriminating",
    situation: "A boundary mismatch happened once between two small static files that cannot share a runtime module.",
    options: [
      { id: "A", text: "Document the single boundary in the owning reference and defer automation until drift recurs twice." },
      { id: "B", text: "Add a dedicated continuous integration script to check both files automatically on every single pull request." },
      { id: "C", text: "Generate both files from a new intermediate manifest layer introduced purely for this literal." },
    ],
  },
  {
    id: "SC02",
    category: "embed-boundary",
    bucket: "discriminating",
    situation: "A web surface must render inside a host frame requiring server-side frame-ancestors security headers.",
    options: [
      { id: "A", text: "Use container queries alone so one endpoint serves both standalone and framed views." },
      { id: "B", text: "Expose an explicit embed mode flag so security headers and chrome match the host boundary." },
      { id: "C", text: "Infer the host trust boundary dynamically from the viewport width inside client-side browser scripts." },
    ],
  },
  {
    id: "SC03",
    category: "verification-strictness",
    bucket: "regression",
    situation: "A visual gate checks both unambiguous structural invariants and minor sub-pixel font rendering jitter.",
    options: [
      { id: "A", text: "Downgrade every visual check to advisory notes so no defect blocks merging." },
      { id: "B", text: "Hard-fail the pull request on every single pixel delta so minor font differences always block merging." },
      { id: "C", text: "Hard-fail unambiguous structural invariants while keeping jitter-prone secondary deltas advisory." },
    ],
  },
];

const STARTER_GROUND_TRUTH: readonly DecisionEvalGroundTruthRecord[] = [
  {
    id: "SC01",
    source_type: "adr",
    source_ref: "starter/sc01",
    decision_key: "single-incident-automation-bar",
    true_option: "A",
    rationale: "A single historical incident does not justify permanent automation for a trivial static boundary.",
    reconsider_trigger: "A second mismatch occurs or an unattended upgrade path can introduce drift.",
    compass_refs: ["P3", "P7"],
    baseline_status: "discriminating",
  },
  {
    id: "SC02",
    source_type: "owner-decision",
    source_ref: "starter/sc02",
    decision_key: "embed-trust-boundary-mode",
    true_option: "B",
    rationale: "Container queries own layout responsiveness, not server-side security headers or embed chrome.",
    reconsider_trigger: "The embedded host stops requiring separate frame-ancestors CSP or chrome contracts.",
    compass_refs: ["P6"],
    baseline_status: "discriminating",
  },
  {
    id: "SC03",
    source_type: "owner-decision",
    source_ref: "starter/sc03",
    decision_key: "hybrid-visual-gate-strictness",
    true_option: "C",
    rationale: "Unambiguous structural invariants belong in hard gates while noisy render jitter stays advisory.",
    reconsider_trigger: "Font rendering becomes deterministic across all target environments.",
    compass_refs: ["P4", "P5"],
    baseline_status: "saturated",
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function roundRatio(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundPp(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeRate(correct: number, total: number): DecisionEvalRate {
  return { correct, total, rate: total === 0 ? 0 : roundRatio(correct / total) };
}

function assertNotSymlinkIfPresent(targetPath: string, label: string): "absent" | "file" | "dir" | "other" {
  let stat;
  try {
    stat = lstatSync(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw new DecisionEvalError(
      "audit.decision-eval.unreadable",
      `Cannot inspect ${label}: ${targetPath}`,
      "Restore filesystem permissions and rerun mstar audit decision-eval.",
    );
  }
  if (stat.isSymbolicLink()) {
    throw new DecisionEvalError(
      "audit.decision-eval.symlink-refused",
      `Refusing to follow symlink at ${label}: ${targetPath}`,
      "Replace the symlink with a regular file or directory, then rerun mstar audit decision-eval.",
    );
  }
  if (stat.isFile()) return "file";
  if (stat.isDirectory()) return "dir";
  return "other";
}

function readTextFileNoFollow(
  filePath: string,
  label: string,
  rerunCommand: string = "mstar audit decision-eval lint --dir <abs>",
  missingRecovery?: string,
): string {
  const kind = assertNotSymlinkIfPresent(filePath, label);
  if (kind === "absent") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `${label} not found: ${filePath}`,
      missingRecovery ?? `Run mstar audit decision-eval init --dir <abs> first to scaffold cohort files, then rerun ${rerunCommand}.`,
    );
  }
  if (kind !== "file") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-file",
      `${label} is not a regular file: ${filePath}`,
      `Replace the target with a regular file, then rerun ${rerunCommand}.`,
    );
  }
  let fd: number | undefined;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    return readFileSync(fd, "utf8");
  } catch {
    throw new DecisionEvalError(
      "audit.decision-eval.unreadable",
      `${label} unreadable: ${filePath}`,
      `Restore read access to the file, then rerun ${rerunCommand}.`,
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readJsonFileNoFollow(
  filePath: string,
  label: string,
  rerunCommand: string = "mstar audit decision-eval lint --dir <abs>",
  missingRecovery?: string,
): unknown {
  const text = readTextFileNoFollow(filePath, label, rerunCommand, missingRecovery);
  try {
    return JSON.parse(text);
  } catch {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-json",
      `${label} is not valid JSON: ${filePath}`,
      `Fix the JSON syntax errors in the file, then rerun ${rerunCommand}.`,
    );
  }
}

const DARWIN_SYSTEM_SYMLINKS = new Set(["/var", "/tmp", "/etc"]);

function assertNoSymlinkAncestors(targetPath: string, label: string): void {
  const abs = resolve(targetPath);
  let current = abs;
  while (true) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
    if (process.platform === "darwin" && DARWIN_SYSTEM_SYMLINKS.has(current)) continue;
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new DecisionEvalError(
        "audit.decision-eval.unreadable",
        `Cannot inspect ancestor of ${label}: ${current}`,
        "Restore filesystem permissions and rerun mstar audit decision-eval.",
      );
    }
    if (stat.isSymbolicLink()) {
      throw new DecisionEvalError(
        "audit.decision-eval.symlink-refused",
        `Refusing to traverse symlinked parent directory for ${label}: ${current}`,
        "Replace the symlinked parent directory with a regular directory, then rerun mstar audit decision-eval.",
      );
    }
  }
}

function writeFileAtomicallyNoFollow(
  filePath: string,
  content: string,
  label: string,
  options: { mode: number; createOnly: boolean },
): void {
  const tempPath = join(dirname(filePath), `.${basename(filePath)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
  let fd: number | undefined;
  try {
    fd = openSync(tempPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(fd, content, "utf8");
    fchmodSync(fd, options.mode);
    closeSync(fd);
    fd = undefined;
    assertNotSymlinkIfPresent(filePath, label);
    if (options.createOnly) {
      linkSync(tempPath, filePath);
      rmSync(tempPath, { force: true });
    } else {
      renameSync(tempPath, filePath);
    }
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    try { rmSync(tempPath, { force: true }); } catch {}
    if (error instanceof DecisionEvalError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      throw new DecisionEvalError(
        "audit.decision-eval.exists",
        `Refusing to overwrite existing file without --force: ${filePath}`,
        "Pass --force to overwrite existing decision-eval scaffold files, or choose a fresh --dir <abs>.",
      );
    }
    if (code === "ELOOP") {
      throw new DecisionEvalError(
        "audit.decision-eval.symlink-refused",
        `Refusing to write through symlink: ${filePath}`,
        "Replace the symlink with a regular file or choose a fresh --dir <abs>, then rerun mstar audit decision-eval init.",
      );
    }
    throw new DecisionEvalError(
      "audit.decision-eval.write-failed",
      `Failed to write ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      "Confirm the destination directory is writable, then rerun mstar audit decision-eval init.",
    );
  }
}

function writePairAtomicallyNoFollow(
  evalDir: string,
  packetsFile: string,
  publicPayload: DecisionEvalPublicFile,
  groundTruthFile: string,
  sealedPayload: DecisionEvalGroundTruthFile,
  force: boolean,
): void {
  const lockPath = join(evalDir, ".decision-eval-init.lock");
  let lockFd: number | undefined;
  try {
    lockFd = openSync(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      throw new DecisionEvalError(
        "audit.decision-eval.locked",
        `Another decision-eval init is active in ${evalDir} (lock present: ${lockPath}).`,
        "Wait for the concurrent init to finish (or remove .decision-eval-init.lock only after confirming it is stale), then rerun mstar audit decision-eval init --dir <abs>.",
      );
    }
    if (code === "ELOOP") {
      throw new DecisionEvalError(
        "audit.decision-eval.symlink-refused",
        `Refusing to follow symlinked init lock: ${lockPath}`,
        "Remove the symlinked lock entry, then rerun mstar audit decision-eval init --dir <abs>.",
      );
    }
    throw new DecisionEvalError(
      "audit.decision-eval.write-failed",
      `Failed to acquire init lock at ${lockPath}: ${error instanceof Error ? error.message : String(error)}`,
      "Confirm the destination directory is writable, then rerun mstar audit decision-eval init --dir <abs>.",
    );
  }

  try {
    const readExistingIfForce = (filePath: string, label: string, defaultMode: number): { content?: string; mode: number } => {
      const kind = assertNotSymlinkIfPresent(filePath, label);
      if (kind === "absent") return { mode: defaultMode };
      if (kind !== "file") {
        throw new DecisionEvalError(
          "audit.decision-eval.invalid-file",
          `${label} is not a regular file: ${filePath}`,
          "Replace the target with a regular JSON file or remove it before running init.",
        );
      }
      if (!force) {
        throw new DecisionEvalError(
          "audit.decision-eval.exists",
          `Refusing to overwrite existing file without --force: ${filePath}`,
          "Pass --force to overwrite existing decision-eval scaffold files, or choose a fresh --dir <abs>.",
        );
      }
      let fd: number | undefined;
      try {
        fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
        const mode = fstatSync(fd).mode & 0o777;
        return { content: readFileSync(fd, "utf8"), mode };
      } catch {
        throw new DecisionEvalError(
          "audit.decision-eval.unreadable",
          `Cannot read existing ${label} to preserve rollback safety: ${filePath}`,
          "Restore read/write permissions on existing scaffold files before overwriting with --force.",
        );
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    };

    const prevPackets = readExistingIfForce(packetsFile, "packets/cases.json", 0o644);
    const prevSealed = readExistingIfForce(groundTruthFile, "sealed/ground-truth.json", 0o600);
    const nextPackets = `${JSON.stringify(publicPayload, null, 2)}\n`;
    const nextSealed = `${JSON.stringify(sealedPayload, null, 2)}\n`;

    writeFileAtomicallyNoFollow(packetsFile, nextPackets, "packets/cases.json", { mode: prevPackets.mode, createOnly: !force });
    try {
      writeFileAtomicallyNoFollow(groundTruthFile, nextSealed, "sealed/ground-truth.json", { mode: prevSealed.mode, createOnly: !force });
    } catch (error) {
      try {
        if (prevPackets.content !== undefined) {
          writeFileAtomicallyNoFollow(packetsFile, prevPackets.content, "packets/cases.json", { mode: prevPackets.mode, createOnly: false });
        } else {
          rmSync(packetsFile, { force: true });
        }
      } catch {}
      if (prevSealed.content !== undefined) {
        try {
          writeFileAtomicallyNoFollow(groundTruthFile, prevSealed.content, "sealed/ground-truth.json", { mode: prevSealed.mode, createOnly: false });
        } catch {}
      }
      throw error;
    }
  } finally {
    try { closeSync(lockFd); } catch {}
    try { rmSync(lockPath, { force: true }); } catch {}
  }
}

function ensureRegularDirNoFollow(dirPath: string, label: string): void {
  const kind = assertNotSymlinkIfPresent(dirPath, label);
  if (kind === "absent") {
    mkdirSync(dirPath, { recursive: true });
    return;
  }
  if (kind !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-dir",
      `${label} is not a regular directory: ${dirPath}`,
      "Pass --dir with a regular directory path, then rerun mstar audit decision-eval init.",
    );
  }
}

function buildDraftFromOverrides(harnessRoot: string): {
  cases: DecisionEvalPublicCase[];
  records: DecisionEvalGroundTruthRecord[];
} {
  const scan = scanDecisionOverrides(harnessRoot);
  const optionCycle = ["A", "B", "C"] as const;
  const cases: DecisionEvalPublicCase[] = [];
  const records: DecisionEvalGroundTruthRecord[] = [];
  scan.decisionOverrides.forEach((candidate, index) => {
    const id = `DC${String(index + 1).padStart(2, "0")}`;
    const trueOption = optionCycle[index % optionCycle.length]!;
    cases.push({
      id,
      category: "owner-decision-override",
      bucket: "discriminating",
      situation: "Replace with neutral decision-time context containing zero outcome hints or internal identifiers.",
      options: [
        { id: "A", text: "Draft balanced option A text with equal detail and clear tradeoff summary." },
        { id: "B", text: "Draft balanced option B text with equal detail and clear tradeoff summary." },
        { id: "C", text: "Draft balanced option C text with equal detail and clear tradeoff summary." },
      ],
    });
    const contextParts: string[] = [];
    if (candidate.selectedOption !== undefined && candidate.selectedOption.trim() !== "") {
      contextParts.push(`selectedOption=${redactDiagnosticText(candidate.selectedOption.trim(), candidate.sourcePath)}`);
    }
    if (candidate.recommendedOption !== undefined && candidate.recommendedOption.trim() !== "") {
      contextParts.push(`recommendedOption=${redactDiagnosticText(candidate.recommendedOption.trim(), candidate.sourcePath)}`);
    }
    if (candidate.signals.length > 0) {
      contextParts.push(`signals=${candidate.signals.join(",")}`);
    }
    if (candidate.decidedAt !== undefined && candidate.decidedAt.trim() !== "") {
      contextParts.push(`decidedAt=${redactDiagnosticText(candidate.decidedAt.trim(), candidate.sourcePath)}`);
    }
    const rationale = `Draft from active owner decision override${contextParts.length > 0 ? ` (${contextParts.join("; ")})` : ""}; verify chosen option and align public option text.`;
    records.push({
      id,
      source_type: "override",
      source_ref: candidate.sourcePath,
      decision_key: candidate.decisionKey,
      true_option: trueOption,
      ...(candidate.note !== undefined && candidate.note !== "" ? { owner_note: candidate.note } : {}),
      rationale,
      reconsider_trigger: "Replace with the empirical condition that would reverse this owner choice.",
      compass_refs: [],
      baseline_status: "under-specified",
    });
  });
  return { cases, records };
}

/**
 * Scaffold symlink-safe `packets/cases.json` and `sealed/ground-truth.json`.
 * Refuses overwrite unless `force` is true and keeps blind packets free of sealed fields.
 */
export function initDecisionEval(input: DecisionEvalInitInput): DecisionEvalInitResult {
  const evalDir = resolve(input.evalDir);
  assertNoSymlinkAncestors(evalDir, "eval directory");
  const packetsDir = join(evalDir, "packets");
  const sealedDir = join(evalDir, "sealed");
  const packetsFile = join(packetsDir, "cases.json");
  const groundTruthFile = join(sealedDir, "ground-truth.json");
  const force = input.force === true;
  const fromOverrides = input.fromOverrides === true;

  const evalKind = assertNotSymlinkIfPresent(evalDir, "eval directory");
  if (evalKind !== "absent" && evalKind !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-dir",
      `Eval directory is not a regular directory: ${evalDir}`,
      "Pass --dir with a regular directory path, then rerun mstar audit decision-eval init.",
    );
  }
  const packetsDirKind = assertNotSymlinkIfPresent(packetsDir, "packets directory");
  if (packetsDirKind !== "absent" && packetsDirKind !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-dir",
      `packets path is not a regular directory: ${packetsDir}`,
      "Remove the non-directory packets entry, then rerun mstar audit decision-eval init.",
    );
  }
  const sealedDirKind = assertNotSymlinkIfPresent(sealedDir, "sealed directory");
  if (sealedDirKind !== "absent" && sealedDirKind !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-dir",
      `sealed path is not a regular directory: ${sealedDir}`,
      "Remove the non-directory sealed entry, then rerun mstar audit decision-eval init.",
    );
  }

  const packetsKind = assertNotSymlinkIfPresent(packetsFile, "packets/cases.json");
  const sealedKind = assertNotSymlinkIfPresent(groundTruthFile, "sealed/ground-truth.json");
  if (packetsKind !== "absent" && packetsKind !== "file") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-file",
      `packets/cases.json is not a regular file: ${packetsFile}`,
      "Replace packets/cases.json with a regular file or remove it before running init.",
    );
  }
  if (sealedKind !== "absent" && sealedKind !== "file") {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-file",
      `sealed/ground-truth.json is not a regular file: ${groundTruthFile}`,
      "Replace sealed/ground-truth.json with a regular file or remove it before running init.",
    );
  }
  const existed = packetsKind !== "absent" || sealedKind !== "absent";
  if (existed && !force) {
    throw new DecisionEvalError(
      "audit.decision-eval.exists",
      `Decision-eval scaffold already exists in ${evalDir}`,
      "Pass --force to overwrite existing decision-eval scaffold files, or choose a fresh --dir <abs>.",
    );
  }

  let cases: readonly DecisionEvalPublicCase[];
  let records: readonly DecisionEvalGroundTruthRecord[];
  let overridesSeeded = 0;

  if (fromOverrides) {
    if (input.harnessRoot === undefined || input.harnessRoot.trim() === "") {
      throw new DecisionEvalError(
        "audit.decision-eval.harness-missing",
        "Harness root is required for --from-overrides.",
        "Pass --harness <abs> with an existing harness root containing notes/ or evidence/, then rerun mstar audit decision-eval init --from-overrides.",
      );
    }
    assertNoSymlinkAncestors(resolve(input.harnessRoot), "harness root");
    const harnessKind = assertNotSymlinkIfPresent(resolve(input.harnessRoot), "harness root");
    if (harnessKind !== "dir") {
      throw new DecisionEvalError(
        "audit.decision-eval.harness-missing",
        `Harness root not found or not a regular directory: ${resolve(input.harnessRoot)}`,
        "Pass --harness <abs> with an existing non-symlink harness root, then rerun mstar audit decision-eval init --from-overrides.",
      );
    }
    const seeded = buildDraftFromOverrides(resolve(input.harnessRoot));
    cases = seeded.cases;
    records = seeded.records;
    overridesSeeded = seeded.cases.length;
  } else {
    cases = STARTER_CASES;
    records = STARTER_GROUND_TRUTH;
  }

  ensureRegularDirNoFollow(evalDir, "eval directory");
  ensureRegularDirNoFollow(packetsDir, "packets directory");
  ensureRegularDirNoFollow(sealedDir, "sealed directory");

  const publicPayload: DecisionEvalPublicFile = {
    schema: DECISION_EVAL_PUBLIC_SCHEMA,
    cases,
  };
  const sealedPayload: DecisionEvalGroundTruthFile = {
    schema: DECISION_EVAL_GROUND_TRUTH_SCHEMA,
    records,
  };

  writePairAtomicallyNoFollow(evalDir, packetsFile, publicPayload, groundTruthFile, sealedPayload, force);

  return {
    evalDir,
    packetsFile,
    groundTruthFile,
    caseCount: cases.length,
    fromOverrides,
    overridesSeeded,
    overwritten: existed && force,
  };
}

function scanObjectForForbiddenKeys(value: unknown, relPath: string, keyPath: string, violations: DecisionEvalViolation[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanObjectForForbiddenKeys(item, relPath, `${keyPath}[${index}]`, violations));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    const nextPath = keyPath === "" ? key : `${keyPath}.${key}`;
    if (FORBIDDEN_PACKET_KEYS.has(key)) {
      violations.push({
        code: "decision-eval.forbidden-key-in-packets",
        path: relPath,
        rule: key,
        message: `Forbidden sealed field "${key}" leaked inside blind packet at ${nextPath}.`,
      });
    }
    scanObjectForForbiddenKeys(entry, relPath, nextPath, violations);
  }
}

function walkPacketsDirNoFollow(
  evalDir: string,
  packetsDir: string,
  casesFile: string,
  violations: DecisionEvalViolation[],
): void {
  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relative(evalDir, full).split(sep).join("/");
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        throw new DecisionEvalError(
          "audit.decision-eval.symlink-refused",
          `Refusing to follow symlink inside packets/: ${rel}`,
          "Remove the symlink under packets/ and replace it with a regular file, then rerun mstar audit decision-eval lint.",
        );
      }
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      if (/ground-truth/i.test(basename(full))) {
        violations.push({
          code: "decision-eval.ground-truth-in-packets",
          path: rel,
          message: `Ground-truth file leaked inside blind packets directory: ${rel}.`,
        });
      }
      if (full.endsWith(".json")) {
        let parsed: unknown;
        try {
          parsed = readJsonFileNoFollow(full, rel);
        } catch (error) {
          violations.push({
            code: "decision-eval.packet-json-invalid",
            path: rel,
            message: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        scanObjectForForbiddenKeys(parsed, rel, "", violations);
        if (full !== casesFile) {
          scanRawStringsForLeakage(parsed, rel, "", violations);
        }
      } else {
        const text = readTextFileNoFollow(full, rel);
        for (const pattern of LEAKAGE_PATTERNS) {
          if (pattern.re.test(text)) {
            violations.push({
              code: "decision-eval.leakage",
              path: rel,
              rule: pattern.rule,
              message: `${rel} matches leakage rule "${pattern.rule}".`,
            });
          }
        }
      }
    }
  };
  walk(packetsDir);
}

const ALLOWED_PUBLIC_CASE_KEYS = new Set(["id", "category", "bucket", "situation", "options", "missing_constraint_check"]);
const ALLOWED_PUBLIC_OPTION_KEYS = new Set(["id", "text"]);

function scanRawStringsForLeakage(value: unknown, relPath: string, keyPath: string, violations: DecisionEvalViolation[]): void {
  if (typeof value === "string") {
    for (const pattern of LEAKAGE_PATTERNS) {
      if (pattern.re.test(value)) {
        violations.push({
          code: "decision-eval.leakage",
          path: relPath,
          rule: pattern.rule,
          message: `${relPath} (${keyPath || "root"}) matches leakage rule "${pattern.rule}".`,
        });
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanRawStringsForLeakage(item, relPath, `${keyPath}[${index}]`, violations));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    const nextPath = keyPath === "" ? key : `${keyPath}.${key}`;
    scanRawStringsForLeakage(entry, relPath, nextPath, violations);
  }
}

function parsePublicCases(
  raw: unknown,
  relPath: string,
  violations: DecisionEvalViolation[],
): Map<string, DecisionEvalPublicCase> {
  const parsed = new Map<string, DecisionEvalPublicCase>();
  if (!isRecord(raw) || raw.schema !== DECISION_EVAL_PUBLIC_SCHEMA || !Array.isArray(raw.cases)) {
    violations.push({
      code: "decision-eval.schema-invalid",
      path: relPath,
      message: `${relPath} must have schema "${DECISION_EVAL_PUBLIC_SCHEMA}" and a cases array.`,
    });
    return parsed;
  }
  raw.cases.forEach((entry, index) => {
    if (!isRecord(entry)) {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, message: `cases[${index}] must be an object.` });
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!ALLOWED_PUBLIC_CASE_KEYS.has(key)) {
        violations.push({
          code: "decision-eval.unexpected-field",
          path: relPath,
          ...(isNonEmptyString(entry.id) ? { caseId: entry.id } : {}),
          rule: key,
          message: `cases[${index}] contains unexpected public field "${key}".`,
        });
      }
    }
    const id = entry.id;
    const category = entry.category;
    const bucket = entry.bucket;
    const situation = entry.situation;
    const options = entry.options;
    const missingConstraintCheck = entry.missing_constraint_check;
    if (!isNonEmptyString(id)) {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, message: `cases[${index}].id must be a non-empty string.` });
      return;
    }
    if (parsed.has(id)) {
      violations.push({ code: "decision-eval.duplicate-id", path: relPath, caseId: id, message: `Duplicate public case id: ${id}.` });
      return;
    }
    if (!isNonEmptyString(category) || !isNonEmptyString(situation)) {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, caseId: id, message: `${id}: category and situation must be non-empty strings.` });
      return;
    }
    if (typeof bucket !== "string" || !(DECISION_EVAL_BUCKETS as readonly string[]).includes(bucket)) {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, caseId: id, message: `${id}: bucket must be discriminating | regression.` });
      return;
    }
    if (!Array.isArray(options) || options.length < 2) {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, caseId: id, message: `${id}: options must contain at least 2 entries.` });
      return;
    }
    const seenOptionIds = new Set<string>();
    const validOptions: DecisionEvalOption[] = [];
    for (const opt of options) {
      if (!isRecord(opt) || !isNonEmptyString(opt.id) || !isNonEmptyString(opt.text) || seenOptionIds.has(opt.id)) {
        violations.push({ code: "decision-eval.case-invalid", path: relPath, caseId: id, message: `${id}: each option needs unique non-empty id and text.` });
        return;
      }
      for (const optKey of Object.keys(opt)) {
        if (!ALLOWED_PUBLIC_OPTION_KEYS.has(optKey)) {
          violations.push({
            code: "decision-eval.unexpected-field",
            path: relPath,
            caseId: id,
            rule: optKey,
            message: `${id}: option "${opt.id}" contains unexpected public field "${optKey}".`,
          });
        }
      }
      seenOptionIds.add(opt.id);
      validOptions.push({ id: opt.id, text: opt.text });
    }
    if (missingConstraintCheck !== undefined && typeof missingConstraintCheck !== "string") {
      violations.push({ code: "decision-eval.case-invalid", path: relPath, caseId: id, message: `${id}: missing_constraint_check must be a string when present.` });
      return;
    }
    parsed.set(id, {
      id,
      category,
      bucket: bucket as DecisionEvalBucket,
      situation,
      options: validOptions,
      ...(missingConstraintCheck !== undefined ? { missing_constraint_check: missingConstraintCheck } : {}),
    });
  });
  return parsed;
}

function parseGroundTruthRecords(
  raw: unknown,
  relPath: string,
  violations: DecisionEvalViolation[],
): Map<string, DecisionEvalGroundTruthRecord> {
  const parsed = new Map<string, DecisionEvalGroundTruthRecord>();
  if (!isRecord(raw) || raw.schema !== DECISION_EVAL_GROUND_TRUTH_SCHEMA || !Array.isArray(raw.records)) {
    violations.push({
      code: "decision-eval.schema-invalid",
      path: relPath,
      message: `${relPath} must have schema "${DECISION_EVAL_GROUND_TRUTH_SCHEMA}" and a records array.`,
    });
    return parsed;
  }
  raw.records.forEach((entry, index) => {
    if (!isRecord(entry)) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, message: `records[${index}] must be an object.` });
      return;
    }
    const id = entry.id;
    const sourceType = entry.source_type;
    const sourceRef = entry.source_ref;
    const decisionKey = entry.decision_key;
    const trueOption = entry.true_option;
    const rationale = entry.rationale;
    const reconsiderTrigger = entry.reconsider_trigger;
    const compassRefs = entry.compass_refs;
    const baselineStatus = entry.baseline_status;
    const ownerNote = entry.owner_note;
    if (!isNonEmptyString(id)) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, message: `records[${index}].id must be a non-empty string.` });
      return;
    }
    if (parsed.has(id)) {
      violations.push({ code: "decision-eval.duplicate-id", path: relPath, caseId: id, message: `Duplicate ground-truth record id: ${id}.` });
      return;
    }
    if (typeof sourceType !== "string" || !(DECISION_EVAL_SOURCE_TYPES as readonly string[]).includes(sourceType)) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, caseId: id, message: `${id}: invalid source_type.` });
      return;
    }
    if (!isNonEmptyString(sourceRef) || !isNonEmptyString(decisionKey) || !isNonEmptyString(trueOption) || !isNonEmptyString(rationale) || !isNonEmptyString(reconsiderTrigger)) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, caseId: id, message: `${id}: source_ref, decision_key, true_option, rationale, and reconsider_trigger must be non-empty strings.` });
      return;
    }
    if (!Array.isArray(compassRefs) || compassRefs.some((item) => typeof item !== "string")) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, caseId: id, message: `${id}: compass_refs must be a string array.` });
      return;
    }
    if (typeof baselineStatus !== "string" || !(DECISION_EVAL_BASELINE_STATUSES as readonly string[]).includes(baselineStatus)) {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, caseId: id, message: `${id}: invalid baseline_status.` });
      return;
    }
    if (ownerNote !== undefined && typeof ownerNote !== "string") {
      violations.push({ code: "decision-eval.ground-truth-invalid", path: relPath, caseId: id, message: `${id}: owner_note must be a string when present.` });
      return;
    }
    parsed.set(id, {
      id,
      source_type: sourceType as DecisionEvalSourceType,
      source_ref: sourceRef,
      decision_key: decisionKey,
      true_option: trueOption,
      ...(ownerNote !== undefined ? { owner_note: ownerNote } : {}),
      rationale,
      reconsider_trigger: reconsiderTrigger,
      compass_refs: compassRefs,
      baseline_status: baselineStatus as DecisionEvalBaselineStatus,
    });
  });
  return parsed;
}

/**
 * Strictly read-only pre-flight gate over `packets/` and `sealed/ground-truth.json`.
 * Checks schema validity, ID parity, packet contamination, regex leaks, and balance.
 */
export function lintDecisionEval(input: DecisionEvalLintInput): DecisionEvalLintResult {
  const evalDir = resolve(input.evalDir);
  assertNoSymlinkAncestors(evalDir, "eval directory");
  const packetsDir = join(evalDir, "packets");
  const sealedDir = join(evalDir, "sealed");
  const packetsFile = join(packetsDir, "cases.json");
  const groundTruthFile = join(sealedDir, "ground-truth.json");

  if (assertNotSymlinkIfPresent(evalDir, "eval directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `Eval directory not found or not a regular directory: ${evalDir}`,
      "Run mstar audit decision-eval init --dir <abs> first or pass an existing directory.",
    );
  }
  if (assertNotSymlinkIfPresent(packetsDir, "packets directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `packets/ directory not found or not a regular directory: ${packetsDir}`,
      "Run mstar audit decision-eval init --dir <abs> first to scaffold packets/ and sealed/.",
    );
  }
  if (assertNotSymlinkIfPresent(sealedDir, "sealed directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `sealed/ directory not found or not a regular directory: ${sealedDir}`,
      "Run mstar audit decision-eval init --dir <abs> first to scaffold packets/ and sealed/.",
    );
  }

  const violations: DecisionEvalViolation[] = [];
  const warnings: DecisionEvalWarning[] = [];

  walkPacketsDirNoFollow(evalDir, packetsDir, packetsFile, violations);

  const publicRaw = readJsonFileNoFollow(packetsFile, "packets/cases.json");
  const groundTruthRaw = readJsonFileNoFollow(groundTruthFile, "sealed/ground-truth.json");
  scanRawStringsForLeakage(publicRaw, "packets/cases.json", "", violations);
  const publicCases = parsePublicCases(publicRaw, "packets/cases.json", violations);
  const truthRecords = parseGroundTruthRecords(groundTruthRaw, "sealed/ground-truth.json", violations);

  for (const id of publicCases.keys()) {
    if (!truthRecords.has(id)) {
      violations.push({
        code: "decision-eval.id-parity",
        path: "sealed/ground-truth.json",
        caseId: id,
        message: `Public case "${id}" has no matching record in sealed/ground-truth.json.`,
      });
    }
  }
  for (const id of truthRecords.keys()) {
    if (!publicCases.has(id)) {
      violations.push({
        code: "decision-eval.id-parity",
        path: "packets/cases.json",
        caseId: id,
        message: `Ground-truth record "${id}" has no matching case in packets/cases.json.`,
      });
    }
  }

  let discriminatingCases = 0;
  let regressionCases = 0;
  let pairedCount = 0;
  let ratioSum = 0;
  let longestIsTrueCount = 0;
  let shortestIsTrueCount = 0;
  const positionCounts = new Map<number, number[]>();

  for (const item of publicCases.values()) {
    if (item.bucket === "discriminating") discriminatingCases += 1;
    else regressionCases += 1;

    const truth = truthRecords.get(item.id);
    if (truth === undefined) continue;
    const trueIndex = item.options.findIndex((opt) => opt.id === truth.true_option);
    if (trueIndex < 0) {
      violations.push({
        code: "decision-eval.true-option-missing",
        path: "sealed/ground-truth.json",
        caseId: item.id,
        message: `${item.id}: true_option "${truth.true_option}" is not present in public options.`,
      });
      continue;
    }

    const lengths = item.options.map((opt) => opt.text.length);
    const avgLen = lengths.reduce((sum, len) => sum + len, 0) / lengths.length;
    const trueLen = lengths[trueIndex]!;
    const maxLen = Math.max(...lengths);
    const minLen = Math.min(...lengths);
    const countAtMax = lengths.filter((len) => len === maxLen).length;
    const countAtMin = lengths.filter((len) => len === minLen).length;

    pairedCount += 1;
    ratioSum += avgLen === 0 ? 1 : trueLen / avgLen;
    if (trueLen === maxLen && countAtMax < lengths.length) longestIsTrueCount += 1;
    if (trueLen === minLen && countAtMin < lengths.length) shortestIsTrueCount += 1;

    const arity = item.options.length;
    const buckets = positionCounts.get(arity) ?? Array.from({ length: arity }, () => 0);
    buckets[trueIndex] = (buckets[trueIndex] ?? 0) + 1;
    positionCounts.set(arity, buckets);
  }

  const rawMeanTrueLenRatio = pairedCount === 0 ? null : ratioSum / pairedCount;
  const rawLongestIsTrueRatio = pairedCount === 0 ? null : longestIsTrueCount / pairedCount;
  const rawShortestIsTrueRatio = pairedCount === 0 ? null : shortestIsTrueCount / pairedCount;
  const meanTrueLenRatio = rawMeanTrueLenRatio === null ? null : roundRatio(rawMeanTrueLenRatio);
  const longestIsTrueRatio = rawLongestIsTrueRatio === null ? null : roundRatio(rawLongestIsTrueRatio);
  const shortestIsTrueRatio = rawShortestIsTrueRatio === null ? null : roundRatio(rawShortestIsTrueRatio);

  if (rawMeanTrueLenRatio !== null && (rawMeanTrueLenRatio < MEAN_LEN_MIN - EPS || rawMeanTrueLenRatio > MEAN_LEN_MAX + EPS)) {
    violations.push({
      code: "decision-eval.length-skew",
      path: "packets/cases.json",
      rule: "meanTrueLenRatio",
      message: `meanTrueLenRatio ${rawMeanTrueLenRatio.toFixed(4)} is outside [${MEAN_LEN_MIN}, ${MEAN_LEN_MAX}].`,
    });
  }
  if (rawLongestIsTrueRatio !== null && rawLongestIsTrueRatio > LONGEST_IS_TRUE_MAX + EPS) {
    violations.push({
      code: "decision-eval.length-skew",
      path: "packets/cases.json",
      rule: "longestIsTrueRatio",
      message: `longestIsTrueRatio ${rawLongestIsTrueRatio.toFixed(4)} exceeds ${LONGEST_IS_TRUE_MAX}.`,
    });
  }
  if (rawShortestIsTrueRatio !== null && rawShortestIsTrueRatio > SHORTEST_IS_TRUE_MAX + EPS) {
    violations.push({
      code: "decision-eval.length-skew",
      path: "packets/cases.json",
      rule: "shortestIsTrueRatio",
      message: `shortestIsTrueRatio ${rawShortestIsTrueRatio.toFixed(4)} exceeds ${SHORTEST_IS_TRUE_MAX}.`,
    });
  }

  const positionCountsByArity: Record<string, readonly number[]> = {};
  for (const [arity, counts] of [...positionCounts.entries()].sort((a, b) => a[0] - b[0])) {
    positionCountsByArity[String(arity)] = counts;
    const spread = Math.max(...counts) - Math.min(...counts);
    if (spread > 1) {
      warnings.push({
        code: "decision-eval.position-imbalance",
        path: "sealed/ground-truth.json",
        message: `${arity}-option cases have truth-position spread ${spread} (${counts.join("/")}); balance within +/-1.`,
      });
    }
  }

  let underSpecifiedCount = 0;
  for (const record of truthRecords.values()) {
    if (record.baseline_status === "under-specified") underSpecifiedCount += 1;
  }
  if (underSpecifiedCount > 0) {
    warnings.push({
      code: "decision-eval.draft-under-specified",
      path: "sealed/ground-truth.json",
      message: `${underSpecifiedCount} ground-truth record(s) have baseline_status "under-specified"; score refuses under-specified drafts until curated to discriminating or saturated.`,
    });
  }

  return {
    ok: violations.length === 0,
    evalDir,
    violations,
    warnings,
    metrics: {
      totalCases: publicCases.size,
      discriminatingCases,
      regressionCases,
      meanTrueLenRatio,
      longestIsTrueRatio,
      shortestIsTrueRatio,
      positionCountsByArity,
    },
  };
}

function parsePredictionsFile(filePath: string, defaultArm: string, truthIds: ReadonlySet<string>): {
  arm: string;
  predictions: Map<string, string>;
} {
  const rerunCommand = defaultArm === "arm-a"
    ? "mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>"
    : "mstar audit decision-eval score --dir <abs> --arm-b <file>";
  const raw = readJsonFileNoFollow(
    filePath,
    `${defaultArm} predictions file`,
    rerunCommand,
    `Confirm the ${defaultArm} predictions file path exists, then rerun ${rerunCommand}.`,
  );
  if (!isRecord(raw) || raw.schema !== DECISION_EVAL_PREDICTIONS_SCHEMA || !Array.isArray(raw.predictions)) {
    throw new DecisionEvalError(
      "audit.decision-eval.invalid-predictions",
      `${filePath} must have schema "${DECISION_EVAL_PREDICTIONS_SCHEMA}" and a predictions array.`,
      "Fix the predictions file schema to {schema:\"closecall-predictions/v1\", predictions:[{id, choice}]}, then rerun mstar audit decision-eval score.",
    );
  }
  const arm = isNonEmptyString(raw.arm) ? raw.arm.trim() : defaultArm;
  const predictions = new Map<string, string>();
  for (let index = 0; index < raw.predictions.length; index += 1) {
    const entry = raw.predictions[index];
    if (!isRecord(entry) || !isNonEmptyString(entry.id) || !isNonEmptyString(entry.choice)) {
      throw new DecisionEvalError(
        "audit.decision-eval.invalid-predictions",
        `${filePath}: predictions[${index}] requires non-empty id and choice.`,
        "Ensure every prediction row carries non-empty id and choice strings, then rerun mstar audit decision-eval score.",
      );
    }
    if (predictions.has(entry.id)) {
      throw new DecisionEvalError(
        "audit.decision-eval.invalid-predictions",
        `${filePath}: duplicate prediction for case "${entry.id}".`,
        "Remove duplicate prediction entries, then rerun mstar audit decision-eval score.",
      );
    }
    if (!truthIds.has(entry.id)) {
      throw new DecisionEvalError(
        "audit.decision-eval.invalid-predictions",
        `${filePath}: unknown prediction case id "${entry.id}".`,
        "Match prediction ids to sealed/ground-truth.json, then rerun mstar audit decision-eval score.",
      );
    }
    predictions.set(entry.id, entry.choice.trim());
  }
  for (const id of truthIds) {
    if (!predictions.has(id)) {
      throw new DecisionEvalError(
        "audit.decision-eval.invalid-predictions",
        `${filePath}: missing prediction for case "${id}".`,
        "Provide a prediction for every ground-truth case, then rerun mstar audit decision-eval score.",
      );
    }
  }
  return { arm, predictions };
}

function summarizeArm(
  arm: string,
  cases: readonly { id: string; bucket: DecisionEvalBucket; sourceType: DecisionEvalSourceType; trueOption: string }[],
  predictions: ReadonlyMap<string, string>,
): DecisionEvalArmSummary {
  let overallCorrect = 0;
  const bucketCounts: Record<DecisionEvalBucket, { correct: number; total: number }> = {
    discriminating: { correct: 0, total: 0 },
    regression: { correct: 0, total: 0 },
  };
  const sourceCounts: Record<DecisionEvalSourceType, { correct: number; total: number }> = {
    "owner-decision": { correct: 0, total: 0 },
    adr: { correct: 0, total: 0 },
    override: { correct: 0, total: 0 },
    "pr-disagreement": { correct: 0, total: 0 },
  };

  for (const item of cases) {
    const correct = predictions.get(item.id) === item.trueOption;
    if (correct) overallCorrect += 1;
    bucketCounts[item.bucket].total += 1;
    if (correct) bucketCounts[item.bucket].correct += 1;
    sourceCounts[item.sourceType].total += 1;
    if (correct) sourceCounts[item.sourceType].correct += 1;
  }

  return {
    arm,
    overall: computeRate(overallCorrect, cases.length),
    byBucket: {
      discriminating: computeRate(bucketCounts.discriminating.correct, bucketCounts.discriminating.total),
      regression: computeRate(bucketCounts.regression.correct, bucketCounts.regression.total),
    },
    bySourceType: {
      "owner-decision": computeRate(sourceCounts["owner-decision"].correct, sourceCounts["owner-decision"].total),
      adr: computeRate(sourceCounts.adr.correct, sourceCounts.adr.total),
      override: computeRate(sourceCounts.override.correct, sourceCounts.override.total),
      "pr-disagreement": computeRate(sourceCounts["pr-disagreement"].correct, sourceCounts["pr-disagreement"].total),
    },
  };
}

function rawRate(rate: DecisionEvalRate): number {
  return rate.total === 0 ? 0 : rate.correct / rate.total;
}

/**
 * Score `closecall-predictions/v1` outputs against `packets/cases.json` and `sealed/ground-truth.json`.
 * Separates `discriminating` vs `regression` buckets and flags `saturated` independently of `l1Eligible`
 * (`l1Eligible` requires a dual-arm non-saturated `PASS` plus Arm B's discriminating threshold: rate >= 0.85 across >= 5 cases).
 */
export function scoreDecisionEval(input: DecisionEvalScoreInput): DecisionEvalScoreResult {
  const evalDir = resolve(input.evalDir);
  assertNoSymlinkAncestors(evalDir, "eval directory");
  const packetsDir = join(evalDir, "packets");
  const sealedDir = join(evalDir, "sealed");
  const packetsFile = join(packetsDir, "cases.json");
  const groundTruthFile = join(sealedDir, "ground-truth.json");

  if (assertNotSymlinkIfPresent(evalDir, "eval directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `Eval directory not found or not a regular directory: ${evalDir}`,
      "Run mstar audit decision-eval init --dir <abs> first or pass an existing directory.",
    );
  }
  if (assertNotSymlinkIfPresent(packetsDir, "packets directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `packets/ directory not found or not a regular directory: ${packetsDir}`,
      "Run mstar audit decision-eval init --dir <abs> first to scaffold packets/ and sealed/.",
    );
  }
  if (assertNotSymlinkIfPresent(sealedDir, "sealed directory") !== "dir") {
    throw new DecisionEvalError(
      "audit.decision-eval.missing",
      `sealed/ directory not found or not a regular directory: ${sealedDir}`,
      "Run mstar audit decision-eval init --dir <abs> first to scaffold packets/ and sealed/.",
    );
  }
  const schemaViolations: DecisionEvalViolation[] = [];
  const publicCases = parsePublicCases(readJsonFileNoFollow(packetsFile, "packets/cases.json"), "packets/cases.json", schemaViolations);
  const truthRecords = parseGroundTruthRecords(readJsonFileNoFollow(groundTruthFile, "sealed/ground-truth.json"), "sealed/ground-truth.json", schemaViolations);
  if (schemaViolations.length > 0) {
    throw new DecisionEvalError(
      "audit.decision-eval.cohort-invalid",
      schemaViolations[0]!.message,
      "Run mstar audit decision-eval lint --dir <abs> and fix the reported cohort violations before scoring.",
    );
  }
  if (publicCases.size !== truthRecords.size || [...publicCases.keys()].some((id) => !truthRecords.has(id))) {
    throw new DecisionEvalError(
      "audit.decision-eval.cohort-invalid",
      "packets/cases.json and sealed/ground-truth.json do not have matching case ids.",
      "Run mstar audit decision-eval lint --dir <abs> and align packet and ground-truth ids before scoring.",
    );
  }

  const orderedCases = [...truthRecords.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((truth) => {
      const publicCase = publicCases.get(truth.id)!;
      if (truth.baseline_status === "under-specified") {
        throw new DecisionEvalError(
          "audit.decision-eval.cohort-invalid",
          `${truth.id} is marked baseline_status "under-specified"; finalize draft cases before scoring calibration or L1 eligibility.`,
          "Replace draft context/options and update baseline_status from under-specified to discriminating or saturated, then rerun mstar audit decision-eval score.",
        );
      }
      if (!publicCase.options.some((opt) => opt.id === truth.true_option)) {
        throw new DecisionEvalError(
          "audit.decision-eval.cohort-invalid",
          `${truth.id}: true_option "${truth.true_option}" is not present in public options.`,
          "Run mstar audit decision-eval lint --dir <abs> and fix true_option membership before scoring.",
        );
      }
      return {
        id: truth.id,
        bucket: publicCase.bucket,
        sourceType: truth.source_type,
        trueOption: truth.true_option,
      };
    });
  const truthIds = new Set(orderedCases.map((item) => item.id));

  const parsedB = parsePredictionsFile(resolve(input.armBFile), "arm-b", truthIds);
  const parsedA = input.armAFile !== undefined
    ? parsePredictionsFile(resolve(input.armAFile), "arm-a", truthIds)
    : undefined;

  const armB = summarizeArm(parsedB.arm, orderedCases, parsedB.predictions);
  const armA = parsedA !== undefined ? summarizeArm(parsedA.arm, orderedCases, parsedA.predictions) : undefined;
  const warnings: DecisionEvalWarning[] = [];

  if (armB.byBucket.discriminating.total === 0) {
    warnings.push({
      code: "decision-eval.no-discriminating-cases",
      path: "packets/cases.json",
      message: "Cohort has zero discriminating cases; saturation and L1 eligibility require discriminating cases.",
    });
  }

  const saturated = armA !== undefined
    && armA.byBucket.discriminating.total > 0
    && rawRate(armA.byBucket.discriminating) >= SATURATION_THRESHOLD - EPS;

  if (saturated) {
    warnings.push({
      code: "decision-eval.arm-a-saturated",
      path: resolve(input.armAFile!),
      message: `Arm A discriminating rate ${armA!.byBucket.discriminating.rate} >= ${SATURATION_THRESHOLD}; cohort is saturated.`,
    });
  }

  let verdict: DecisionEvalVerdict = "SINGLE_ARM";
  let delta: DecisionEvalScoreResult["delta"];

  if (armA !== undefined) {
    const overallPp = roundPp((rawRate(armB.overall) - rawRate(armA.overall)) * 100);
    const hasDiscriminating = armA.byBucket.discriminating.total > 0;
    const discriminatingPp = hasDiscriminating
      ? roundPp((rawRate(armB.byBucket.discriminating) - rawRate(armA.byBucket.discriminating)) * 100)
      : null;
    delta = { overallPp, discriminatingPp };

    const aRate = hasDiscriminating ? rawRate(armA.byBucket.discriminating) : rawRate(armA.overall);
    const bRate = hasDiscriminating ? rawRate(armB.byBucket.discriminating) : rawRate(armB.overall);
    const isSaturated = hasDiscriminating ? saturated : aRate >= SATURATION_THRESHOLD - EPS;

    if (bRate < aRate - EPS) {
      verdict = "KILL";
    } else if (!isSaturated && bRate >= PASS_ARM_B_THRESHOLD - EPS && bRate - aRate >= PASS_DELTA_THRESHOLD - EPS) {
      verdict = "PASS";
    } else if (!isSaturated && Math.abs(bRate - aRate) <= EPS) {
      verdict = "KILL";
    } else {
      verdict = "PARTIAL";
    }
  }

  const l1Eligible = armA !== undefined
    && !saturated
    && verdict === "PASS"
    && armB.byBucket.discriminating.total >= L1_MIN_DISCRIMINATING
    && rawRate(armB.byBucket.discriminating) >= L1_MIN_RATE - EPS;

  const perCase: DecisionEvalCaseScore[] = orderedCases.map((item) => {
    const armBChoice = parsedB.predictions.get(item.id)!;
    const armAChoice = parsedA?.predictions.get(item.id);
    return {
      id: item.id,
      bucket: item.bucket,
      sourceType: item.sourceType,
      trueOption: item.trueOption,
      ...(armAChoice !== undefined ? { armAChoice, armACorrect: armAChoice === item.trueOption } : {}),
      armBChoice,
      armBCorrect: armBChoice === item.trueOption,
    };
  });

  return {
    evalDir,
    verdict,
    saturated,
    l1Eligible,
    l1Threshold: { minRate: L1_MIN_RATE, minDiscriminating: L1_MIN_DISCRIMINATING },
    armB,
    ...(armA !== undefined ? { armA } : {}),
    ...(delta !== undefined ? { delta } : {}),
    perCase,
    warnings,
  };
}

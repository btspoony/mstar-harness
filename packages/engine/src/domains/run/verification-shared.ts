import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fencedCodeTracker } from "../../kernel/document-frontmatter.js";
import { type FileLockOwner, withFileLockSync } from "../../kernel/file-lock.js";
import { gitOutput } from "../../kernel/git-probe.js";
import { assertSafePathComponent } from "../../kernel/path.js";
import { redactDiagnosticText } from "../../kernel/redaction.js";

export const VERIFICATION_VERDICTS = [
  "on-track",
  "impl-drift",
  "prototype-drift",
  "goal-or-assumption-break",
  "evidence-missing",
] as const;
export type VerificationVerdict = (typeof VERIFICATION_VERDICTS)[number];

export const MEMO_DISPOSITIONS = [
  "fixed-and-reverified",
  "plan-reopened",
  "owner-waived",
] as const;
export type MemoDisposition = (typeof MEMO_DISPOSITIONS)[number];

export const VERIFICATION_CADENCES = ["sync-checkpoint", "async-sidecar", "ad-hoc"] as const;
export type VerificationCadence = (typeof VERIFICATION_CADENCES)[number];

export const BASE_STATUSES = ["captured", "feature-absent", "not-applicable"] as const;
export type BaseStatus = (typeof BASE_STATUSES)[number];

export const VERIFICATION_ERROR_CODES = [
  "verify.invalid-input",
  "verify.manifest-not-found",
  "verify.manifest-conflict",
  "verify.attempt-duplicate",
  "verify.packet-contaminated",
  "verify.base-missing",
  "verify.visual-captures-missing",
  "verify.fixture-not-tracked",
  "verify.prototype-waiver-unattested",
  "verify.design-metrics-failed",
  "verify.memo-not-found",
  "verify.memo-already-resolved",
  "verify.recovery-invalid",
  "verify.scorecard-invalid",
  "verify.confidence-below-floor",
] as const;
export type VerificationErrorCode = (typeof VERIFICATION_ERROR_CODES)[number];

export class VerificationError extends Error {
  readonly code: VerificationErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: VerificationErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "VerificationError";
    this.code = code;
    this.details = details;
  }
}

export type VerificationAsyncConfig = {
  base_sha: string;
  bootstrap: string;
  probe: string;
  scenarios: string;
  redaction: string;
};

export type EvidencePaths = {
  evidenceRoot: string;
  packetsDir: string;
  steeringDir: string;
  manifestPath: string;
  digestPath: string;
  diffIndexPath: string;
};

export type SddBoundaryContext = {
  harnessRoot: string;
  runId: string;
  planId?: string;
};

export function resolveLockHarnessRoot(harnessRoot: string): string {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  return resolve(harnessRoot);
}

export function resolveGitHeadSha(cwd: string): string {
  try {
    const out = gitOutput(cwd, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return sha !== "" ? sha : "unpinned";
  } catch {
    return "unpinned";
  }
}

export function isGitTrackedFile(filePath: string): boolean {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) return false;
  const out = gitOutput(dirname(resolved), ["ls-files", "--error-unmatch", "--", basename(resolved)]);
  return out !== undefined && out.toString("utf8").trim() !== "";
}

export function resolveGitHeadShaOrNull(cwd: string): string | null {
  try {
    const out = gitOutput(cwd, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return sha !== "" ? sha : null;
  } catch {
    return null;
  }
}

export function safeComponent(value: string, what: string): string {
  try {
    assertSafePathComponent(value, what);
  } catch (error) {
    throw new VerificationError("verify.invalid-input", (error as Error).message, { field: what, value });
  }
  return value;
}

const RESERVED_PLAN_ID_SEGMENTS = new Set(["packets", "steering"]);

export function evidencePaths(harnessRoot: string, runId: string, planId?: string): EvidencePaths {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  const safeRunId = safeComponent(runId, "runId");
  const trimmedPlanId = typeof planId === "string" ? planId.trim() : "";
  let evidenceRoot: string;
  if (trimmedPlanId !== "" && trimmedPlanId !== safeRunId) {
    const safePlanId = safeComponent(trimmedPlanId, "planId");
    if (RESERVED_PLAN_ID_SEGMENTS.has(safePlanId)) {
      throw new VerificationError(
        "verify.invalid-input",
        `planId cannot use reserved evidence subdirectory name: ${safePlanId}.`,
        { field: "planId", value: safePlanId },
      );
    }
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeRunId, safePlanId);
  } else {
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeRunId);
  }
  return {
    evidenceRoot,
    packetsDir: join(evidenceRoot, "packets"),
    steeringDir: join(evidenceRoot, "steering"),
    manifestPath: join(evidenceRoot, "manifest.json"),
    digestPath: join(evidenceRoot, "digest.md"),
    diffIndexPath: join(evidenceRoot, "diff-index.md"),
  };
}

export function writeFileAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, targetPath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
    }
    throw error;
  }
}

export function withExclusiveFileLock<T>(
  lockPath: string,
  conflictMessage: string,
  conflictDetails: Record<string, unknown>,
  fn: () => T,
): T {
  const conflict = () =>
    new VerificationError("verify.manifest-conflict", conflictMessage, {
      lock_path: lockPath,
      ...conflictDetails,
    });
  const recovery = (recoveryPath: string, holder: FileLockOwner | null) => {
    const who =
      holder === null
        ? "an unreadable recovery slot"
        : `pid ${String(holder.pid)} on ${holder.host}, started at ${holder.startedAt}`;
    return new VerificationError(
      "verify.manifest-conflict",
      `Another process is recovering the stale verification lock (recovery slot ${recoveryPath}, ${who}). ` +
        `Confirm no concurrent mstar verify command is running, remove the recovery slot file, then retry.`,
      { lock_path: lockPath, recovery_path: recoveryPath, ...conflictDetails },
    );
  };
  return withFileLockSync(
    lockPath,
    { heldError: conflict, recoveryError: recovery, wait: { maxAttempts: 40, minDelayMs: 15, maxDelayMs: 35 } },
    fn,
  );
}

export function withManifestLock<T>(paths: EvidencePaths, fn: () => T): T {
  mkdirSync(paths.evidenceRoot, { recursive: true });
  const lockPath = join(paths.evidenceRoot, ".manifest.lock");
  return withExclusiveFileLock(
    lockPath,
    "Verification manifest is locked by another writer. Retry after the concurrent mstar verify command finishes.",
    { manifest_path: paths.manifestPath },
    fn,
  );
}

export function normalizeForBoundaryCompare(value: string): string {
  return process.platform === "darwin" || process.platform === "win32" ? value.toLowerCase() : value;
}

export function isSameOrInsideDir(candidate: string, dir: string): boolean {
  const rel = relative(normalizeForBoundaryCompare(dir), normalizeForBoundaryCompare(candidate));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function realpathNearestAncestor(targetPath: string): string {
  const trailing: string[] = [];
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return resolve(targetPath);
    trailing.unshift(basename(cursor));
    cursor = parent;
  }
  try {
    return join(realpathSync(cursor), ...trailing);
  } catch {
    return resolve(targetPath);
  }
}

function sddBoundaryRoots(harnessRoot: string): string[] {
  const lexicalHarness = resolve(harnessRoot);
  const roots = new Set<string>([join(lexicalHarness, "sdd")]);
  if (existsSync(lexicalHarness)) {
    try {
      roots.add(join(realpathSync(lexicalHarness), "sdd"));
    } catch {
    }
  }
  const lexicalSdd = join(lexicalHarness, "sdd");
  if (existsSync(lexicalSdd)) {
    try {
      roots.add(realpathSync(lexicalSdd));
    } catch {
    }
  }
  return [...roots];
}

function sddBoundaryRecovery(ctx: SddBoundaryContext): string {
  const resolvedHarness = resolve(ctx.harnessRoot);
  const wf = ctx.runId.trim() || "<run-id>";
  const trimmedPlan = ctx.planId?.trim() ?? "";
  if (trimmedPlan !== "" && trimmedPlan !== wf) {
    return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf, trimmedPlan)}/{base,cp-<k>}/<attempt>/, then retry.`;
  }
  return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf)}/{base,cp-<k>}/<attempt>/ (or ${join(resolvedHarness, "evidence", wf, "<plan-id>")}/{base,cp-<k>}/<attempt>/ when planId differs from runId), then retry.`;
}

export function assertNotInsideSddDir(targetPath: string, ctx: SddBoundaryContext, field: string): void {
  const sddRoots = sddBoundaryRoots(ctx.harnessRoot);
  const lexicalTarget = resolve(targetPath);
  const candidates = new Set<string>([lexicalTarget, realpathNearestAncestor(lexicalTarget)]);
  if (existsSync(lexicalTarget)) {
    try {
      candidates.add(realpathSync(lexicalTarget));
    } catch {
    }
  }
  for (const candidate of candidates) {
    for (const sddRoot of sddRoots) {
      if (isSameOrInsideDir(candidate, sddRoot)) {
        throw new VerificationError(
          "verify.invalid-input",
          `${field} must not resolve inside the SDD directory (${sddRoot}). ${sddBoundaryRecovery(ctx)}`,
          { field, path: lexicalTarget, resolved_path: candidate, sdd_dir: sddRoot },
        );
      }
    }
  }
}

export function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

function hasParentheticalSuffix(actual: string, expected: string): boolean {
  if (actual === expected) return true;
  if (!actual.startsWith(expected)) return false;
  const rest = actual.slice(expected.length).trim();
  if (rest === "") return false;
  const open = rest[0];
  const close = open === "(" ? ")" : open === "\uFF08" ? "\uFF09" : null;
  if (close === null || rest[rest.length - 1] !== close) return false;
  let depth = 0;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i === rest.length - 1;
      if (depth < 0) return false;
    }
  }
  return false;
}

export function extractLevel2SectionRaw(body: string, headingName: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const inFence = fencedCodeTracker();
  let collecting = false;
  const collected: string[] = [];
  for (const line of lines) {
    const fenced = inFence(line);
    if (!fenced) {
      const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading !== null) {
        const level = heading[1]!.length;
        const name = heading[2]!.trim();
        if (!collecting && level === 2 && hasParentheticalSuffix(name, headingName)) {
          collecting = true;
          continue;
        }
        if (collecting && level <= 2) {
          break;
        }
      }
    }
    if (collecting) collected.push(line);
  }
  return collecting ? collected : null;
}

export function extractLevel2SectionVisible(body: string, headingName: string): string[] | null {
  const raw = extractLevel2SectionRaw(body, headingName);
  if (raw === null) return null;
  const cleaned = stripHtmlComments(raw.join("\n"));
  const inFence = fencedCodeTracker();
  const visible: string[] = [];
  for (const line of cleaned.split(/\r?\n/)) {
    if (inFence(line)) continue;
    const trimmed = line.trim();
    if (trimmed !== "") visible.push(trimmed);
  }
  return visible;
}

export function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || /^<.*>$|^\[.*\]$/.test(trimmed);
}

/** Redact bearer tokens, secret env assignments, and URL credentials from persisted verification text. */
export function redactVerificationSecrets(text: string): string {
  return redactDiagnosticText(text);
}

export const DESIGN_METRICS_FILENAME = "design-metrics.json";
export const DESIGN_METRICS_TOLERANCE_PX = 2;

export type DesignMetricsSnapshot = {
  viewport?: string;
  theme?: string;
  body?: Record<string, unknown>;
  controls?: Record<string, unknown>;
  table?: Record<string, unknown>;
  card?: {
    borderRadiusPx?: unknown;
    borders?: unknown;
    [key: string]: unknown;
  };
  badge?: Record<string, unknown>;
  overflow?: {
    scrollWidth?: unknown;
    innerWidth?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type DesignMetricCategory =
  | "overflow"
  | "border"
  | "control"
  | "body"
  | "table"
  | "card"
  | "badge";

export type DesignMetricDiffStatus = "ok" | "advisory" | "hard-fail";

export type DesignMetricDiffRow = {
  metric: string;
  category: DesignMetricCategory;
  prototype: string;
  base: string;
  cp: string;
  delta: string;
  status: DesignMetricDiffStatus;
  reason?: string;
};

export type DesignMetricsEvaluation = {
  rows: DesignMetricDiffRow[];
  hardFailures: DesignMetricDiffRow[];
  advisories: DesignMetricDiffRow[];
  ok: boolean;
};

const BORDER_SIDES = ["top", "right", "bottom", "left"] as const;
const ADVISORY_SECTIONS = ["body", "table", "card", "badge"] as const;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function formatPx(value: number | null): string {
  if (value === null) return "-";
  return Number.isInteger(value) ? `${value}px` : `${Number(value.toFixed(2))}px`;
}

function formatDeltaPx(delta: number): string {
  const rounded = Number(delta.toFixed(2));
  return rounded > 0 ? `+${rounded}px` : `${rounded}px`;
}

function hasZeroAlphaColor(value: string): boolean {
  if (/\btransparent\b/.test(value)) return true;
  if (/#[0-9a-f]{3}0\b/.test(value) || /#[0-9a-f]{6}00\b/.test(value)) return true;
  const slashAlpha = /\/\s*(\d+(?:\.\d+)?|\.\d+)(%?)\s*\)/.exec(value);
  if (slashAlpha !== null) return Number(slashAlpha[1]) <= 0;
  const legacyAlpha = /\b(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*(\d+(?:\.\d+)?|\.\d+)(%?)\s*\)/.exec(value);
  if (legacyAlpha !== null) return Number(legacyAlpha[1]) <= 0;
  return false;
}

function isVisibleBorder(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "" || trimmed === "none" || trimmed === "hidden" || hasZeroAlphaColor(trimmed)) return false;
  const widthMatch = /^(\d+(?:\.\d+)?)(?:px|rem|em|pt)?\b/.exec(trimmed);
  if (widthMatch !== null) return Number(widthMatch[1]) > 0;
  return true;
}

function borderLabel(value: unknown): string {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return "missing";
}

function pushRow(rows: DesignMetricDiffRow[], hardFailures: DesignMetricDiffRow[], advisories: DesignMetricDiffRow[], row: DesignMetricDiffRow): void {
  rows.push(row);
  if (row.status === "hard-fail") hardFailures.push(row);
  else if (row.status === "advisory") advisories.push(row);
}

function assertNumericSection(obj: Record<string, unknown>, section: string, sourcePath: string, skipKey?: string): void {
  const raw = obj[section];
  if (raw === undefined || raw === null) return;
  const rec = asRecord(raw);
  if (rec === null) {
    throw new VerificationError(
      "verify.invalid-input",
      `design-metrics.json field "${section}" must be an object (${sourcePath}). Fix or regenerate ${DESIGN_METRICS_FILENAME} and retry mstar verify packet.`,
      { field: "designMetrics", path: sourcePath, section },
    );
  }
  for (const [key, value] of Object.entries(rec)) {
    if (key === skipKey) continue;
    if (asFiniteNumber(value) === null) {
      throw new VerificationError(
        "verify.invalid-input",
        `design-metrics.json field "${section}.${key}" must be a finite number (${sourcePath}). Fix or regenerate ${DESIGN_METRICS_FILENAME} and retry mstar verify packet.`,
        { field: "designMetrics", path: sourcePath, metric: `${section}.${key}` },
      );
    }
  }
}

/** Validate a parsed JSON value as a design-metrics snapshot object. */
export function parseDesignMetricsObject(raw: unknown, sourcePath: string): DesignMetricsSnapshot {
  const obj = asRecord(raw);
  if (obj === null) {
    throw new VerificationError(
      "verify.invalid-input",
      `design-metrics.json must be a JSON object (${sourcePath}). Fix or regenerate ${DESIGN_METRICS_FILENAME} and retry mstar verify packet.`,
      { field: "designMetrics", path: sourcePath },
    );
  }
  for (const section of ["overflow", "controls", ...ADVISORY_SECTIONS] as const) {
    assertNumericSection(obj, section, sourcePath, section === "card" ? "borders" : undefined);
  }
  const card = asRecord(obj.card);
  if (card !== null && card.borders !== undefined && card.borders !== null) {
    if (!Array.isArray(card.borders) || card.borders.some((item) => typeof item !== "string")) {
      throw new VerificationError(
        "verify.invalid-input",
        `design-metrics.json field "card.borders" must be an array of CSS border strings (${sourcePath}). Fix or regenerate ${DESIGN_METRICS_FILENAME} and retry mstar verify packet.`,
        { field: "designMetrics", path: sourcePath, metric: "card.borders" },
      );
    }
  }
  return obj as DesignMetricsSnapshot;
}

/** Evaluate Prototype/Base/CP computed geometry under the OD-003 hybrid hard-and-advisory gate. */
export function evaluateDesignMetrics(
  cp: DesignMetricsSnapshot | null,
  proto: DesignMetricsSnapshot | null,
  base: DesignMetricsSnapshot | null = null,
): DesignMetricsEvaluation {
  const rows: DesignMetricDiffRow[] = [];
  const hardFailures: DesignMetricDiffRow[] = [];
  const advisories: DesignMetricDiffRow[] = [];

  const cpOverflow = asRecord(cp?.overflow);
  const protoOverflow = asRecord(proto?.overflow);
  const baseOverflow = asRecord(base?.overflow);
  const cpScrollW = asFiniteNumber(cpOverflow?.scrollWidth);
  const cpInnerW = asFiniteNumber(cpOverflow?.innerWidth);
  if (cpScrollW !== null && cpInnerW !== null) {
    const protoSW = asFiniteNumber(protoOverflow?.scrollWidth);
    const protoIW = asFiniteNumber(protoOverflow?.innerWidth);
    const baseSW = asFiniteNumber(baseOverflow?.scrollWidth);
    const baseIW = asFiniteNumber(baseOverflow?.innerWidth);
    const delta = cpScrollW - cpInnerW;
    const failed = delta > 0;
    pushRow(rows, hardFailures, advisories, {
      metric: "overflow.horizontal",
      category: "overflow",
      prototype: protoSW !== null && protoIW !== null ? `${protoSW}/${protoIW}px` : "-",
      base: baseSW !== null && baseIW !== null ? `${baseSW}/${baseIW}px` : "-",
      cp: `${cpScrollW}/${cpInnerW}px`,
      delta: failed ? `+${Number(delta.toFixed(2))}px` : "0px",
      status: failed ? "hard-fail" : "ok",
      ...(failed ? { reason: "horizontal overflow (scrollWidth > innerWidth)" } : {}),
    });
  }

  const protoBorders = Array.isArray(asRecord(proto?.card)?.borders) ? (proto!.card!.borders as unknown[]) : null;
  const baseBorders = Array.isArray(asRecord(base?.card)?.borders) ? (base!.card!.borders as unknown[]) : null;
  const cpBorders = Array.isArray(asRecord(cp?.card)?.borders) ? (cp!.card!.borders as unknown[]) : null;
  if (protoBorders !== null) {
    const count = Math.max(protoBorders.length, 4);
    for (let i = 0; i < count; i += 1) {
      const side = BORDER_SIDES[i] ?? `side-${i}`;
      const pVal = protoBorders[i];
      const bVal = baseBorders?.[i];
      const cVal = cpBorders?.[i];
      const failed = isVisibleBorder(pVal) && !isVisibleBorder(cVal);
      if (pVal === undefined && cVal === undefined) continue;
      pushRow(rows, hardFailures, advisories, {
        metric: `card.borders.${side}`,
        category: "border",
        prototype: borderLabel(pVal),
        base: bVal === undefined ? "-" : borderLabel(bVal),
        cp: borderLabel(cVal),
        delta: failed ? "missing" : "0",
        status: failed ? "hard-fail" : "ok",
        ...(failed ? { reason: `declared card ${side} border missing` } : {}),
      });
    }
  } else if (cpBorders !== null && cpBorders.length > 0) {
    pushRow(rows, hardFailures, advisories, {
      metric: "card.borders",
      category: "border",
      prototype: "-",
      base: baseBorders ? baseBorders.map(borderLabel).join("/") : "-",
      cp: cpBorders.slice(0, 4).map(borderLabel).join("/"),
      delta: "n/a",
      status: "ok",
    });
  }

  const compareSection = (
    section: "controls" | (typeof ADVISORY_SECTIONS)[number],
    category: DesignMetricCategory,
    exceedStatus: "hard-fail" | "advisory",
    skipKey?: string,
  ): void => {
    const pRec = asRecord(proto?.[section]);
    const bRec = asRecord(base?.[section]);
    const cRec = asRecord(cp?.[section]);
    const keys = new Set<string>([
      ...Object.keys(pRec ?? {}),
      ...Object.keys(bRec ?? {}),
      ...Object.keys(cRec ?? {}),
    ]);
    for (const key of [...keys].sort()) {
      if (key === skipKey) continue;
      const pNum = asFiniteNumber(pRec?.[key]);
      const bNum = asFiniteNumber(bRec?.[key]);
      const cNum = asFiniteNumber(cRec?.[key]);
      if (pNum === null && bNum === null && cNum === null) continue;
      const hasPair = pNum !== null && cNum !== null;
      const delta = hasPair ? cNum - pNum : null;
      const exceeds = delta !== null && Math.abs(delta) > DESIGN_METRICS_TOLERANCE_PX;
      pushRow(rows, hardFailures, advisories, {
        metric: `${section}.${key}`,
        category,
        prototype: formatPx(pNum),
        base: formatPx(bNum),
        cp: formatPx(cNum),
        delta: delta === null ? "n/a" : formatDeltaPx(delta),
        status: exceeds ? exceedStatus : "ok",
        ...(exceeds
          ? {
              reason:
                exceedStatus === "hard-fail"
                  ? `control height delta exceeds +/-${DESIGN_METRICS_TOLERANCE_PX}px`
                  : `numeric delta exceeds +/-${DESIGN_METRICS_TOLERANCE_PX}px (blind verifier review)`,
            }
          : {}),
      });
    }
  };

  compareSection("controls", "control", "hard-fail");
  for (const section of ADVISORY_SECTIONS) {
    compareSection(section, section, "advisory", section === "card" ? "borders" : undefined);
  }

  return { rows, hardFailures, advisories, ok: hardFailures.length === 0 };
}

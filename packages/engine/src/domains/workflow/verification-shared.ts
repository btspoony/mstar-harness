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
  "verify.memo-not-found",
  "verify.memo-already-resolved",
  "verify.recovery-invalid",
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
  workflowId: string;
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

export function evidencePaths(harnessRoot: string, workflowId: string, planId?: string): EvidencePaths {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  const safeWorkflowId = safeComponent(workflowId, "workflowId");
  const trimmedPlanId = typeof planId === "string" ? planId.trim() : "";
  let evidenceRoot: string;
  if (trimmedPlanId !== "" && trimmedPlanId !== safeWorkflowId) {
    const safePlanId = safeComponent(trimmedPlanId, "planId");
    if (RESERVED_PLAN_ID_SEGMENTS.has(safePlanId)) {
      throw new VerificationError(
        "verify.invalid-input",
        `planId cannot use reserved evidence subdirectory name: ${safePlanId}.`,
        { field: "planId", value: safePlanId },
      );
    }
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeWorkflowId, safePlanId);
  } else {
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeWorkflowId);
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
  const wf = ctx.workflowId.trim() || "<workflow-id>";
  const trimmedPlan = ctx.planId?.trim() ?? "";
  if (trimmedPlan !== "" && trimmedPlan !== wf) {
    return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf, trimmedPlan)}/{base,cp-<k>}/<attempt>/, then retry.`;
  }
  return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf)}/{base,cp-<k>}/<attempt>/ (or ${join(resolvedHarness, "evidence", wf, "<plan-id>")}/{base,cp-<k>}/<attempt>/ when planId differs from workflowId), then retry.`;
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
        if (!collecting && level === 2 && name === headingName) {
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

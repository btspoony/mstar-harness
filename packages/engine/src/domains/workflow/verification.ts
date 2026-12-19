/**
 * see skills/mstar-phase-gates/references/verification.md - Deterministic
 * filesystem-backed verification runtime under <harnessRoot>/evidence/<workflowId>/.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  extractFrontmatterAndBody,
  fencedCodeTracker,
  parseDocumentFrontmatter,
} from "../../kernel/document-frontmatter.js";
import { assertSafePathComponent } from "../../kernel/path.js";

export const VERIFICATION_VERDICTS = [
  "on-track",
  "impl-drift",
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

export const VERIFICATION_CADENCES = ["sync-checkpoint", "async-sidecar"] as const;
export type VerificationCadence = (typeof VERIFICATION_CADENCES)[number];

export const VERIFICATION_ERROR_CODES = [
  "verify.invalid-input",
  "verify.unsupported-cadence",
  "verify.manifest-not-found",
  "verify.manifest-conflict",
  "verify.attempt-duplicate",
  "verify.packet-contaminated",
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

export type VerificationWorktreeRecord = {
  path: string;
  sha: string;
  purpose: string;
  status: string;
};

export type VerificationAttempt = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  verdict: VerificationVerdict;
  packet_path: string | null;
  report_path: string;
  base_observation_path: string | null;
  cp_observation_path: string | null;
  counterexample: string | null;
  gap: string | null;
  reusable_l4_scope: string | null;
  recorded_at: string;
};

export type VerificationMemo = {
  memo_id: string;
  status: "open" | "resolved";
  cp: string;
  cp_sha: string;
  attempt_id: string;
  verdict: VerificationVerdict;
  memo_path: string;
  counterexample: string | null;
  disposition: MemoDisposition | null;
  recovery_cp_sha: string | null;
  recovery_attempt_id: string | null;
  recovery_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type VerificationManifest = {
  version: 1;
  workflow_id: string;
  plan_id: string;
  plan_path: string;
  verification_surface: string;
  verification_cadence: VerificationCadence;
  goal_contract_revision: string;
  prototype_revision: string;
  base_sha: string | null;
  declared_checkpoints: string[];
  async_config: VerificationAsyncConfig | null;
  worktrees: VerificationWorktreeRecord[];
  attempts: VerificationAttempt[];
  memos: VerificationMemo[];
  created_at: string;
  updated_at: string;
};

export type InitVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  planId: string;
  planFilePath: string;
  baseSha?: string;
};

export type InitVerificationResult = {
  manifest: VerificationManifest;
  manifest_path: string;
  digest_path: string;
  evidence_root: string;
  reinitialized: boolean;
};

export type BuildVerificationPacketInput = {
  harnessRoot: string;
  workflowId: string;
  cp: string;
  observationPath?: string;
  baseObservationPath?: string;
  cpObservationPath?: string;
  inSliceClaims?: string;
  deferredExclusions?: string;
  attemptId?: string;
};

export type BuildVerificationPacketResult = {
  packet_path: string;
  attempt_id: string;
  cp: string;
  workflow_id: string;
  plan_id: string;
  goal_contract_revision: string;
  prototype_revision: string;
};

export type RecordVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  cp: string;
  cpSha: string;
  verdict: VerificationVerdict;
  reportPath: string;
  packetPath?: string;
  baseObservationPath?: string;
  cpObservationPath?: string;
  attemptId?: string;
  counterexample?: string;
  gap?: string;
  scope?: string;
};

export type RecordVerificationResult = {
  attempt: VerificationAttempt;
  memo: VerificationMemo | null;
  message: string | null;
  manifest_path: string;
  digest_path: string;
  diff_index_path: string | null;
};

export type ResolveSteeringMemoInput = {
  harnessRoot: string;
  workflowId: string;
  memoId: string;
  disposition: MemoDisposition;
  recoveryAttemptId?: string;
  reason?: string;
};

export type ResolveSteeringMemoResult = {
  memo: VerificationMemo;
  manifest_path: string;
  digest_path: string;
  replayed: boolean;
};

export type VerificationGateResult = {
  applicable: boolean;
  ok: boolean;
  cadence: string | null;
  missing_checkpoints: string[];
  open_memos: string[];
  attempts_count: number;
  manifest_path: string;
  digest_path: string;
};

export type InspectVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  planFilePath?: string;
};

export type InspectVerificationResult = {
  exists: boolean;
  evidence_root: string;
  manifest_path: string;
  digest_path: string;
  diff_index_path: string | null;
  manifest: VerificationManifest | null;
  open_memos: string[];
  gate: VerificationGateResult | null;
};

export type EvaluateVerificationGateInput = {
  harnessRoot: string;
  workflowId: string;
  planId: string;
  planFilePath?: string;
};

const ASYNC_FIELDS = ["base_sha", "bootstrap", "probe", "scenarios", "redaction"] as const;
const SOURCE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/i;
const CONTAMINATED_BASENAME_PATTERNS: readonly RegExp[] = [
  /\.diff$/i,
  /\.patch$/i,
  /^task-.+-report\.md$/i,
  /^task-.+-review\.md$/i,
  /^qc-.*\.md$/i,
  /^pm-acceptance\.md$/i,
];
const CONTAMINATED_TEXT_MARKERS: ReadonlyArray<{ label: string; test: (text: string) => boolean }> = [
  { label: "diff --git ", test: (text) => text.includes("diff --git ") },
  { label: "@@ -", test: (text) => text.includes("@@ -") },
  { label: "## Findings", test: (text) => /(?:^|\r?\n)## Findings\b/.test(text) },
  { label: "QC Verdict:", test: (text) => text.includes("QC Verdict:") },
  { label: "mstar-feedback", test: (text) => text.includes("mstar-feedback") },
  { label: "PM Acceptance Report", test: (text) => text.includes("PM Acceptance Report") },
];

type EvidencePaths = {
  evidenceRoot: string;
  packetsDir: string;
  steeringDir: string;
  manifestPath: string;
  digestPath: string;
  diffIndexPath: string;
};

function safeComponent(value: string, what: string): string {
  try {
    assertSafePathComponent(value, what);
  } catch (error) {
    throw new VerificationError("verify.invalid-input", (error as Error).message, { field: what, value });
  }
  return value;
}

function evidencePaths(harnessRoot: string, workflowId: string): EvidencePaths {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  const safeWorkflowId = safeComponent(workflowId, "workflowId");
  const evidenceRoot = join(resolve(harnessRoot), "evidence", safeWorkflowId);
  return {
    evidenceRoot,
    packetsDir: join(evidenceRoot, "packets"),
    steeringDir: join(evidenceRoot, "steering"),
    manifestPath: join(evidenceRoot, "manifest.json"),
    digestPath: join(evidenceRoot, "digest.md"),
    diffIndexPath: join(evidenceRoot, "diff-index.md"),
  };
}

function writeFileAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, targetPath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors on the failed temp write.
    }
    throw error;
  }
}

function ensureReadableFile(filePath: string, field: string): string {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new VerificationError("verify.invalid-input", `${field} must be a non-empty file path.`, { field });
  }
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    throw new VerificationError("verify.invalid-input", `${field} does not exist: ${resolved}`, { field, path: resolved });
  }
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    throw new VerificationError("verify.invalid-input", `${field} is not readable: ${(error as Error).message}`, {
      field,
      path: resolved,
    });
  }
  if (!stats.isFile()) {
    throw new VerificationError("verify.invalid-input", `${field} must be a regular file: ${resolved}`, {
      field,
      path: resolved,
    });
  }
  try {
    return readFileSync(resolved, "utf8");
  } catch (error) {
    throw new VerificationError("verify.invalid-input", `${field} could not be read: ${(error as Error).message}`, {
      field,
      path: resolved,
    });
  }
}

function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

function extractLevel2SectionRaw(body: string, headingName: string): string[] | null {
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

function extractLevel2SectionVisible(body: string, headingName: string): string[] | null {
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

function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || /^<.*>$|^\[.*\]$/.test(trimmed);
}

function parseDeclaredCheckpoints(body: string): string[] {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section === null) return [];
  const pattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
  const seen = new Set<string>();
  const checkpoints: string[] = [];
  for (const line of section) {
    const match = pattern.exec(line);
    if (match === null) continue;
    const id = match[1]!.toUpperCase();
    if (!seen.has(id)) {
      seen.add(id);
      checkpoints.push(id);
    }
  }
  return checkpoints;
}

function parseAsyncConfig(body: string, baseShaOverride?: string): VerificationAsyncConfig {
  const section = extractLevel2SectionVisible(body, "Async Verification");
  if (section === null) {
    throw new VerificationError(
      "verify.invalid-input",
      "async-sidecar plan is missing ## Async Verification section.",
      { missing_section: "Async Verification" },
    );
  }
  const parsed: Record<string, string> = {};
  for (const field of ASYNC_FIELDS) {
    if (field === "base_sha" && typeof baseShaOverride === "string" && baseShaOverride.trim() !== "") {
      parsed[field] = baseShaOverride.trim();
      continue;
    }
    const pattern = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\*\\*)?${field}(?:\\*\\*)?\\s*:\\s*(.*)$`);
    let found: string | null = null;
    for (const line of section) {
      const match = pattern.exec(line);
      if (match === null) continue;
      const value = match[1]!.trim();
      if (!isPlaceholder(value)) {
        found = value;
        break;
      }
    }
    if (found === null) {
      throw new VerificationError(
        "verify.invalid-input",
        `## Async Verification is missing or has a placeholder value for "${field}".`,
        { field },
      );
    }
    parsed[field] = found;
  }
  return parsed as VerificationAsyncConfig;
}

function parsePlanDocument(planFilePath: string): { frontmatter: Record<string, unknown>; body: string; resolvedPath: string } {
  const resolvedPath = resolve(planFilePath);
  const raw = ensureReadableFile(resolvedPath, "planFilePath");
  const { frontmatter, body } = extractFrontmatterAndBody(raw);
  let parsed: Record<string, unknown> = {};
  if (frontmatter.trim() !== "") {
    try {
      parsed = parseDocumentFrontmatter(frontmatter, resolvedPath);
    } catch (error) {
      throw new VerificationError("verify.invalid-input", `Failed to parse plan frontmatter: ${(error as Error).message}`, {
        path: resolvedPath,
      });
    }
  }
  return { frontmatter: parsed, body, resolvedPath };
}

function normalizeCp(cp: string): string {
  return cp.trim().toUpperCase();
}

function readManifest(paths: EvidencePaths): VerificationManifest {
  if (!existsSync(paths.manifestPath)) {
    throw new VerificationError(
      "verify.manifest-not-found",
      "Verification manifest does not exist. Initialize verification with mstar verify init --workflow <workflow-id> --plan <plan-id> before proceeding.",
      { manifest_path: paths.manifestPath },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(paths.manifestPath, "utf8"));
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `Verification manifest contains invalid JSON: ${(error as Error).message}`,
      { manifest_path: paths.manifestPath },
    );
  }
  if (typeof parsed !== "object" || parsed === null || (parsed as Record<string, unknown>).version !== 1) {
    throw new VerificationError("verify.invalid-input", "Verification manifest has an unsupported shape or version.", {
      manifest_path: paths.manifestPath,
    });
  }
  return parsed as VerificationManifest;
}

function nextSequenceId(existing: readonly string[], prefix: string): string {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const id of existing) {
    const match = pattern.exec(id);
    if (match === null) continue;
    const num = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(num) && num > max) max = num;
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

function packetAttemptIdsOnDisk(packetsDir: string): string[] {
  if (!existsSync(packetsDir)) return [];
  const ids: string[] = [];
  for (const entry of readdirSync(packetsDir)) {
    const match = /-(att-\d+)\.md$/i.exec(entry);
    if (match !== null) ids.push(match[1]!.toLowerCase());
  }
  return ids;
}

function cell(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim() === "") return "-";
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function renderDigest(manifest: VerificationManifest): string {
  const openCount = manifest.memos.filter((m) => m.status === "open").length;
  const lines: string[] = [
    `# Verification Digest: ${manifest.workflow_id}`,
    "",
    `- plan_id: ${manifest.plan_id}`,
    `- verification_cadence: ${manifest.verification_cadence}`,
    `- verification_surface: ${manifest.verification_surface}`,
    `- goal_contract_revision: ${manifest.goal_contract_revision}`,
    `- prototype_revision: ${manifest.prototype_revision}`,
    `- base_sha: ${manifest.base_sha ?? "N/A"}`,
    `- declared_checkpoints: ${manifest.declared_checkpoints.length > 0 ? manifest.declared_checkpoints.join(", ") : "N/A"}`,
    `- attempts: ${manifest.attempts.length}`,
    `- open_memos: ${openCount}`,
    `- updated_at: ${manifest.updated_at}`,
    "",
    "## Attempts",
    "",
    "| Attempt | CP | CP SHA | Verdict | Packet | Report | Counterexample / Gap | L4 Scope | Recorded At |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  if (manifest.attempts.length === 0) {
    lines.push("| - | - | - | - | - | - | No attempts recorded | - | - |");
  } else {
    for (const attempt of manifest.attempts) {
      const note = attempt.counterexample ?? attempt.gap ?? "-";
      lines.push(
        `| ${cell(attempt.attempt_id)} | ${cell(attempt.cp)} | ${cell(attempt.cp_sha)} | ${cell(attempt.verdict)} | ${cell(attempt.packet_path)} | ${cell(attempt.report_path)} | ${cell(note)} | ${cell(attempt.reusable_l4_scope)} | ${cell(attempt.recorded_at)} |`,
      );
    }
  }
  lines.push(
    "",
    "## Steering Memos",
    "",
    "| Memo | Status | CP | CP SHA | Attempt | Verdict | Disposition | Recovery Attempt | Recovery CP SHA | Note |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  if (manifest.memos.length === 0) {
    lines.push("| - | - | - | - | - | - | - | - | - | No memos recorded |");
  } else {
    for (const memo of manifest.memos) {
      lines.push(
        `| ${cell(memo.memo_id)} | ${cell(memo.status)} | ${cell(memo.cp)} | ${cell(memo.cp_sha)} | ${cell(memo.attempt_id)} | ${cell(memo.verdict)} | ${cell(memo.disposition)} | ${cell(memo.recovery_attempt_id)} | ${cell(memo.recovery_cp_sha)} | ${cell(memo.recovery_note ?? memo.counterexample)} |`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderDiffIndex(manifest: VerificationManifest): string | null {
  const paired = manifest.attempts.filter(
    (attempt) => attempt.base_observation_path !== null && attempt.cp_observation_path !== null,
  );
  if (paired.length === 0) return null;
  const lines: string[] = [
    `# Verification Diff Index: ${manifest.workflow_id}`,
    "",
    `- plan_id: ${manifest.plan_id}`,
    `- base_sha: ${manifest.base_sha ?? "N/A"}`,
    "",
    "| Attempt | CP | CP SHA | Verdict | Base Observation | CP Observation | Packet | Report |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const attempt of paired) {
    lines.push(
      `| ${cell(attempt.attempt_id)} | ${cell(attempt.cp)} | ${cell(attempt.cp_sha)} | ${cell(attempt.verdict)} | ${cell(attempt.base_observation_path)} | ${cell(attempt.cp_observation_path)} | ${cell(attempt.packet_path)} | ${cell(attempt.report_path)} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function assertObservationClean(filePath: string, field: string): { resolvedPath: string; content: string } {
  const resolvedPath = resolve(filePath);
  const content = ensureReadableFile(resolvedPath, field);
  const normalized = resolvedPath.replace(/\\/g, "/");
  const name = basename(normalized);

  for (const pattern of CONTAMINATED_BASENAME_PATTERNS) {
    if (pattern.test(name)) {
      throw new VerificationError(
        "verify.packet-contaminated",
        "Observation path is contaminated with a disallowed review, diff, or report artifact. Capture a clean observation file and retry mstar verify packet --workflow <workflow-id> --cp <cp> --observation <clean-file>.",
        { field, path: resolvedPath, matched_rule: `filename:${pattern.source}` },
      );
    }
  }
  if (/(?:^|\/)review(?:\/|$)/i.test(normalized)) {
    throw new VerificationError(
      "verify.packet-contaminated",
      "Observation path is contaminated because it lies under a review directory. Capture a clean observation file outside /review/ and retry mstar verify packet --workflow <workflow-id> --cp <cp> --observation <clean-file>.",
      { field, path: resolvedPath, matched_rule: "path:/review/" },
    );
  }
  if (/(?:^|\/)src(?:\/|$)/i.test(normalized) && SOURCE_EXT_RE.test(name)) {
    throw new VerificationError(
      "verify.packet-contaminated",
      "Observation path is contaminated because it points to source code under /src/. Capture a clean observation file and retry mstar verify packet --workflow <workflow-id> --cp <cp> --observation <clean-file>.",
      { field, path: resolvedPath, matched_rule: "path:/src/+source-ext" },
    );
  }
  if (SOURCE_EXT_RE.test(name)) {
    throw new VerificationError(
      "verify.packet-contaminated",
      "Observation path is contaminated because it points to a source code file. Capture a clean observation file and retry mstar verify packet --workflow <workflow-id> --cp <cp> --observation <clean-file>.",
      { field, path: resolvedPath, matched_rule: "ext:source-code" },
    );
  }
  for (const marker of CONTAMINATED_TEXT_MARKERS) {
    if (marker.test(content)) {
      throw new VerificationError(
        "verify.packet-contaminated",
        "Observation content is contaminated with a disallowed diff, review, or feedback marker. Capture a clean runtime observation without review or diff text and retry mstar verify packet --workflow <workflow-id> --cp <cp> --observation <clean-file>.",
        { field, path: resolvedPath, matched_marker: marker.label },
      );
    }
  }
  return { resolvedPath, content };
}

function formatMemoFile(manifest: VerificationManifest, memo: VerificationMemo, attempt: VerificationAttempt): string {
  const title =
    memo.verdict === "goal-or-assumption-break"
      ? `Owner Escalation Card ${memo.memo_id}`
      : `Steering Memo ${memo.memo_id}`;
  const lines = [
    "---",
    `memo_id: ${memo.memo_id}`,
    `status: ${memo.status}`,
    `cp: ${memo.cp}`,
    `cp_sha: ${memo.cp_sha}`,
    `attempt_id: ${memo.attempt_id}`,
    `verdict: ${memo.verdict}`,
    `disposition: ${memo.disposition ?? "pending"}`,
    "---",
    "",
    `# ${title}`,
    "",
    `- workflow_id: ${manifest.workflow_id}`,
    `- plan_id: ${manifest.plan_id}`,
    `- created_at: ${memo.created_at}`,
    "",
    "## Finding",
    "",
    memo.counterexample ?? attempt.gap ?? "No counterexample detail provided.",
    "",
    "## Evidence Pointers",
    "",
    `- report_path: ${attempt.report_path}`,
    `- packet_path: ${attempt.packet_path ?? "N/A"}`,
    `- base_observation_path: ${attempt.base_observation_path ?? "N/A"}`,
    `- cp_observation_path: ${attempt.cp_observation_path ?? "N/A"}`,
    "",
    "## Recovery",
    "",
    "Resolve this memo using:",
    "",
    "- `mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition fixed-and-reverified --recovery-attempt <attempt-id>`",
    "- `mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition plan-reopened --reason <reopen-record>`",
    "- `mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition owner-waived --reason <owner-rationale>`",
    "",
  ];
  return lines.join("\n");
}

function formatChannelMessage(manifest: VerificationManifest, memo: VerificationMemo, attempt: VerificationAttempt): string {
  const header =
    memo.verdict === "goal-or-assumption-break"
      ? `[Owner Escalation Card] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`
      : `[Steering Memo] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`;
  return [
    header,
    `CP: ${memo.cp} @ ${memo.cp_sha} | Attempt: ${memo.attempt_id} | Verdict: ${memo.verdict}`,
    `Counterexample: ${memo.counterexample ?? attempt.gap ?? "See report"}`,
    `Memo: ${memo.memo_path}`,
    `Report: ${attempt.report_path}`,
  ].join("\n");
}

function resolveMemoFileWithResolution(memo: VerificationMemo): string {
  const raw = readFileSync(memo.memo_path, "utf8");
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(raw);
  let updatedFrontmatter = frontmatter;
  if (fenced) {
    updatedFrontmatter = frontmatter
      .replace(/^status\s*:\s*.*$/m, `status: resolved`)
      .replace(/^disposition\s*:\s*.*$/m, `disposition: ${memo.disposition ?? "pending"}`);
  }
  const resolutionBlock = [
    "",
    "## Resolution",
    "",
    `- status: resolved`,
    `- disposition: ${memo.disposition ?? "N/A"}`,
    `- recovery_attempt_id: ${memo.recovery_attempt_id ?? "N/A"}`,
    `- recovery_cp_sha: ${memo.recovery_cp_sha ?? "N/A"}`,
    `- recovery_note: ${memo.recovery_note ?? "N/A"}`,
    `- resolved_at: ${memo.resolved_at ?? "N/A"}`,
    "",
  ].join("\n");
  if (fenced) {
    return `---\n${updatedFrontmatter}\n---\n${body.trimEnd()}\n${resolutionBlock}`;
  }
  return `${raw.trimEnd()}\n${resolutionBlock}`;
}

function isFileStatusOpen(content: string): { open: boolean; memoId: string | null } {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
  const header = fenced ? frontmatter : body.split(/\r?\n##\s+/)[0] ?? "";
  const open = /^(?:[-*+]\s+)?(?:\*\*)?status(?:\*\*)?\s*:\s*["']?open["']?\s*$/im.test(header);
  if (!open) return { open: false, memoId: null };
  const idMatch = /^(?:[-*+]\s+)?(?:\*\*)?memo_id(?:\*\*)?\s*:\s*["']?([^"'\r\n]+?)["']?\s*$/im.exec(header);
  return { open: true, memoId: idMatch?.[1]?.trim() ?? null };
}

function scanOpenMemos(steeringDir: string, manifestMemos: readonly VerificationMemo[]): string[] {
  const openIds = new Set<string>();
  for (const memo of manifestMemos) {
    if (memo.status === "open") openIds.add(memo.memo_id);
  }
  if (existsSync(steeringDir)) {
    for (const entry of readdirSync(steeringDir)) {
      if (!entry.endsWith(".md")) continue;
      const fullPath = join(steeringDir, entry);
      try {
        if (!statSync(fullPath).isFile()) continue;
        const content = readFileSync(fullPath, "utf8");
        const check = isFileStatusOpen(content);
        if (check.open) {
          openIds.add(check.memoId || entry.slice(0, -3));
        }
      } catch {
        // Unreadable entries are ignored by the scan; manifest state remains authoritative.
      }
    }
  }
  return [...openIds].sort();
}

function extractCadenceAndSurface(frontmatter: Record<string, unknown>): {
  cadence: string | null;
  surface: string;
  goalContractRevision: string;
  prototypeRevision: string;
} {
  const cadence =
    typeof frontmatter.verification_cadence === "string" && frontmatter.verification_cadence.trim() !== ""
      ? frontmatter.verification_cadence.trim()
      : null;
  const surface =
    typeof frontmatter.verification_surface === "string" && frontmatter.verification_surface.trim() !== ""
      ? frontmatter.verification_surface.trim()
      : "unspecified";
  const goalContractRevision =
    typeof frontmatter.goal_contract_revision === "string" && frontmatter.goal_contract_revision.trim() !== ""
      ? frontmatter.goal_contract_revision.trim()
      : "N/A";
  const prototypeRevision =
    typeof frontmatter.prototype_revision === "string" && frontmatter.prototype_revision.trim() !== ""
      ? frontmatter.prototype_revision.trim()
      : "N/A";
  return { cadence, surface, goalContractRevision, prototypeRevision };
}

function missingCheckpointsFor(
  manifest: VerificationManifest | null,
  cadence: VerificationCadence,
  planBody: string | null,
): string[] {
  const attempts = manifest?.attempts ?? [];
  const memos = manifest?.memos ?? [];
  const waivedWhole = (cpNormalized: string | null): boolean =>
    memos.some(
      (m) =>
        m.status === "resolved" &&
        (m.disposition === "plan-reopened" || m.disposition === "owner-waived") &&
        (cpNormalized === null || normalizeCp(m.cp) === cpNormalized),
    );

  if (cadence === "async-sidecar") {
    const hasPairedPass = attempts.some(
      (a) => a.verdict === "on-track" && a.base_observation_path !== null && a.cp_observation_path !== null,
    );
    if (hasPairedPass || waivedWhole(null)) return [];
    return ["sidecar"];
  }

  const declared =
    manifest && manifest.declared_checkpoints.length > 0
      ? manifest.declared_checkpoints
      : planBody !== null
        ? parseDeclaredCheckpoints(planBody)
        : [];
  if (declared.length === 0) return ["declared-checkpoints"];

  const missing: string[] = [];
  for (const cp of declared) {
    const target = normalizeCp(cp);
    const hasPass = attempts.some((a) => normalizeCp(a.cp) === target && a.verdict === "on-track");
    if (!hasPass && !waivedWhole(target)) {
      missing.push(cp);
    }
  }
  return missing;
}

/** Initialize or idempotently refresh verification state for a sync-checkpoint or async-sidecar plan. */
export function initVerification(input: InitVerificationInput): InitVerificationResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  const safePlanId = safeComponent(input.planId, "planId");
  const { frontmatter, body, resolvedPath } = parsePlanDocument(input.planFilePath);
  const { cadence, surface, goalContractRevision, prototypeRevision } = extractCadenceAndSurface(frontmatter);

  if (cadence === null || cadence === "final" || cadence === "external-e2e" || surface === "none") {
    throw new VerificationError(
      "verify.unsupported-cadence",
      "mstar verify applies only to plans with verification_cadence: sync-checkpoint or async-sidecar.",
      { verification_cadence: cadence, verification_surface: surface, plan_path: resolvedPath },
    );
  }
  if (cadence !== "sync-checkpoint" && cadence !== "async-sidecar") {
    throw new VerificationError(
      "verify.unsupported-cadence",
      "Unsupported verification_cadence. Use sync-checkpoint or async-sidecar with mstar verify.",
      { verification_cadence: cadence, verification_surface: surface, plan_path: resolvedPath },
    );
  }

  let declaredCheckpoints: string[] = [];
  let asyncConfig: VerificationAsyncConfig | null = null;
  let baseSha: string | null = input.baseSha?.trim() ? input.baseSha.trim() : null;

  if (cadence === "sync-checkpoint") {
    declaredCheckpoints = parseDeclaredCheckpoints(body);
    if (declaredCheckpoints.length === 0) {
      throw new VerificationError(
        "verify.invalid-input",
        "sync-checkpoint plan has no CP<N> records under ## Verification Checkpoints.",
        { plan_path: resolvedPath },
      );
    }
  } else {
    asyncConfig = parseAsyncConfig(body, input.baseSha);
    baseSha = asyncConfig.base_sha;
  }

  mkdirSync(paths.packetsDir, { recursive: true });
  mkdirSync(paths.steeringDir, { recursive: true });

  const now = new Date().toISOString();
  let manifest: VerificationManifest;
  let reinitialized = false;

  if (existsSync(paths.manifestPath)) {
    const existing = readManifest(paths);
    if (existing.plan_id !== safePlanId || existing.verification_cadence !== cadence) {
      throw new VerificationError(
        "verify.manifest-conflict",
        "Existing verification manifest belongs to a different plan_id or verification_cadence.",
        {
          manifest_path: paths.manifestPath,
          existing_plan_id: existing.plan_id,
          requested_plan_id: safePlanId,
          existing_cadence: existing.verification_cadence,
          requested_cadence: cadence,
        },
      );
    }
    manifest = {
      ...existing,
      plan_path: resolvedPath,
      verification_surface: surface,
      goal_contract_revision: goalContractRevision,
      prototype_revision: prototypeRevision,
      base_sha: baseSha ?? existing.base_sha,
      declared_checkpoints: declaredCheckpoints,
      async_config: asyncConfig,
      updated_at: now,
    };
    reinitialized = true;
  } else {
    manifest = {
      version: 1,
      workflow_id: input.workflowId,
      plan_id: safePlanId,
      plan_path: resolvedPath,
      verification_surface: surface,
      verification_cadence: cadence,
      goal_contract_revision: goalContractRevision,
      prototype_revision: prototypeRevision,
      base_sha: baseSha,
      declared_checkpoints: declaredCheckpoints,
      async_config: asyncConfig,
      worktrees: [],
      attempts: [],
      memos: [],
      created_at: now,
      updated_at: now,
    };
  }

  writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileAtomic(paths.digestPath, renderDigest(manifest));

  return {
    manifest,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
    evidence_root: paths.evidenceRoot,
    reinitialized,
  };
}

/** Build an isolated, contamination-checked verification packet containing only Goal Contract and observations. */
export function buildVerificationPacket(input: BuildVerificationPacketInput): BuildVerificationPacketResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  const manifest = readManifest(paths);
  const cp = input.cp?.trim() ?? "";
  if (cp === "") {
    throw new VerificationError("verify.invalid-input", "cp must be a non-empty checkpoint identifier.", { field: "cp" });
  }
  const safeCp = safeComponent(cp, "cp");

  const observations: Array<{ heading: string; resolvedPath: string; content: string }> = [];
  if (manifest.verification_cadence === "sync-checkpoint") {
    if (typeof input.observationPath !== "string" || input.observationPath.trim() === "") {
      throw new VerificationError(
        "verify.invalid-input",
        "sync-checkpoint packet requires observationPath.",
        { field: "observationPath", verification_cadence: manifest.verification_cadence },
      );
    }
    const obs = assertObservationClean(input.observationPath, "observationPath");
    observations.push({ heading: "### Producer Observation", ...obs });
  } else {
    if (typeof input.baseObservationPath !== "string" || input.baseObservationPath.trim() === "") {
      throw new VerificationError(
        "verify.invalid-input",
        "async-sidecar packet requires both baseObservationPath and cpObservationPath.",
        { field: "baseObservationPath", verification_cadence: manifest.verification_cadence },
      );
    }
    if (typeof input.cpObservationPath !== "string" || input.cpObservationPath.trim() === "") {
      throw new VerificationError(
        "verify.invalid-input",
        "async-sidecar packet requires both baseObservationPath and cpObservationPath.",
        { field: "cpObservationPath", verification_cadence: manifest.verification_cadence },
      );
    }
    const baseObs = assertObservationClean(input.baseObservationPath, "baseObservationPath");
    const cpObs = assertObservationClean(input.cpObservationPath, "cpObservationPath");
    observations.push({ heading: "### Base Observation Bundle", ...baseObs });
    observations.push({ heading: "### CP Observation Bundle", ...cpObs });
  }

  const attemptId =
    input.attemptId !== undefined
      ? safeComponent(input.attemptId, "attemptId")
      : nextSequenceId(
          [...manifest.attempts.map((a) => a.attempt_id), ...packetAttemptIdsOnDisk(paths.packetsDir)],
          "att",
        );

  if (manifest.attempts.some((a) => a.attempt_id === attemptId)) {
    throw new VerificationError("verify.attempt-duplicate", "attempt_id already exists in verification manifest.", {
      attempt_id: attemptId,
    });
  }

  mkdirSync(paths.packetsDir, { recursive: true });
  const packetPath = join(paths.packetsDir, `${safeCp}-${attemptId}.md`);
  if (existsSync(packetPath)) {
    throw new VerificationError("verify.attempt-duplicate", "Verification packet already exists for this cp and attempt_id.", {
      cp: safeCp,
      attempt_id: attemptId,
      packet_path: packetPath,
    });
  }

  const { body } = parsePlanDocument(manifest.plan_path);
  const goalContractLines = extractLevel2SectionRaw(body, "Goal Contract");
  const goalContractBody =
    goalContractLines === null ? "" : stripHtmlComments(goalContractLines.join("\n")).trim();

  const lines: string[] = [
    `# Verification Packet: ${safeCp} (${attemptId})`,
    "",
    `- workflow_id: ${manifest.workflow_id}`,
    `- plan_id: ${manifest.plan_id}`,
    `- cp: ${safeCp}`,
    `- attempt_id: ${attemptId}`,
    `- verification_cadence: ${manifest.verification_cadence}`,
    `- goal_contract_revision: ${manifest.goal_contract_revision}`,
    `- prototype_revision: ${manifest.prototype_revision || "N/A"}`,
    `- in_slice_claims: ${input.inSliceClaims?.trim() || "N/A"}`,
    `- deferred_exclusions: ${input.deferredExclusions?.trim() || "N/A"}`,
    "",
    "## Goal Contract",
    "",
    goalContractBody,
    "",
    "## Observations",
    "",
  ];
  for (const obs of observations) {
    lines.push(obs.heading, "", obs.content.trimEnd(), "");
  }

  writeFileAtomic(packetPath, lines.join("\n"));

  return {
    packet_path: packetPath,
    attempt_id: attemptId,
    cp: safeCp,
    workflow_id: manifest.workflow_id,
    plan_id: manifest.plan_id,
    goal_contract_revision: manifest.goal_contract_revision,
    prototype_revision: manifest.prototype_revision || "N/A",
  };
}

/** Record an immutable verification attempt, emit a Steering Memo on drift/break, and regenerate digest outputs. */
export function recordVerification(input: RecordVerificationInput): RecordVerificationResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  const manifest = readManifest(paths);
  const cp = input.cp?.trim() ?? "";
  const cpSha = input.cpSha?.trim() ?? "";
  if (cp === "") {
    throw new VerificationError("verify.invalid-input", "cp must be a non-empty string.", { field: "cp" });
  }
  if (cpSha === "") {
    throw new VerificationError("verify.invalid-input", "cpSha must be a non-empty commit SHA.", { field: "cpSha" });
  }
  if (!VERIFICATION_VERDICTS.includes(input.verdict)) {
    throw new VerificationError(
      "verify.invalid-input",
      `verdict must be one of: ${VERIFICATION_VERDICTS.join(", ")}.`,
      { field: "verdict", value: input.verdict },
    );
  }

  const reportPath = resolve(input.reportPath);
  ensureReadableFile(reportPath, "reportPath");
  const packetPath = input.packetPath !== undefined ? resolve(input.packetPath) : null;
  if (packetPath !== null) ensureReadableFile(packetPath, "packetPath");
  const baseObservationPath =
    input.baseObservationPath !== undefined ? resolve(input.baseObservationPath) : null;
  if (baseObservationPath !== null) ensureReadableFile(baseObservationPath, "baseObservationPath");
  const cpObservationPath =
    input.cpObservationPath !== undefined ? resolve(input.cpObservationPath) : null;
  if (cpObservationPath !== null) ensureReadableFile(cpObservationPath, "cpObservationPath");

  const attemptId =
    input.attemptId !== undefined
      ? safeComponent(input.attemptId, "attemptId")
      : nextSequenceId(
          manifest.attempts.map((a) => a.attempt_id),
          "att",
        );

  if (manifest.attempts.some((a) => a.attempt_id === attemptId)) {
    throw new VerificationError("verify.attempt-duplicate", "attempt_id already recorded in verification manifest.", {
      attempt_id: attemptId,
    });
  }

  const now = new Date().toISOString();
  const attempt: VerificationAttempt = {
    attempt_id: attemptId,
    cp,
    cp_sha: cpSha,
    verdict: input.verdict,
    packet_path: packetPath,
    report_path: reportPath,
    base_observation_path: baseObservationPath,
    cp_observation_path: cpObservationPath,
    counterexample: input.counterexample?.trim() || null,
    gap: input.gap?.trim() || null,
    reusable_l4_scope: input.scope?.trim() || (input.verdict === "on-track" ? cp : null),
    recorded_at: now,
  };
  manifest.attempts.push(attempt);

  let memo: VerificationMemo | null = null;
  let message: string | null = null;
  if (input.verdict === "impl-drift" || input.verdict === "goal-or-assumption-break") {
    mkdirSync(paths.steeringDir, { recursive: true });
    const memoId = nextSequenceId(
      manifest.memos.map((m) => m.memo_id),
      "memo",
    );
    const memoPath = join(paths.steeringDir, `${memoId}.md`);
    memo = {
      memo_id: memoId,
      status: "open",
      cp,
      cp_sha: cpSha,
      attempt_id: attemptId,
      verdict: input.verdict,
      memo_path: memoPath,
      counterexample: attempt.counterexample,
      disposition: null,
      recovery_cp_sha: null,
      recovery_attempt_id: null,
      recovery_note: null,
      created_at: now,
      resolved_at: null,
    };
    writeFileAtomic(memoPath, formatMemoFile(manifest, memo, attempt));
    manifest.memos.push(memo);
    message = formatChannelMessage(manifest, memo, attempt);
  }

  manifest.updated_at = now;
  writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileAtomic(paths.digestPath, renderDigest(manifest));

  const diffIndex = renderDiffIndex(manifest);
  let diffIndexPath: string | null = null;
  if (diffIndex !== null) {
    writeFileAtomic(paths.diffIndexPath, diffIndex);
    diffIndexPath = paths.diffIndexPath;
  }

  return {
    attempt,
    memo,
    message,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
    diff_index_path: diffIndexPath,
  };
}

/** Resolve an open Steering Memo while keeping the original failing attempt immutable. */
export function resolveSteeringMemo(input: ResolveSteeringMemoInput): ResolveSteeringMemoResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  const manifest = readManifest(paths);
  if (!MEMO_DISPOSITIONS.includes(input.disposition)) {
    throw new VerificationError(
      "verify.recovery-invalid",
      `disposition must be one of: ${MEMO_DISPOSITIONS.join(", ")}.`,
      { disposition: input.disposition },
    );
  }

  const memo = manifest.memos.find((m) => m.memo_id === input.memoId);
  if (memo === undefined) {
    throw new VerificationError("verify.memo-not-found", "Steering Memo not found in verification manifest.", {
      memo_id: input.memoId,
      manifest_path: paths.manifestPath,
    });
  }

  const requestedRecoveryAttemptId = input.recoveryAttemptId?.trim() || null;
  const requestedReason = input.reason?.trim() || null;

  if (memo.status === "resolved") {
    const sameResolution =
      memo.disposition === input.disposition &&
      memo.recovery_attempt_id === requestedRecoveryAttemptId &&
      memo.recovery_note === requestedReason;
    if (sameResolution) {
      return {
        memo,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
        replayed: true,
      };
    }
    throw new VerificationError("verify.memo-already-resolved", "Steering Memo is already resolved with a different disposition.", {
      memo_id: memo.memo_id,
      existing_disposition: memo.disposition,
      requested_disposition: input.disposition,
    });
  }

  let recoveryCpSha: string | null = null;
  let recoveryAttemptId: string | null = null;
  let recoveryNote: string | null = requestedReason;

  if (input.disposition === "fixed-and-reverified") {
    if (requestedRecoveryAttemptId === null) {
      throw new VerificationError(
        "verify.recovery-invalid",
        "fixed-and-reverified requires recoveryAttemptId pointing to an on-track attempt for the same CP.",
        { memo_id: memo.memo_id, disposition: input.disposition },
      );
    }
    const recovery = manifest.attempts.find((a) => a.attempt_id === requestedRecoveryAttemptId);
    if (recovery === undefined) {
      throw new VerificationError(
        "verify.recovery-invalid",
        "Recovery attempt does not exist in verification manifest.",
        { memo_id: memo.memo_id, recovery_attempt_id: requestedRecoveryAttemptId },
      );
    }
    if (recovery.verdict !== "on-track") {
      throw new VerificationError(
        "verify.recovery-invalid",
        "Recovery attempt must have verdict on-track.",
        { memo_id: memo.memo_id, recovery_attempt_id: recovery.attempt_id, verdict: recovery.verdict },
      );
    }
    if (normalizeCp(recovery.cp) !== normalizeCp(memo.cp)) {
      throw new VerificationError(
        "verify.recovery-invalid",
        "Recovery attempt must belong to the same checkpoint as the memo.",
        { memo_id: memo.memo_id, memo_cp: memo.cp, recovery_cp: recovery.cp },
      );
    }
    if (recovery.cp_sha.trim() === "") {
      throw new VerificationError(
        "verify.recovery-invalid",
        "Recovery attempt must carry a non-empty cp_sha.",
        { memo_id: memo.memo_id, recovery_attempt_id: recovery.attempt_id },
      );
    }
    recoveryAttemptId = recovery.attempt_id;
    recoveryCpSha = recovery.cp_sha;
  } else {
    if (requestedReason === null) {
      throw new VerificationError(
        "verify.recovery-invalid",
        `${input.disposition} requires a non-empty reason.`,
        { memo_id: memo.memo_id, disposition: input.disposition },
      );
    }
    recoveryNote = requestedReason;
  }

  const now = new Date().toISOString();
  memo.status = "resolved";
  memo.disposition = input.disposition;
  memo.recovery_attempt_id = recoveryAttemptId;
  memo.recovery_cp_sha = recoveryCpSha;
  memo.recovery_note = recoveryNote;
  memo.resolved_at = now;
  manifest.updated_at = now;

  if (existsSync(memo.memo_path)) {
    writeFileAtomic(memo.memo_path, resolveMemoFileWithResolution(memo));
  }
  writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileAtomic(paths.digestPath, renderDigest(manifest));

  return {
    memo,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
    replayed: false,
  };
}

/** Evaluate whether a plan satisfies its declared verification cadence and has no open Steering Memos. */
export function evaluateVerificationGate(input: EvaluateVerificationGateInput): VerificationGateResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  if (!input.planFilePath || !existsSync(input.planFilePath)) {
    return {
      applicable: false,
      ok: true,
      cadence: null,
      missing_checkpoints: [],
      open_memos: [],
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  let frontmatter: Record<string, unknown>;
  let body: string;
  try {
    const raw = readFileSync(input.planFilePath, "utf8");
    const split = extractFrontmatterAndBody(raw);
    body = split.body;
    frontmatter = split.frontmatter.trim() !== "" ? parseDocumentFrontmatter(split.frontmatter, input.planFilePath) : {};
  } catch {
    return {
      applicable: false,
      ok: true,
      cadence: null,
      missing_checkpoints: [],
      open_memos: [],
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  const { cadence, surface } = extractCadenceAndSurface(frontmatter);
  if (cadence === null || cadence === "final" || cadence === "external-e2e" || surface === "none") {
    return {
      applicable: false,
      ok: true,
      cadence,
      missing_checkpoints: [],
      open_memos: [],
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  if (cadence !== "sync-checkpoint" && cadence !== "async-sidecar") {
    return {
      applicable: false,
      ok: true,
      cadence,
      missing_checkpoints: [],
      open_memos: [],
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  const manifest = existsSync(paths.manifestPath) ? readManifest(paths) : null;
  const openMemos = scanOpenMemos(paths.steeringDir, manifest?.memos ?? []);
  const missingCheckpoints = missingCheckpointsFor(manifest, cadence, body);

  return {
    applicable: true,
    ok: openMemos.length === 0 && missingCheckpoints.length === 0,
    cadence,
    missing_checkpoints: missingCheckpoints,
    open_memos: openMemos,
    attempts_count: manifest?.attempts.length ?? 0,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
  };
}

/** Inspect verification state, disk-scanned open memos, and optional gate status. */
export function inspectVerification(input: InspectVerificationInput): InspectVerificationResult {
  const paths = evidencePaths(input.harnessRoot, input.workflowId);
  const exists = existsSync(paths.manifestPath);
  const manifest = exists ? readManifest(paths) : null;
  const openMemos = scanOpenMemos(paths.steeringDir, manifest?.memos ?? []);
  const gate =
    input.planFilePath !== undefined
      ? evaluateVerificationGate({
          harnessRoot: input.harnessRoot,
          workflowId: input.workflowId,
          planId: manifest?.plan_id ?? "",
          planFilePath: input.planFilePath,
        })
      : null;

  return {
    exists,
    evidence_root: paths.evidenceRoot,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
    diff_index_path: existsSync(paths.diffIndexPath) ? paths.diffIndexPath : null,
    manifest,
    open_memos: openMemos,
    gate,
  };
}

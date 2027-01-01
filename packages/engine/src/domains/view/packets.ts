import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import { isContainedPath, isSensitivePath } from "./paths.js";
import type {
  ViewEvidenceAttempt,
  ViewEvidenceScorecard,
  ViewEvidenceSummary,
  ViewFile,
  ViewFileKind,
  ViewPacket,
  ViewRoot,
  ViewRoots,
} from "./types.js";

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;
const MARKDOWN_EXT = /\.(?:md|markdown)$/i;
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_PRIORITY = [
  "goal-contract.md",
  "00-overview.md",
  "delivery-compass.md",
  "direction-lock.md",
  "digest.md",
  "report.md",
  "SKILL.md",
] as const;

type IndexedPacket = {
  packet: ViewPacket;
  dateKey: string;
  mtimeMs: number;
};

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function mtimeOf(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function kindFor(relPath: string): ViewFileKind | null {
  if (relPath.toLowerCase().endsWith(".json")) return null;
  if (/(?:^|\/)visual-compare\/index\.html?$/i.test(relPath)) return "report";
  if (MARKDOWN_EXT.test(relPath)) return "markdown";
  if (IMAGE_EXT.test(relPath)) return "image";
  if (/\.html?$/i.test(relPath)) return "prototype";
  return null;
}

function collectFiles(bundleDir: string, baseDir: string): ViewFile[] {
  const files: ViewFile[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === ".mstar") continue;
        walk(full);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      if (entry.name.toLowerCase() === "owner-decisions.md") continue;
      const relPath = relative(baseDir, full).replace(/\\/g, "/");
      const kind = kindFor(relPath);
      if (kind === null) continue;
      if (isSensitivePath(relPath)) continue;
      const mtimeMs = mtimeOf(full);
      files.push({
        relPath,
        kind,
        ...(kind === "prototype" ? { revision: entry.name.replace(/\.[^.]+$/, "") } : {}),
        ...(Number.isFinite(mtimeMs) && mtimeMs > 0 ? { mtimeMs } : {}),
      });
    }
  };
  walk(bundleDir);
  return files.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function childDirs(dir: string): string[] {
  if (!isDirectory(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.toLowerCase() !== ".mstar" && !isSensitivePath(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function orderFiles(files: ViewFile[]): ViewFile[] {
  const entry =
    ENTRY_PRIORITY.map((name) => files.find((file) => file.relPath === name)).find(Boolean) ??
    files.find((file) => file.kind === "markdown" && !file.relPath.includes("/")) ??
    files.find((file) => file.kind === "markdown");
  if (!entry) return files;
  return [entry, ...files.filter((file) => file !== entry)];
}

function firstHeadingTitle(
  bundleDir: string,
  fallback: string,
  candidates: readonly string[] = ENTRY_PRIORITY,
): string {
  for (const name of candidates) {
    const path = join(bundleDir, name);
    if (!existsSync(path) || !isContainedPath(bundleDir, path)) continue;
    const content = readFileSync(path, "utf8");
    const match = /^#\s+(.+)$/m.exec(content);
    if (match?.[1]) return match[1].replace(/`/g, "").trim();
  }
  return fallback;
}

function dateKeyFor(relPath: string): string {
  const match = /(20\d{2})-?(\d{2})-?(\d{2})/.exec(relPath);
  return match ? `${match[1]}${match[2]}${match[3]}` : "";
}

function comparePackets(a: IndexedPacket, b: IndexedPacket): number {
  if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  return b.packet.relPath.localeCompare(a.packet.relPath);
}

function stringField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isRegularContainedFile(bundleDir: string, path: string): boolean {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
  } catch {
    return false;
  }
  return isContainedPath(bundleDir, path);
}

function extraFileMtime(bundleDir: string, name: string): number {
  const path = join(bundleDir, name);
  if (!isRegularContainedFile(bundleDir, path)) return 0;
  return mtimeOf(path);
}

function hasDirectSteeringMemo(bundleDir: string): boolean {
  const steeringDir = join(bundleDir, "steering");
  let dirStat;
  try {
    dirStat = lstatSync(steeringDir);
  } catch {
    return false;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || !isContainedPath(bundleDir, steeringDir)) return false;
  let entries;
  try {
    entries = readdirSync(steeringDir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => {
    if (entry.isSymbolicLink() || !entry.isFile() || !MARKDOWN_EXT.test(entry.name)) return false;
    return isRegularContainedFile(steeringDir, join(steeringDir, entry.name));
  });
}

function parseSteeringOpenStatus(content: string): { open: boolean; memoId: string | null } {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
  if (fenced) {
    try {
      const parsed: unknown = parseYaml(frontmatter);
      if (typeof parsed === "object" && parsed !== null) {
        const data = parsed as Record<string, unknown>;
        const status = stringField(data.status);
        if (status?.toLowerCase() !== "open") return { open: false, memoId: null };
        return { open: true, memoId: stringField(data.memo_id) ?? null };
      }
    } catch {
      // see packages/engine/src/domains/workflow/verification.ts: fall back to header pattern scan when YAML fails to parse.
    }
  }
  const header = fenced ? frontmatter : body.split(/\r?\n##\s+/)[0] ?? "";
  const open = /^(?:[-*+]\s+)?(?:\*\*)?status(?:\*\*)?\s*:\s*["']?open["']?\s*$/im.test(header);
  if (!open) return { open: false, memoId: null };
  const idMatch = /^(?:[-*+]\s+)?(?:\*\*)?memo_id(?:\*\*)?\s*:\s*["']?([^"'\r\n]+?)["']?\s*$/im.exec(header);
  return { open: true, memoId: idMatch?.[1]?.trim() || null };
}

function countOpenMemos(bundleDir: string, files: readonly ViewFile[], manifestMemos: unknown): number {
  const openIds = new Set<string>();
  if (Array.isArray(manifestMemos)) {
    for (let i = 0; i < manifestMemos.length; i += 1) {
      const entry = manifestMemos[i];
      if (typeof entry !== "object" || entry === null) continue;
      const rec = entry as Record<string, unknown>;
      if (stringField(rec.status)?.toLowerCase() !== "open") continue;
      openIds.add(stringField(rec.memo_id) ?? `manifest-memo-${i}`);
    }
  }
  for (const file of files) {
    if (!file.relPath.startsWith("steering/") || file.kind !== "markdown") continue;
    const fullPath = join(bundleDir, file.relPath);
    if (!isContainedPath(bundleDir, fullPath)) continue;
    let content: string;
    let fd: number | undefined;
    try {
      fd = openSync(fullPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      if (!fstatSync(fd).isFile()) continue;
      content = readFileSync(fd, "utf8");
    } catch {
      continue;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    const check = parseSteeringOpenStatus(content);
    if (check.open) {
      const stem = file.relPath.replace(/^steering\//, "").replace(/\.(?:md|markdown)$/i, "");
      openIds.add(check.memoId ?? stem);
    }
  }
  return openIds.size;
}

type AttemptMeta = Partial<ViewEvidenceAttempt> & { recorded_at: string | null };
type ScorecardBody = Omit<ViewEvidenceScorecard, "attempt_id" | "cp" | "cp_sha" | "verdict" | "recorded_at" | "delta">;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function hasFiniteNumberFields(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => isFiniteNumber(record[key]));
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isScorecardClaim(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    isStringOrNull(value.goal_item) &&
    typeof value.dimension === "string" &&
    typeof value.goal_result === "string" &&
    typeof value.prototype_result === "string" &&
    typeof value.severity === "string" &&
    typeof value.evidence_tier === "string" &&
    isStringOrNull(value.pointer)
  );
}

function isScorecardOverDesignFinding(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return typeof value.severity === "string" && isStringOrNull(value.pointer) && isStringOrNull(value.summary);
}

function isScorecardConfidenceFactor(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return typeof value.name === "string" && hasFiniteNumberFields(value, ["weight", "raw_pct", "weighted_points"]);
}

function isScorecardSignals(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.surface === "string" &&
    typeof value.verdict === "string" &&
    typeof value.packet_truncated === "boolean" &&
    typeof value.shell_less === "boolean" &&
    (value.visual_captures_paired === null || typeof value.visual_captures_paired === "boolean") &&
    isFiniteNumber(value.design_metrics_hard_failures) &&
    isFiniteNumber(value.design_metrics_advisories) &&
    typeof value.has_prototype === "boolean"
  );
}

function isShallowScorecard(value: unknown): value is ScorecardBody {
  if (!isPlainRecord(value)) return false;
  if (typeof value.score_version !== "string" || typeof value.calibration_status !== "string") return false;
  if (!isFiniteNumber(value.health_pct)) return false;
  if (!(value.limiting_dimension === null || typeof value.limiting_dimension === "string")) return false;
  if (!isPlainRecord(value.dimensions)) return false;
  for (const dimension of Object.values(value.dimensions)) {
    if (!isPlainRecord(dimension)) return false;
    if (typeof dimension.status !== "string" || !isNumberOrNull(dimension.score) || !isFiniteNumber(dimension.weight)) {
      return false;
    }
  }
  const confidence = value.confidence;
  if (!isPlainRecord(confidence)) return false;
  if (
    !isFiniteNumber(confidence.pct) ||
    typeof confidence.tier !== "string" ||
    !isFiniteNumber(confidence.weighted_pct) ||
    !Array.isArray(confidence.factors) ||
    !confidence.factors.every(isScorecardConfidenceFactor)
  ) {
    return false;
  }
  if (!Array.isArray(value.caps)) return false;
  for (const cap of value.caps) {
    if (!isPlainRecord(cap)) return false;
    if (typeof cap.code !== "string" || !isFiniteNumber(cap.ceiling) || typeof cap.detail !== "string") return false;
  }
  const coverage = value.coverage;
  if (!isPlainRecord(coverage) || !hasFiniteNumberFields(coverage, ["owed", "reached", "compared", "pct"])) return false;
  const diagnostics = value.diagnostics;
  if (!isPlainRecord(diagnostics)) return false;
  const diagnosticsNumbers = [
    "claim_count",
    "missing_material_count",
    "blocker_mismatch_count",
    "weighted_mean_pct",
    "min_active_scored_dim",
    "sufficiency_ceiling",
  ];
  if (
    !hasFiniteNumberFields(diagnostics, diagnosticsNumbers) ||
    typeof diagnostics.has_abstained_dimension !== "boolean"
  ) {
    return false;
  }
  const input = value.input;
  if (!isPlainRecord(input)) return false;
  if (
    !Array.isArray(input.claims) ||
    !input.claims.every(isScorecardClaim) ||
    !isPlainRecord(input.coverage) ||
    !hasFiniteNumberFields(input.coverage, ["owed", "reached", "compared"]) ||
    !isScorecardSignals(input.signals) ||
    !Array.isArray(input.over_design_findings) ||
    !input.over_design_findings.every(isScorecardOverDesignFinding)
  ) {
    return false;
  }
  return true;
}

function projectAttemptMeta(rec: Record<string, unknown>): AttemptMeta {
  const meta: AttemptMeta = { recorded_at: stringField(rec.recorded_at) ?? null };
  const attemptId = stringField(rec.attempt_id);
  if (attemptId !== undefined) meta.attempt_id = attemptId;
  const cp = stringField(rec.cp);
  if (cp !== undefined) meta.cp = cp;
  const cpSha = stringField(rec.cp_sha);
  if (cpSha !== undefined) meta.cp_sha = cpSha;
  const verdict = stringField(rec.verdict);
  if (verdict !== undefined) meta.verdict = verdict;
  return meta;
}

function projectScorecard(attempts: unknown): ViewEvidenceScorecard | null {
  if (!Array.isArray(attempts)) return null;
  const scored: Array<{ meta: AttemptMeta; scorecard: ScorecardBody }> = [];
  for (const entry of attempts) {
    if (!isPlainRecord(entry)) continue;
    if (!isShallowScorecard(entry.scorecard)) continue;
    scored.push({ meta: projectAttemptMeta(entry), scorecard: entry.scorecard });
  }
  const latest = scored[scored.length - 1];
  if (latest === undefined) return null;
  const previous = scored[scored.length - 2];
  const delta = previous
    ? {
        health_delta: latest.scorecard.health_pct - previous.scorecard.health_pct,
        confidence_delta: latest.scorecard.confidence.pct - previous.scorecard.confidence.pct,
      }
    : null;
  return { ...latest.meta, ...latest.scorecard, delta } as ViewEvidenceScorecard;
}

function parseEvidence(
  bundleDir: string,
  files: readonly ViewFile[],
): { summary: ViewEvidenceSummary; updatedAt?: string } | undefined {
  const manifestPath = join(bundleDir, "manifest.json");
  if (!isRegularContainedFile(bundleDir, manifestPath)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const data = raw as Record<string, unknown>;
  const checkpoints = Array.isArray(data.declared_checkpoints)
    ? data.declared_checkpoints.filter((entry): entry is string => typeof entry === "string")
    : [];
  let verdict = stringField(data.verdict);
  let latestCheckpoint: string | undefined;
  let latestAttempt: ViewEvidenceAttempt | undefined;
  if (Array.isArray(data.attempts) && data.attempts.length > 0) {
    const latest = data.attempts[data.attempts.length - 1];
    if (isPlainRecord(latest)) {
      if (verdict === undefined) verdict = stringField(latest.verdict);
      latestCheckpoint = stringField(latest.cp);
      latestAttempt = projectAttemptMeta(latest) as ViewEvidenceAttempt;
    }
  }
  const openMemoCount = countOpenMemos(bundleDir, files, data.memos);
  return {
    summary: {
      verdict,
      verificationSurface: stringField(data.verification_surface),
      verificationCadence: stringField(data.verification_cadence),
      baseSha: stringField(data.base_sha),
      baseStatus: stringField(data.base_status),
      baseReason: stringField(data.base_reason),
      checkpoints,
      latestCheckpoint,
      openMemoCount,
      goalContractRevision: stringField(data.goal_contract_revision),
      prototypeRevision: stringField(data.prototype_revision),
      planPath: stringField(data.plan_path),
      ...(latestAttempt !== undefined ? { latestAttempt } : {}),
      scorecard: projectScorecard(data.attempts),
    },
    updatedAt: stringField(data.updated_at),
  };
}

function packetsForRoot(roots: ViewRoots, root: ViewRoot): IndexedPacket[] {
  const rootDir = roots[root];
  const packets: IndexedPacket[] = [];
  const add = (relPath: string, kind?: ViewPacket["kind"]): void => {
    if (isSensitivePath(relPath)) return;
    const bundleDir = realOrSelf(join(rootDir, relPath));
    if (!isDirectory(bundleDir)) return;
    const files = orderFiles(collectFiles(bundleDir, bundleDir));
    if (!files.some((file) => file.kind === "markdown" || file.kind === "prototype")) return;
    const parsedEvidence = root === "evidence" ? parseEvidence(bundleDir, files) : undefined;
    const openMemoCount =
      root === "evidence"
        ? parsedEvidence
          ? (parsedEvidence.summary.openMemoCount ?? 0)
          : countOpenMemos(bundleDir, files, undefined)
        : 0;
    let mtimeMs = mtimeOf(bundleDir);
    for (const file of files) mtimeMs = Math.max(mtimeMs, mtimeOf(join(bundleDir, file.relPath)));
    mtimeMs = Math.max(mtimeMs, extraFileMtime(bundleDir, "manifest.json"));
    mtimeMs = Math.max(mtimeMs, extraFileMtime(bundleDir, "owner-decisions.md"));
    const manifestUpdatedAt = parsedEvidence?.updatedAt;
    const parsedManifestMs = manifestUpdatedAt !== undefined ? Date.parse(manifestUpdatedAt) : Number.NaN;
    const hasValidManifestMs = Number.isFinite(parsedManifestMs);
    const effectiveMtimeMs = hasValidManifestMs ? Math.max(mtimeMs, parsedManifestMs) : mtimeMs;
    const updatedAt =
      Number.isFinite(effectiveMtimeMs) && effectiveMtimeMs > 0
        ? new Date(effectiveMtimeMs).toISOString()
        : (hasValidManifestMs ? new Date(parsedManifestMs).toISOString() : new Date(0).toISOString());
    packets.push({
      packet: {
        root,
        bundleId: `${root}:${relPath}`,
        title: firstHeadingTitle(bundleDir, relPath),
        relPath,
        bundleDir,
        files,
        ...(kind !== undefined ? { kind } : {}),
        ...(parsedEvidence ? { evidence: parsedEvidence.summary } : {}),
        openMemoCount,
        updatedAt,
      },
      dateKey: dateKeyFor(relPath),
      mtimeMs,
    });
  };
  const addStandalone = (date: string, name: string): void => {
    const relPath = `${date}/${name}`;
    const dateDir = realOrSelf(join(rootDir, date));
    const filePath = realOrSelf(join(rootDir, relPath));
    if (isSensitivePath(relPath) || !isContainedPath(dateDir, filePath) || !isFile(filePath)) return;
    const mtimeMs = mtimeOf(filePath);
    packets.push({
      packet: {
        root: "notes",
        bundleId: `notes:${relPath}`,
        title: firstHeadingTitle(dateDir, relPath, [name]),
        relPath,
        bundleDir: dateDir,
        files: [{ relPath: name, kind: "markdown" }],
        standalone: true,
        openMemoCount: 0,
        updatedAt: Number.isFinite(mtimeMs) && mtimeMs > 0 ? new Date(mtimeMs).toISOString() : new Date(0).toISOString(),
      },
      dateKey: dateKeyFor(relPath),
      mtimeMs,
    });
  };
  if (root === "notes") {
    for (const date of childDirs(rootDir)) {
      const dateDir = join(rootDir, date);
      for (const bundle of childDirs(dateDir)) {
        if (bundle === "skill-drafts") {
          const draftsRoot = join(dateDir, bundle);
          for (const slug of childDirs(draftsRoot)) {
            const skillPath = join(draftsRoot, slug, "SKILL.md");
            if (isRegularContainedFile(draftsRoot, skillPath)) {
              add(`${date}/skill-drafts/${slug}`, "skill-draft");
            }
          }
          continue;
        }
        add(`${date}/${bundle}`);
      }
      if (!DATE_DIR.test(date)) continue;
      let entries;
      try {
        entries = readdirSync(dateDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        // see packages/engine/src/domains/view/decisions.ts: date-directory receipt logs are generated history, not standalone notes.
        if (entry.name.toLowerCase() === "owner-decisions.md") continue;
        if (entry.isSymbolicLink() || !entry.isFile() || !MARKDOWN_EXT.test(entry.name)) continue;
        addStandalone(date, entry.name);
      }
    }
  } else if (root === "evidence") {
    for (const run of childDirs(rootDir)) {
      const runDir = join(rootDir, run);
      const plans: string[] = [];
      for (const plan of childDirs(runDir)) {
        const planDir = realOrSelf(join(runDir, plan));
        if (!isContainedPath(realOrSelf(runDir), planDir)) continue;
        if (!isRegularContainedFile(planDir, join(planDir, "manifest.json"))) continue;
        plans.push(plan);
      }
      const hasOwnManifest = isRegularContainedFile(runDir, join(runDir, "manifest.json"));
      if (plans.length === 0 || hasOwnManifest || hasDirectSteeringMemo(runDir)) add(run);
      for (const plan of plans) add(`${run}/${plan}`);
    }
  } else {
    for (const bundle of childDirs(rootDir)) add(bundle);
  }
  return packets.sort(comparePackets);
}

/** Build the packet index across all three view roots. */
export function buildPacketIndex(roots: ViewRoots): ViewPacket[] {
  return [
    ...packetsForRoot(roots, "notes"),
    ...packetsForRoot(roots, "iterations"),
    ...packetsForRoot(roots, "evidence"),
  ]
    .sort(comparePackets)
    .map((entry) => entry.packet);
}

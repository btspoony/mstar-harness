/**
 * see skills/mstar-knowledge/references/regression-promotion-loop.md — read-only drift miner:
 * clusters recurring drift signals (Steering Memos, issue occurrences, operator-supplied PR
 * findings) by root cause and maps each confirmed class to a constraint-ladder carrier.
 * No writes, no network, no child processes.
 */
import { closeSync, constants, existsSync, lstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import { redactDiagnosticText } from "../../kernel/redaction.js";

export const DRIFT_CARRIERS = ["remove", "test", "lint", "runtime", "prose", "skill"] as const;
export type DriftCarrier = (typeof DRIFT_CARRIERS)[number];

export type CuratedKnowledgeCandidate = Readonly<{
  path: string;
  title: string;
  suggestedName: string;
  category?: string;
  description?: string;
  coveredPaths?: readonly string[];
  sourceRefs?: readonly string[];
}>;

export type DriftIssueOccurrence = Readonly<{
  issueId: string;
  rootCauseKey: string;
  sourceIdentity: string;
  location?: string;
  observedBehavior?: string;
}>;

export type DriftPrFinding = Readonly<{
  rootCauseKey: string;
  pr: string;
  source?: string;
  location?: string;
  observedBehavior?: string;
}>;

export const DECISION_OVERRIDE_SIGNALS = ["override-recommended", "revise", "owner-note"] as const;
export type DecisionOverrideSignal = (typeof DECISION_OVERRIDE_SIGNALS)[number];

export type DecisionOverrideCandidate = Readonly<{
  bundleId: string;
  receiptId: string;
  decisionId: string;
  decisionKey: string;
  targetRevision: string;
  signals: readonly DecisionOverrideSignal[];
  selectedOption?: string;
  recommendedOption?: string;
  note?: string;
  decidedAt?: string;
  sourcePath: string;
  targetSketch: string;
}>;

export type DecisionOverrideReviewRecord = Readonly<{
  decisionId: string;
  receiptId: string;
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  reviewer: string;
  reason: string;
  reviewedAt: string;
}>;

export type DecisionOverrideReviewLedger = Readonly<{
  status: "missing" | "ok" | "corrupt";
  reviews: readonly DecisionOverrideReviewRecord[];
}>;

export type DecisionOverrideScanResult = Readonly<{
  decisionOverrides: readonly DecisionOverrideCandidate[];
  decisionsScanned: number;
  skippedDecisionBlocks: number;
  settledCount: number;
}>;

export type DriftMinerInput = Readonly<{
  harnessRoot: string;
  issueOccurrences?: readonly DriftIssueOccurrence[];
  prFindings?: readonly DriftPrFinding[];
  includeCuratedKnowledge?: boolean;
  includeDecisions?: boolean;
  knowledgeDir?: string;
}>;

export type DriftSkippedReason = "no-root-cause-key" | "single-occurrence" | "single-source";

export type DriftSkipped = Readonly<{
  rootCauseKey: string;
  count: number;
  distinctSources: number;
  reason: DriftSkippedReason;
}>;

export type DriftCandidate = Readonly<{
  rootCauseKey: string;
  count: number;
  distinctSources: number;
  sources: readonly string[];
  reviewers?: readonly string[];
  signals: Readonly<{ memos: number; issues: number; prFindings: number }>;
  carrier: DriftCarrier;
  targetSketch: string;
}>;

export type DriftMinerResult = Readonly<{
  candidates: readonly DriftCandidate[];
  skipped: readonly DriftSkipped[];
  curatedCandidates?: readonly CuratedKnowledgeCandidate[];
  decisionOverrides?: readonly DecisionOverrideCandidate[];
  totals: Readonly<{
    memosScanned: number;
    issuesScanned: number;
    prFindingsScanned: number;
    decisionsScanned?: number;
    skippedDecisionBlocks?: number;
  }>;
}>;

export class DriftMinerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DriftMinerError";
    this.code = code;
  }
}

const KEY_TOKEN_RE = /\b[a-z]{2,}(?:\.[a-z][a-z0-9-]+)+\b/g;
const RESERVED_KEY_SUFFIXES: Readonly<Record<string, true>> = {
  md: true, ts: true, tsx: true, js: true, jsx: true, mjs: true, cjs: true, json: true, yaml: true, yml: true, txt: true, sh: true,
};

export function normalizeRootCauseKey(value: string): string {
  return value.trim().toLowerCase();
}

export function extractRootCauseKey(text: string): string | undefined {
  for (const match of text.matchAll(KEY_TOKEN_RE)) {
    const token = match[0];
    const suffix = token.slice(token.lastIndexOf(".") + 1);
    if (RESERVED_KEY_SUFFIXES[suffix] === true) continue;
    return token;
  }
  return undefined;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

type ParsedMemo = Readonly<{
  frontMatter: ReadonlyMap<string, string>;
  finding: string;
  workflowId?: string;
}>;

function parseMemo(text: string): ParsedMemo {
  const normalized = text.replace(/\r\n/g, "\n");
  const frontMatter = new Map<string, string>();
  let body = normalized;
  if (normalized.startsWith("---\n")) {
    const closing = /\n---[ \t]*(?:\n|$)/.exec(normalized.slice(4));
    if (closing !== null) {
      const yaml = normalized.slice(4, 4 + closing.index);
      let parsed: unknown;
      try {
        parsed = parseYaml(yaml);
      } catch {
        parsed = null;
      }
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === "string") frontMatter.set(key, value.trim());
          else if (typeof value === "number" || typeof value === "boolean") frontMatter.set(key, String(value));
        }
      }
      body = normalized.slice(4 + closing.index + closing[0].length);
    }
  }
  const workflowMatch = /^\s*(?:-\s*)?workflow_id:\s*(.+?)\s*$/m.exec(body);
  const workflowId = workflowMatch?.[1] === undefined ? undefined : stripQuotes(workflowMatch[1]);
  const heading = /^##\s+Finding\s*$/m.exec(body);
  let finding = "";
  if (heading !== null) {
    const rest = body.slice(heading.index + heading[0].length);
    const nextHeading = /^##\s+/m.exec(rest);
    finding = (nextHeading === null ? rest : rest.slice(0, nextHeading.index)).trim();
  }
  return { frontMatter, finding, ...(workflowId !== undefined && workflowId !== "" ? { workflowId } : {}) };
}

function findMemoFiles(harnessRoot: string): string[] {
  const evidenceRoot = join(resolve(harnessRoot), "evidence");
  if (!existsSync(evidenceRoot)) return [];
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && basename(dir) === "steering" && /^memo-.+\.md$/i.test(entry.name)) files.push(full);
    }
  };
  walk(evidenceRoot);
  return files;
}

type MemoSignal = Readonly<{
  rootCauseKey: string | null;
  source: string;
  verdict: string | null;
  disposition: string | null;
}>;

function readMemos(harnessRoot: string): Readonly<{ scanned: number; signals: MemoSignal[] }> {
  const evidenceRoot = join(resolve(harnessRoot), "evidence");
  const files = findMemoFiles(harnessRoot);
  const signals = files.map((file): MemoSignal => {
    const parsed = parseMemo(readFileSync(file, "utf8"));
    const explicit = parsed.frontMatter.get("root_cause_key");
    const counterexample = parsed.frontMatter.get("counterexample");
    const rawKey = explicit !== undefined && explicit !== ""
      ? explicit
      : (counterexample !== undefined ? extractRootCauseKey(counterexample) : undefined) ?? extractRootCauseKey(parsed.finding);
    const directoryWorkflow = relative(evidenceRoot, file).split(sep)[0];
    const source = parsed.workflowId !== undefined && parsed.workflowId !== ""
      ? parsed.workflowId
      : directoryWorkflow !== undefined && directoryWorkflow !== ""
        ? directoryWorkflow
        : basename(file);
    return {
      rootCauseKey: rawKey === undefined ? null : normalizeRootCauseKey(rawKey),
      source,
      verdict: parsed.frontMatter.get("verdict") ?? null,
      disposition: parsed.frontMatter.get("disposition") ?? null,
    };
  });
  return { scanned: files.length, signals };
}

export function parsePrFindings(text: string): DriftPrFinding[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new DriftMinerError("audit.drift.pr-findings-invalid", "PR findings file is not valid JSON");
  }
  const record: unknown = Array.isArray(data) ? { findings: data } : data;
  if (record === null || typeof record !== "object" || !("findings" in record) || !Array.isArray(record.findings)) {
    throw new DriftMinerError("audit.drift.pr-findings-invalid", "PR findings file must be a JSON array or an object with a findings array");
  }
  const findings: unknown[] = record.findings;
  return findings.map((entry, index): DriftPrFinding => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new DriftMinerError("audit.drift.pr-findings-invalid", `findings[${index}] must be an object`);
    }
    const row = entry as Record<string, unknown>;
    const rootCauseKey = typeof row.rootCauseKey === "string" ? row.rootCauseKey.trim() : "";
    if (rootCauseKey === "") throw new DriftMinerError("audit.drift.pr-findings-invalid", `findings[${index}].rootCauseKey must be a non-empty string`);
    const pr = typeof row.pr === "number" && Number.isFinite(row.pr) ? String(row.pr) : typeof row.pr === "string" ? row.pr.trim() : "";
    if (pr === "") throw new DriftMinerError("audit.drift.pr-findings-invalid", `findings[${index}].pr must be a non-empty string or number`);
    const optionalText = (field: "source" | "location" | "observedBehavior"): string | undefined => {
      const value = row[field];
      if (value === undefined) return undefined;
      if (typeof value !== "string" || value.trim() === "") {
        throw new DriftMinerError("audit.drift.pr-findings-invalid", `findings[${index}].${field} must be a non-empty string`);
      }
      return value.trim();
    };
    const source = optionalText("source");
    const location = optionalText("location");
    const observedBehavior = optionalText("observedBehavior");
    return {
      rootCauseKey: normalizeRootCauseKey(rootCauseKey),
      pr,
      ...(source !== undefined ? { source } : {}),
      ...(location !== undefined ? { location } : {}),
      ...(observedBehavior !== undefined ? { observedBehavior } : {}),
    };
  });
}

export function readPrFindings(filePath: string): DriftPrFinding[] {
  if (!existsSync(filePath)) {
    throw new DriftMinerError("audit.drift.pr-findings-missing", `PR findings file not found: ${filePath}`);
  }
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : "read failed");
    throw new DriftMinerError("audit.drift.pr-findings-missing", `PR findings file unreadable (${reason}): ${filePath}`);
  }
  return parsePrFindings(text);
}

type Cluster = {
  rootCauseKey: string;
  count: number;
  sources: Set<string>;
  reviewers: Set<string>;
  memos: number;
  issues: number;
  prFindings: number;
  locations: Set<string>;
};

function slugFromKey(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug !== "" ? slug : "promoted-drift";
}

function carrierFor(rootCauseKey: string, locations: readonly string[]): DriftCarrier {
  const dotSegments = rootCauseKey.split(".");
  const first = dotSegments[0];
  if (first === "lint" || dotSegments.includes("lint")) return "lint";
  if (first === "test" || dotSegments.includes("test")) return "test";
  if (first === "remove" || dotSegments.includes("remove")) return "remove";
  if (first === "verify" || first === "runtime" || first === "state" || first === "store") return "runtime";
  for (const location of locations) {
    if (/(^|\/)tests?\//.test(location) || /\.test\.[cm]?[jt]sx?$/.test(location)) return "test";
  }
  const tokens = rootCauseKey.split(/[._-]+/);
  if (
    first === "skill" ||
    tokens.includes("skill") ||
    tokens.includes("workflow") ||
    tokens.includes("judgment") ||
    tokens.includes("procedure")
  ) {
    return "skill";
  }
  return "prose";
}

function targetSketchFor(carrier: DriftCarrier, rootCauseKey: string, location: string | undefined): string {
  if (location === undefined || location === "") {
    if (carrier === "prose") return `REVIEW.md: add a one-line rule preventing ${rootCauseKey}`;
    if (carrier === "skill") {
      return `.agents/skills/${slugFromKey(rootCauseKey)}/SKILL.md: draft a repo skill via mstar skill-draft generate --name ${slugFromKey(rootCauseKey)} --from-drift <file> --key ${rootCauseKey}`;
    }
    return `unresolved target \u2014 ${carrier} rule for ${rootCauseKey}; locate the target file before promotion`;
  }
  const prefix = `${location}: `;
  switch (carrier) {
    case "remove":
      return `${prefix}remove the choice that allows ${rootCauseKey}`;
    case "test":
      return `${prefix}add a regression test that fails on ${rootCauseKey}`;
    case "lint":
      return `${prefix}add a lint rule that rejects ${rootCauseKey}`;
    case "runtime":
      return `${prefix}assert the observed value on the path that detects ${rootCauseKey}`;
    case "prose":
      return `${prefix}add a one-line rule preventing ${rootCauseKey}`;
    case "skill":
      return `${prefix}draft a repo skill (.agents/skills/${slugFromKey(rootCauseKey)}/SKILL.md) via mstar skill-draft generate --name ${slugFromKey(rootCauseKey)} --from-drift <file> --key ${rootCauseKey}`;
  }
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  return items.length > 0 ? items : undefined;
}

function scanCuratedKnowledge(knowledgeDir: string): CuratedKnowledgeCandidate[] {
  const root = resolve(knowledgeDir);
  if (!existsSync(root)) return [];
  const results: CuratedKnowledgeCandidate[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      let text: string;
      try {
        text = readFileSync(full, "utf8").replace(/\r\n/g, "\n");
      } catch {
        continue;
      }
      if (!text.startsWith("---\n")) continue;
      const closing = /\n---[ \t]*(?:\n|$)/.exec(text.slice(4));
      if (closing === null) continue;
      let parsed: unknown;
      try {
        parsed = parseYaml(text.slice(4, 4 + closing.index));
      } catch {
        continue;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const fm = parsed as Record<string, unknown>;
      if (fm.promote_candidate !== true) continue;
      const body = text.slice(4 + closing.index + closing[0].length);
      const heading = /^#\s+(.+)$/m.exec(body);
      const relPath = relative(root, full).split(sep).join("/");
      const stem = basename(entry.name, ".md");
      const title = typeof fm.title === "string" && fm.title.trim() !== ""
        ? fm.title.trim()
        : heading?.[1]?.trim() || stem;
      const category = typeof fm.category === "string" && fm.category.trim() !== "" ? fm.category.trim() : undefined;
      const description = typeof fm.description === "string" && fm.description.trim() !== "" ? fm.description.trim() : undefined;
      const coveredPaths = stringList(fm.covered_paths) ?? stringList(fm.affected_paths);
      const sourceRefs = stringList(fm.source_refs) ?? stringList(fm.related);
      results.push({
        path: relPath,
        title,
        suggestedName: slugFromKey(stem),
        ...(category !== undefined ? { category } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(coveredPaths !== undefined ? { coveredPaths } : {}),
        ...(sourceRefs !== undefined ? { sourceRefs } : {}),
      });
    }
  };
  walk(root);
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

const RECORD_BLOCK = /```yaml\n([\s\S]*?)\n```/g;

export const DECISION_OVERRIDE_REVIEWS_FILE = "decision-override-reviews.json";

function isDecisionOverrideReviewRecord(value: unknown): value is DecisionOverrideReviewRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return ["decisionId", "receiptId", "bundleId", "decisionKey", "targetRevision", "reviewer", "reason", "reviewedAt"]
    .every((key) => typeof row[key] === "string" && (row[key] as string).trim() !== "");
}

/** see packages/engine/src/domains/run/drift-miner.ts (scanDecisionOverrides) — append-only settlement ledger; missing or corrupt fails open with no reviews. */
export function readDecisionOverrideReviewLedger(harnessRoot: string): DecisionOverrideReviewLedger {
  const filePath = join(resolve(harnessRoot), DECISION_OVERRIDE_REVIEWS_FILE);
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    return { status: "missing", reviews: [] };
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return { status: "corrupt", reviews: [] };
  const content = readRegularNoFollow(filePath);
  if (content === null) return { status: "corrupt", reviews: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { status: "corrupt", reviews: [] };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { status: "corrupt", reviews: [] };
  const root = parsed as Record<string, unknown>;
  if (root.version !== 1 || !Array.isArray(root.reviews)) return { status: "corrupt", reviews: [] };
  const reviews: DecisionOverrideReviewRecord[] = [];
  for (const entry of root.reviews) {
    if (!isDecisionOverrideReviewRecord(entry)) return { status: "corrupt", reviews: [] };
    reviews.push(entry);
  }
  return { status: "ok", reviews };
}

function settlementTripleKey(record: { decisionId: string; receiptId: string; targetRevision: string }): string {
  return `${record.decisionId}\0${record.receiptId}\0${record.targetRevision}`;
}

function readRegularNoFollow(filePath: string): string | null {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return null;
  let fd: number | undefined;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    return readFileSync(fd, "utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function decisionOptionSlug(label: string, fallbackIndex: number): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : `option-${fallbackIndex + 1}`;
}

type SiblingDecisionMeta = Readonly<{
  recommended?: string;
  optionIds: ReadonlySet<string>;
  uniqueLowerOptionIds: ReadonlyMap<string, string>;
}>;

function decisionOptionMeta(rawOptions: unknown): SiblingDecisionMeta | undefined {
  if (!Array.isArray(rawOptions)) return undefined;
  const usedIds = new Set<string>();
  const lowerCandidates = new Map<string, string | null>();
  let recommended: string | undefined;
  for (let index = 0; index < rawOptions.length; index += 1) {
    const entry = rawOptions[index];
    let id: string | undefined;
    let label: string | undefined;
    let isRecommended = false;
    if (typeof entry === "string") {
      label = entry.trim() === "" ? undefined : entry.trim();
      if (label === undefined) continue;
    } else if (entry !== null && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const rawLabel = typeof record.label === "string" ? record.label.trim() : "";
      const rawId = typeof record.id === "string" ? record.id.trim() : "";
      label = rawLabel !== "" ? rawLabel : rawId !== "" ? rawId : undefined;
      if (label === undefined) continue;
      id = rawId !== "" ? rawId : undefined;
      isRecommended = record.recommended === true;
    } else {
      continue;
    }
    let resolvedId = id ?? decisionOptionSlug(label, index);
    if (usedIds.has(resolvedId)) {
      let suffix = 2;
      while (usedIds.has(`${resolvedId}-${suffix}`)) suffix += 1;
      resolvedId = `${resolvedId}-${suffix}`;
    }
    usedIds.add(resolvedId);
    const normalized = resolvedId.toLowerCase();
    lowerCandidates.set(normalized, lowerCandidates.has(normalized) ? null : resolvedId);
    if (isRecommended && recommended === undefined) recommended = resolvedId;
  }
  if (usedIds.size === 0) return undefined;
  const uniqueLowerOptionIds = new Map<string, string>();
  for (const [lower, exact] of lowerCandidates) {
    if (exact !== null) uniqueLowerOptionIds.set(lower, exact);
  }
  return { ...(recommended !== undefined ? { recommended } : {}), optionIds: usedIds, uniqueLowerOptionIds };
}

function readSiblingDecisionMeta(bundleDir: string): Map<string, SiblingDecisionMeta> {
  const metas = new Map<string, SiblingDecisionMeta>();
  for (const name of ["goal-contract.md", "delivery-compass.md"]) {
    const text = readRegularNoFollow(join(bundleDir, name));
    if (text === null) continue;
    const { frontmatter, fenced } = extractFrontmatterAndBody(text);
    if (!fenced) continue;
    let parsed: unknown;
    try {
      parsed = parseYaml(frontmatter);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const decisions = (parsed as Record<string, unknown>).decisions;
    if (!Array.isArray(decisions)) continue;
    for (const entry of decisions) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const key = typeof item.key === "string" ? item.key.trim() : typeof item.id === "string" ? item.id.trim() : "";
      if (key === "") continue;
      const meta = decisionOptionMeta(item.options);
      if (meta !== undefined) metas.set(key, meta);
    }
    break;
  }
  return metas;
}

function makeBuiltinMeta(recommended: string, ids: readonly string[]): SiblingDecisionMeta {
  return {
    recommended,
    optionIds: new Set(ids),
    uniqueLowerOptionIds: new Map(ids.map((id) => [id.toLowerCase(), id])),
  };
}

const BUILTIN_APPROVE_META = makeBuiltinMeta("approve", ["approve", "request-changes"]);
const BUILTIN_STEERING_META = makeBuiltinMeta("fix-reverify", ["fix-reverify", "owner-waive", "reopen-plan"]);
const BUILTIN_PROMOTE_META = makeBuiltinMeta("approve-promote", ["approve-promote", "keep-as-knowledge", "dismiss"]);

function builtinDecisionMeta(decisionKey: string): SiblingDecisionMeta | undefined {
  if (decisionKey === "approve") return BUILTIN_APPROVE_META;
  if (decisionKey.startsWith("steering:")) return BUILTIN_STEERING_META;
  if (decisionKey.startsWith("promote:")) return BUILTIN_PROMOTE_META;
  return undefined;
}

type ParsedOwnerReceipt = Readonly<{
  decisionId: string;
  receiptId: string;
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  decidedAt: string;
  selectedOption?: string;
  note?: string;
  supersedes?: string;
  order: number;
}>;

function parseOwnerDecisionReceipts(content: string): { receipts: ParsedOwnerReceipt[]; skippedBlocks: number } {
  const normalized = content.replace(/\r\n/g, "\n");
  const receipts: ParsedOwnerReceipt[] = [];
  let skippedBlocks = 0;
  let order = 0;
  for (const match of normalized.matchAll(RECORD_BLOCK)) {
    let parsed: unknown;
    try {
      parsed = parseYaml(match[1]!);
    } catch {
      skippedBlocks += 1;
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      skippedBlocks += 1;
      continue;
    }
    const row = parsed as Record<string, unknown>;
    const str = (key: string): string | undefined =>
      typeof row[key] === "string" && row[key].trim() !== "" ? row[key].trim() : undefined;
    const decisionId = str("decision_id");
    const receiptId = str("receipt_id");
    const bundleId = str("bundle_id");
    const decisionKey = str("decision_key");
    const targetRevision = str("target_revision");
    const action = str("action");
    const decidedAt = str("decided_at");
    if (!decisionId || !receiptId || !bundleId || !decisionKey || !targetRevision || !action || !decidedAt) {
      skippedBlocks += 1;
      continue;
    }
    const selectedOption = str("selected_option");
    const note = str("note");
    const supersedes = str("supersedes");
    receipts.push({
      decisionId,
      receiptId,
      bundleId,
      decisionKey,
      targetRevision,
      action,
      decidedAt,
      ...(selectedOption !== undefined ? { selectedOption } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(supersedes !== undefined ? { supersedes } : {}),
      order,
    });
    order += 1;
  }
  return { receipts, skippedBlocks };
}

function selectActiveReceipts(receipts: readonly ParsedOwnerReceipt[]): ParsedOwnerReceipt[] {
  const supersededIds = new Set(
    receipts.map((record) => record.supersedes).filter((id): id is string => id !== undefined),
  );
  const latestByKey = new Map<string, ParsedOwnerReceipt>();
  for (const record of receipts) {
    if (supersededIds.has(record.decisionId)) continue;
    const key = `${record.bundleId}\0${record.decisionKey}`;
    const existing = latestByKey.get(key);
    if (existing === undefined) {
      latestByKey.set(key, record);
      continue;
    }
    const existingTime = Date.parse(existing.decidedAt);
    const currentTime = Date.parse(record.decidedAt);
    const newer = Number.isFinite(existingTime) && Number.isFinite(currentTime)
      ? currentTime > existingTime || (currentTime === existingTime && record.order > existing.order)
      : record.decidedAt > existing.decidedAt || (record.decidedAt === existing.decidedAt && record.order > existing.order);
    if (newer) latestByKey.set(key, record);
  }
  return [...latestByKey.values()];
}

const SKIPPED_DECISION_DIRS = new Set([
  ".mstar",
  "_fixture",
  "fixture",
  "fixtures",
  "__fixtures__",
  "harness-template",
  "packets",
  "sealed",
]);

const SKIPPED_EVIDENCE_SUBDIRS = new Set([
  "notes",
  "evidence",
  "base",
  "captures",
  "steering",
]);

function shouldSkipDecisionDir(lane: "notes" | "evidence", name: string, depth: number): boolean {
  const lower = name.toLowerCase();
  if (SKIPPED_DECISION_DIRS.has(lower)) return true;
  if (lane === "evidence" && depth > 0) {
    if (SKIPPED_EVIDENCE_SUBDIRS.has(lower)) return true;
    if (lower.startsWith("cp-") || name.startsWith("_")) return true;
  }
  return false;
}

function findDecisionFiles(harnessRoot: string): string[] {
  const root = resolve(harnessRoot);
  const files: string[] = [];
  const walk = (dir: string, lane: "notes" | "evidence", depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (shouldSkipDecisionDir(lane, entry.name, depth)) continue;
        walk(full, lane, depth + 1);
      } else if (entry.isFile() && entry.name === "owner-decisions.md") {
        files.push(full);
      }
    }
  };
  for (const lane of ["notes", "evidence"] as const) {
    const laneDir = join(root, lane);
    let stat;
    try {
      stat = lstatSync(laneDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    walk(laneDir, lane, 0);
  }
  return files;
}

/**
 * Scan `{HARNESS_DIR}/{notes,evidence}` for active `owner-decisions.md` receipts
 * without following symlinks, surfacing recommended-option overrides, revisions,
 * and sanitized owner notes for OD-4 review.
 */
export function scanDecisionOverrides(harnessRoot: string): DecisionOverrideScanResult {
  const root = resolve(harnessRoot);
  const files = findDecisionFiles(root);
  const settledTriples = new Set(readDecisionOverrideReviewLedger(root).reviews.map(settlementTripleKey));
  const decisionOverrides: DecisionOverrideCandidate[] = [];
  let decisionsScanned = 0;
  let skippedDecisionBlocks = 0;
  let settledCount = 0;

  for (const file of files) {
    const content = readRegularNoFollow(file);
    if (content === null) continue;
    const parsedReceipts = parseOwnerDecisionReceipts(content);
    skippedDecisionBlocks += parsedReceipts.skippedBlocks;
    const active = selectActiveReceipts(parsedReceipts.receipts);
    decisionsScanned += active.length;
    if (active.length === 0) continue;

    const bundleDir = dirname(file);
    const metaMap = readSiblingDecisionMeta(bundleDir);
    const sourcePath = relative(root, file).split(sep).join("/");

    for (const record of active) {
      const meta = metaMap.get(record.decisionKey) ?? builtinDecisionMeta(record.decisionKey);
      const recommendedOption = meta?.recommended;
      const resolveOptionId = (raw: string): string | undefined => {
        if (meta === undefined) return undefined;
        if (meta.optionIds.has(raw)) return raw;
        return meta.uniqueLowerOptionIds.get(raw.toLowerCase());
      };
      const actionOption = resolveOptionId(record.action);
      const selectedOption = record.selectedOption !== undefined
        ? resolveOptionId(record.selectedOption) ?? record.selectedOption
        : actionOption;
      const signals: DecisionOverrideSignal[] = [];
      const isOverride =
        recommendedOption !== undefined &&
        selectedOption !== undefined &&
        (meta !== undefined && meta.optionIds.has(selectedOption)
          ? selectedOption !== recommendedOption
          : selectedOption.toLowerCase() !== recommendedOption.toLowerCase());
      if (isOverride) {
        signals.push("override-recommended");
      }
      const lowerAction = record.action.toLowerCase();
      const lowerOption = selectedOption?.toLowerCase();
      if (
        lowerAction === "revise" ||
        lowerAction === "request-changes" ||
        lowerAction === "request-revision" ||
        lowerAction === "changes_requested" ||
        lowerOption === "request-changes"
      ) {
        signals.push("revise");
      }
      const sanitizedNote = record.note !== undefined ? redactDiagnosticText(record.note, sourcePath).trim() : undefined;
      if (sanitizedNote !== undefined && sanitizedNote !== "") {
        signals.push("owner-note");
      }
      if (signals.length === 0) continue;
      if (settledTriples.has(settlementTripleKey(record))) {
        settledCount += 1;
        continue;
      }

      const targetSketch = signals.includes("override-recommended") || signals.includes("revise")
        ? "{DECISIONS_DIR}/precedents/<yyyy-mm-dd>-<slug>.md: propose a principle tie-breaker or counter-example via OD-4 (or update {DECISIONS_DIR}/goals.md guardrail)"
        : "{DECISIONS_DIR}/goals.md: review owner note for a guardrail update or {DECISIONS_DIR}/principles.md counter-example via OD-4";

      decisionOverrides.push({
        bundleId: record.bundleId,
        receiptId: record.receiptId,
        decisionId: record.decisionId,
        decisionKey: record.decisionKey,
        targetRevision: record.targetRevision,
        signals,
        ...(selectedOption !== undefined ? { selectedOption } : {}),
        ...(recommendedOption !== undefined ? { recommendedOption } : {}),
        ...(sanitizedNote !== undefined && sanitizedNote !== "" ? { note: sanitizedNote } : {}),
        decidedAt: record.decidedAt,
        sourcePath,
        targetSketch,
      });
    }
  }

  decisionOverrides.sort(
    (a, b) =>
      a.sourcePath.localeCompare(b.sourcePath) ||
      a.bundleId.localeCompare(b.bundleId) ||
      a.decisionKey.localeCompare(b.decisionKey) ||
      a.receiptId.localeCompare(b.receiptId),
  );
  return { decisionOverrides, decisionsScanned, skippedDecisionBlocks, settledCount };
}

export function mineDriftCandidates(input: DriftMinerInput): DriftMinerResult {
  const clusters = new Map<string, Cluster>();
  const skipped: DriftSkipped[] = [];
  const add = (rootCauseKey: string, source: string, kind: "memos" | "issues" | "prFindings", location?: string, reviewer?: string): void => {
    const cluster = clusters.get(rootCauseKey) ?? {
      rootCauseKey,
      count: 0,
      sources: new Set<string>(),
      reviewers: new Set<string>(),
      memos: 0,
      issues: 0,
      prFindings: 0,
      locations: new Set<string>(),
    };
    cluster.count += 1;
    cluster.sources.add(source);
    cluster[kind] += 1;
    if (kind === "prFindings" && reviewer !== undefined && reviewer.trim() !== "") cluster.reviewers.add(reviewer.trim());
    if (location !== undefined && location.trim() !== "") cluster.locations.add(location.trim());
    clusters.set(rootCauseKey, cluster);
  };

  const memos = readMemos(input.harnessRoot);
  let keylessCount = 0;
  const keylessSources = new Set<string>();
  for (const memo of memos.signals) {
    if (memo.rootCauseKey === null) {
      keylessCount += 1;
      keylessSources.add(memo.source);
      continue;
    }
    add(memo.rootCauseKey, memo.source, "memos");
  }
  if (keylessCount > 0) {
    skipped.push({ rootCauseKey: "", count: keylessCount, distinctSources: keylessSources.size, reason: "no-root-cause-key" });
  }

  const issueOccurrences = input.issueOccurrences ?? [];
  for (const occurrence of issueOccurrences) {
    const rootCauseKey = normalizeRootCauseKey(occurrence.rootCauseKey);
    if (rootCauseKey === "") continue;
    add(rootCauseKey, `${occurrence.issueId}:${occurrence.sourceIdentity}`, "issues", occurrence.location);
  }

  const prFindings = input.prFindings ?? [];
  for (const finding of prFindings) {
    const rootCauseKey = normalizeRootCauseKey(finding.rootCauseKey);
    if (rootCauseKey === "") continue;
    add(rootCauseKey, finding.pr, "prFindings", finding.location, finding.source);
  }

  const candidates: DriftCandidate[] = [];
  for (const cluster of clusters.values()) {
    const distinctSources = cluster.sources.size;
    if (cluster.count < 2) {
      skipped.push({ rootCauseKey: cluster.rootCauseKey, count: cluster.count, distinctSources, reason: "single-occurrence" });
      continue;
    }
    if (distinctSources < 2) {
      skipped.push({ rootCauseKey: cluster.rootCauseKey, count: cluster.count, distinctSources, reason: "single-source" });
      continue;
    }
    const locations = [...cluster.locations].sort();
    const carrier = carrierFor(cluster.rootCauseKey, locations);
    candidates.push({
      rootCauseKey: cluster.rootCauseKey,
      count: cluster.count,
      distinctSources,
      sources: [...cluster.sources].sort(),
      ...(cluster.reviewers.size > 0 ? { reviewers: [...cluster.reviewers].sort() } : {}),
      signals: { memos: cluster.memos, issues: cluster.issues, prFindings: cluster.prFindings },
      carrier,
      targetSketch: targetSketchFor(carrier, cluster.rootCauseKey, locations[0]),
    });
  }

  candidates.sort((a, b) => a.rootCauseKey.localeCompare(b.rootCauseKey));
  skipped.sort((a, b) => a.rootCauseKey.localeCompare(b.rootCauseKey) || a.reason.localeCompare(b.reason));
  const curatedCandidates = input.includeCuratedKnowledge === true && input.knowledgeDir !== undefined
    ? scanCuratedKnowledge(input.knowledgeDir)
    : undefined;
  const decisionScan = input.includeDecisions === true
    ? scanDecisionOverrides(input.harnessRoot)
    : undefined;
  return {
    candidates,
    skipped,
    ...(curatedCandidates !== undefined ? { curatedCandidates } : {}),
    ...(decisionScan !== undefined ? { decisionOverrides: decisionScan.decisionOverrides } : {}),
    totals: {
      memosScanned: memos.scanned,
      issuesScanned: issueOccurrences.length,
      prFindingsScanned: prFindings.length,
      ...(decisionScan !== undefined
        ? {
            decisionsScanned: decisionScan.decisionsScanned,
            skippedDecisionBlocks: decisionScan.skippedDecisionBlocks,
          }
        : {}),
    },
  };
}

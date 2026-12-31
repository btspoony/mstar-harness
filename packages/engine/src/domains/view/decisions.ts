import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import { isContainedPath } from "./paths.js";
import type {
  AppendOwnerDecisionInput,
  OwnerDecisionRecord,
  OwnerDecisionState,
  ViewDecisionOption,
  ViewPacket,
  ViewPendingDecision,
} from "./types.js";

const DECISIONS_FILE = "owner-decisions.md";
const RECORD_BLOCK = /```yaml\r?\n([\s\S]*?)\r?\n```/g;

function frontmatterOf(content: string): Record<string, unknown> {
  const { frontmatter, fenced } = extractFrontmatterAndBody(content);
  if (!fenced) return {};
  const data = parseYaml(frontmatter);
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
}

function readFrontmatterFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    return frontmatterOf(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function prototypeRevisionToken(value: string): { token: string; rank: number } | null {
  const match = /(?:^|[-_.\s])p(\d+)$/i.exec(value);
  if (!match) return null;
  const rank = Number(match[1]);
  return { token: `p${rank}`, rank };
}

function prototypeRevisionRank(revision: string | undefined): number | null {
  if (revision === undefined) return null;
  return prototypeRevisionToken(revision)?.rank ?? null;
}

function highestPrototypeRevision(packet: ViewPacket): { token: string; rank: number } | null {
  let highest: { token: string; rank: number } | null = null;
  for (const file of packet.files) {
    if (file.kind !== "prototype" || file.revision === undefined || !file.relPath.startsWith("prototypes/")) continue;
    const parsed = prototypeRevisionToken(file.revision);
    if (parsed !== null && (highest === null || parsed.rank > highest.rank)) highest = parsed;
  }
  return highest;
}

function decisionsPath(bundleDir: string): string {
  const dir = realpathSync(bundleDir);
  const path = join(dir, DECISIONS_FILE);
  try {
    if (lstatSync(path).isSymbolicLink()) throw new Error("owner-decisions.md must not be a symbolic link");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (existsSync(path) && !isContainedPath(dir, path)) {
    throw new Error("owner-decisions.md escapes the selected bundle");
  }
  return path;
}

function readNoFollow(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function appendNoFollow(path: string, content: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf8");
  } finally {
    closeSync(fd);
  }
}

const TERMINAL_AUTHORED_STATUS_RECORD: Record<string, true> = {
  resolved: true,
  decided: true,
  closed: true,
  archived: true,
};

function optionSlug(label: string, fallbackIndex: number): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : `option-${fallbackIndex + 1}`;
}

function optionsOf(raw: unknown): ViewDecisionOption[] {
  if (!Array.isArray(raw)) return [];
  const options: ViewDecisionOption[] = [];
  const usedIds = new Set<string>();
  raw.forEach((entry, index) => {
    let id: string | undefined;
    let label: string | undefined;
    let recommended = false;
    if (typeof entry === "string") {
      label = nonEmptyString(entry);
      if (label === undefined) return;
    } else if (typeof entry === "object" && entry !== null) {
      const record = entry as Record<string, unknown>;
      label = nonEmptyString(record.label) ?? nonEmptyString(record.id);
      if (label === undefined) return;
      id = nonEmptyString(record.id);
      recommended = record.recommended === true;
    } else {
      return;
    }
    let resolvedId = id ?? optionSlug(label, index);
    if (usedIds.has(resolvedId)) {
      let suffix = 2;
      while (usedIds.has(`${resolvedId}-${suffix}`)) suffix += 1;
      resolvedId = `${resolvedId}-${suffix}`;
    }
    usedIds.add(resolvedId);
    options.push({ id: resolvedId, label, recommended });
  });
  return options;
}

function revisionOf(packet: ViewPacket): { contract: string; prototype: string } {
  const contractFile = packet.files.find((file) => file.relPath === "goal-contract.md" || file.relPath === "delivery-compass.md");
  const contractFm = contractFile ? readFrontmatterFile(join(packet.bundleDir, contractFile.relPath)) : {};
  const contract = nonEmptyString(contractFm.revision) ?? "r1";
  const inferred = highestPrototypeRevision(packet);
  const declared = nonEmptyString(contractFm.prototype_revision);
  let prototype: string;
  if (declared === undefined) {
    prototype = inferred?.token ?? "";
  } else {
    const declaredRank = prototypeRevisionRank(declared);
    prototype = inferred !== null && declaredRank !== null && inferred.rank > declaredRank ? inferred.token : declared;
  }
  return { contract, prototype };
}

function skillDraftRevision(packet: ViewPacket): string {
  const skillFile = packet.files.find((file) => file.relPath === "SKILL.md");
  const skillPath = skillFile ? join(packet.bundleDir, skillFile.relPath) : "";
  if (skillFile && isContainedPath(packet.bundleDir, skillPath) && existsSync(skillPath)) {
    try {
      const fm = frontmatterOf(readNoFollow(skillPath));
      return nonEmptyString(fm.revision) ?? "r1";
    } catch {
      return "r1";
    }
  }
  return "r1";
}

function targetRevisionFor(packet: ViewPacket): string {
  if (isSkillDraftPacket(packet)) return skillDraftRevision(packet);
  const { contract, prototype } = revisionOf(packet);
  if (packet.root === "evidence") {
    const goal = nonEmptyString(packet.evidence?.goalContractRevision) ?? "";
    const proto = nonEmptyString(packet.evidence?.prototypeRevision) ?? "";
    if (goal && proto) return `${goal}+${proto}`;
    if (goal) return goal;
    if (proto) return proto;
  }
  return prototype ? `${contract}+${prototype}` : contract;
}

/** Current target revision of a packet, independent of whether it has pending decisions. */
export function packetTargetRevision(packet: ViewPacket): string {
  return targetRevisionFor(packet);
}

function activeDecisions(packet: ViewPacket): OwnerDecisionRecord[] {
  return readOwnerDecisions(packet.bundleDir).active.filter((record) => record.bundleId === packet.bundleId);
}

function stringListOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter((item) => item !== "");
}

function isSkillDraftPacket(packet: ViewPacket): boolean {
  return (
    packet.root === "notes" &&
    (packet.kind === "skill-draft" || /^\d{4}-\d{2}-\d{2}\/skill-drafts\/[^/]+$/.test(packet.relPath))
  );
}

/** Extract authored choices, revision approval, open steering memos, and skill-draft promotions for a packet, decided or not. */
export function extractDecisions(packet: ViewPacket): ViewPendingDecision[] {
  if (packet.root === "iterations" || packet.standalone === true) return [];
  const targetRevision = targetRevisionFor(packet);
  const decisions: ViewPendingDecision[] = [];

  if (isSkillDraftPacket(packet)) {
    const skillFile = packet.files.find((file) => file.relPath === "SKILL.md");
    const skillPath = skillFile ? join(packet.bundleDir, skillFile.relPath) : "";
    if (skillFile && isContainedPath(packet.bundleDir, skillPath) && existsSync(skillPath)) {
      let content = "";
      try {
        content = readNoFollow(skillPath);
      } catch {
        content = "";
      }
      let fm: Record<string, unknown> = {};
      try {
        fm = frontmatterOf(content);
      } catch {
        fm = {};
      }
      const fallbackSlug = packet.relPath.split("/").at(-1) ?? packet.bundleId;
      const skillName = nonEmptyString(fm.name) ?? fallbackSlug;
      const draftRevision = nonEmptyString(fm.revision) ?? "r1";
      const draftKind = nonEmptyString(fm.kind);
      const syncCommit = nonEmptyString(fm.sync_commit);
      const description = nonEmptyString(fm.description);
      const sourceRefs = stringListOf(fm.source_refs);
      const coveredPaths = stringListOf(fm.covered_paths);
      const body = extractFrontmatterAndBody(content).body;
      const summary = description ?? body.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("#"));
      decisions.push({
        bundleId: packet.bundleId,
        decisionKey: `promote:${skillName}`,
        targetRevision: draftRevision,
        kind: "skill-promotion",
        title: `Promote skill: ${skillName}`,
        prompt: description ?? `Review draft SKILL.md for ${skillName} before promoting to .agents/skills/${skillName}/`,
        preview: {
          skillName,
          draftDir: packet.bundleDir,
          sourceRefs,
          coveredPaths,
          ...(draftKind !== undefined ? { draftKind } : {}),
          ...(syncCommit !== undefined ? { syncCommit } : {}),
          ...(summary !== undefined ? { summary } : {}),
        },
        options: [
          { id: "approve-promote", label: "Approve Promote", recommended: true },
          { id: "keep-as-knowledge", label: "Keep as Knowledge", recommended: false },
          { id: "dismiss", label: "Dismiss", recommended: false },
        ],
      });
    }
  }

  const foundContract = packet.files.find((file) => file.relPath === "goal-contract.md" || file.relPath === "delivery-compass.md");
  const contractFile = foundContract && isContainedPath(packet.bundleDir, join(packet.bundleDir, foundContract.relPath)) ? foundContract : undefined;
  if (contractFile) {
    const fm = readFrontmatterFile(join(packet.bundleDir, contractFile.relPath));
    const authored = Array.isArray(fm.decisions) ? fm.decisions : [];
    for (const entry of authored) {
      if (typeof entry !== "object" || entry === null) continue;
      const item = entry as Record<string, unknown>;
      const decisionKey = asString(item.key) ?? asString(item.id);
      if (!decisionKey) continue;
      const status = nonEmptyString(item.status)?.toLowerCase();
      if (status !== undefined && TERMINAL_AUTHORED_STATUS_RECORD[status]) continue;
      const authoredLock =
        asString(item.kind)?.toLowerCase() === "lock" || asString(item.type)?.toLowerCase() === "lock";
      const options = authoredLock ? [] : optionsOf(item.options);
      if (!authoredLock && options.length === 0) continue;
      const itemRevision =
        nonEmptyString(item.target_revision) ?? nonEmptyString(item.revision) ?? targetRevision;
      const rationale = nonEmptyString(item.rationale);
      decisions.push({
        bundleId: packet.bundleId,
        decisionKey,
        targetRevision: itemRevision,
        kind: authoredLock ? "lock" : "choice",
        title: asString(item.title) ?? decisionKey,
        prompt: asString(item.prompt) ?? "",
        ...(rationale !== undefined ? { rationale } : {}),
        options,
      });
    }
    const declared = asString(fm.prototype_revision);
    const declaredRank = prototypeRevisionRank(declared);
    const inferredRank = highestPrototypeRevision(packet)?.rank ?? null;
    const staleConfirmation =
      declared === undefined
        ? inferredRank !== null
        : declaredRank !== null && inferredRank !== null && inferredRank > declaredRank;
    const confirmed =
      (asString(fm.confirmation_status) === "owner-confirmed" && !staleConfirmation) ||
      asString(fm.status) === "locked";
    if (!confirmed) {
      const approvalFile = contractFile.relPath === "goal-contract.md" ? "goal-contract.md" : "delivery-compass.md";
      const title = approvalFile === "goal-contract.md" ? "Approve Goal Contract" : "Approve Delivery Compass";
      decisions.push({
        bundleId: packet.bundleId,
        decisionKey: "approve",
        targetRevision,
        kind: "approval",
        approvalFile,
        title,
        prompt: `Approve ${approvalFile} at ${targetRevision}.`,
        options: [
          { id: "approve", label: "Approve", recommended: true },
          { id: "request-changes", label: "Request changes", recommended: false },
        ],
      });
    }
  }

  if (packet.root === "evidence") {
    for (const file of packet.files) {
      if (!file.relPath.startsWith("steering/") || file.kind !== "markdown") continue;
      const steeringPath = join(packet.bundleDir, file.relPath);
      if (!isContainedPath(packet.bundleDir, steeringPath)) continue;
      const content = readFileSync(steeringPath, "utf8");
      let fm: Record<string, unknown> = {};
      try {
        fm = frontmatterOf(content);
      } catch {
        fm = {};
      }
      if (asString(fm.status) !== "open") continue;
      const memoId = asString(fm.memo_id) ?? file.relPath.replace(/^steering\//, "").replace(/\.md$/, "");
      const body = extractFrontmatterAndBody(content).body;
      const finding = /^##\s+Finding\s*$/m.exec(body);
      const promptText = finding ? body.slice(finding.index + finding[0].length).trim() : body.trim();
      decisions.push({
        bundleId: packet.bundleId,
        decisionKey: `steering:${memoId}`,
        targetRevision,
        kind: "steering",
        title: `Steering Memo ${memoId}`,
        prompt: promptText,
        options: [
          { id: "fix-reverify", label: "Fix and re-verify", recommended: true },
          { id: "owner-waive", label: "Owner waive", recommended: false },
          { id: "reopen-plan", label: "Reopen plan", recommended: false },
        ],
      });
    }
  }

  return decisions;
}

/** Extract authored choices, revision approval, and open steering memos that remain undecided. */
export function extractPendingDecisions(packet: ViewPacket): ViewPendingDecision[] {
  if (packet.root === "iterations" || packet.standalone === true) return [];
  const decided = activeDecisions(packet);
  return extractDecisions(packet).filter(
    (decision) =>
      !decided.some(
        (record) =>
          record.decisionKey === decision.decisionKey && record.targetRevision === decision.targetRevision,
      ),
  );
}

function formatReceiptId(ordinal: number): string {
  return `OD-${String(ordinal).padStart(3, "0")}`;
}

function parseRecord(data: Record<string, unknown>): OwnerDecisionRecord | null {
  const decisionId = asString(data.decision_id);
  const receiptId = asString(data.receipt_id);
  const bundleId = asString(data.bundle_id);
  const decisionKey = asString(data.decision_key);
  const targetRevision = asString(data.target_revision);
  const action = asString(data.action);
  const decidedAt = asString(data.decided_at);
  if (!decisionId || !receiptId || !bundleId || !decisionKey || !targetRevision || !action || !decidedAt) return null;
  const record: OwnerDecisionRecord = { decisionId, receiptId, bundleId, decisionKey, targetRevision, action, decidedAt };
  const selectedOption = asString(data.selected_option);
  const note = asString(data.note);
  const supersedes = asString(data.supersedes);
  if (selectedOption !== undefined) record.selectedOption = selectedOption;
  if (note !== undefined) record.note = note;
  if (supersedes !== undefined) record.supersedes = supersedes;
  return record;
}

function parseRecords(content: string): OwnerDecisionRecord[] {
  const records: OwnerDecisionRecord[] = [];
  for (const match of content.matchAll(RECORD_BLOCK)) {
    try {
      const data = parseYaml(match[1]!);
      if (typeof data !== "object" || data === null) continue;
      const record = parseRecord(data as Record<string, unknown>);
      if (record) records.push(record);
    } catch {
      continue;
    }
  }
  return records;
}

/** Read the append-only owner decision log and compute active (non-superseded) records. */
export function readOwnerDecisions(bundleDir: string): OwnerDecisionState {
  const path = decisionsPath(bundleDir);
  if (!existsSync(path)) return { records: [], active: [] };
  const records = parseRecords(readNoFollow(path));
  const superseded = new Set(records.map((record) => record.supersedes).filter((id): id is string => typeof id === "string"));
  return { records, active: records.filter((record) => !superseded.has(record.decisionId)) };
}

/** Remove one just-appended owner decision block when a post-append resolution fails. */
export function removeOwnerDecisionReceipt(bundleDir: string, decisionId: string): boolean {
  const path = decisionsPath(bundleDir);
  if (!existsSync(path)) return false;
  const existing = readNoFollow(path);
  const blockPattern = /## Owner decision\r?\n\r?\n```yaml\r?\n([\s\S]*?)\r?\n```/g;
  let next = existing;
  for (const match of existing.matchAll(blockPattern)) {
    let parsed: unknown;
    try {
      parsed = parseYaml(match[1]!);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) continue;
    if (asString((parsed as Record<string, unknown>).decision_id) !== decisionId) continue;
    const start = match.index ?? 0;
    const tail = existing.slice(start + match[0].length);
    next = tail.trim() === "" ? existing.slice(0, start) : existing.slice(0, start) + tail;
    break;
  }
  if (next === existing) return false;
  if (next.trim() === "# Owner Decisions") {
    rmSync(path, { force: true });
    return true;
  }
  writeFileSync(path, next, "utf8");
  return true;
}

/** Append one owner decision record to `owner-decisions.md`, preserving prior content. */
export function appendOwnerDecision(bundleDir: string, input: AppendOwnerDecisionInput): OwnerDecisionRecord {
  const path = decisionsPath(bundleDir);
  const existed = existsSync(path);
  const existing = existed ? readNoFollow(path) : "";
  const existingRecords = existed ? parseRecords(existing) : [];
  const record: OwnerDecisionRecord = {
    decisionId: `dec-${randomUUID()}`,
    receiptId: formatReceiptId(existingRecords.length + 1),
    bundleId: input.bundleId,
    decisionKey: input.decisionKey,
    targetRevision: input.targetRevision,
    action: input.action,
    decidedAt: new Date().toISOString(),
    ...(input.selectedOption !== undefined ? { selectedOption: input.selectedOption } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.supersedes !== undefined ? { supersedes: input.supersedes } : {}),
  };
  const lines = [
    "## Owner decision",
    "",
    "```yaml",
    `decision_id: ${JSON.stringify(record.decisionId)}`,
    `receipt_id: ${JSON.stringify(record.receiptId)}`,
    `bundle_id: ${JSON.stringify(record.bundleId)}`,
    `decision_key: ${JSON.stringify(record.decisionKey)}`,
    `target_revision: ${JSON.stringify(record.targetRevision)}`,
    `action: ${JSON.stringify(record.action)}`,
    ...(record.selectedOption !== undefined ? [`selected_option: ${JSON.stringify(record.selectedOption)}`] : []),
    ...(record.note !== undefined ? [`note: ${JSON.stringify(record.note)}`] : []),
    ...(record.supersedes !== undefined ? [`supersedes: ${JSON.stringify(record.supersedes)}`] : []),
    `decided_at: ${JSON.stringify(record.decidedAt)}`,
    "```",
    "",
    "",
  ];
  if (existed) {
    const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    appendNoFollow(path, separator + lines.join("\n"));
  } else {
    appendNoFollow(path, "# Owner Decisions\n\n" + lines.join("\n"));
  }
  return record;
}

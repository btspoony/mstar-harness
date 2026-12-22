import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { extractFrontmatterAndBody } from "../../kernel/document-frontmatter.js";
import type {
  AppendOwnerDecisionInput,
  OwnerDecisionRecord,
  OwnerDecisionState,
  ViewDecisionOption,
  ViewPacket,
  ViewPendingDecision,
} from "./types.js";

const DECISIONS_FILE = "owner-decisions.md";
const RECORD_BLOCK = /```yaml\n([\s\S]*?)\n```/g;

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

function optionsOf(raw: unknown): ViewDecisionOption[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null)
    .map((entry) => ({
      id: String(entry.id ?? ""),
      label: String(entry.label ?? entry.id ?? ""),
      recommended: entry.recommended === true,
    }));
}

function revisionOf(packet: ViewPacket): { contract: string; prototype: string } {
  const contractFile = packet.files.find((file) => file.relPath === "goal-contract.md" || file.relPath === "delivery-compass.md");
  const contractFm = contractFile ? readFrontmatterFile(join(packet.bundleDir, contractFile.relPath)) : {};
  const contract = asString(contractFm.revision) ?? "r1";
  const prototypes = packet.files.filter((file) => file.kind === "prototype" && file.revision);
  const latest = prototypes.map((file) => file.revision!).sort().at(-1) ?? asString(contractFm.prototype_revision) ?? "";
  return { contract, prototype: latest };
}

function targetRevisionFor(packet: ViewPacket): string {
  const { contract, prototype } = revisionOf(packet);
  if (packet.root === "evidence") {
    const goal = packet.evidence?.goalContractRevision ?? "";
    const proto = packet.evidence?.prototypeRevision ?? "";
    return `${goal}+${proto}`;
  }
  return prototype ? `${contract}+${prototype}` : contract;
}

function activeDecisions(packet: ViewPacket): OwnerDecisionRecord[] {
  return readOwnerDecisions(packet.bundleDir).active.filter((record) => record.bundleId === packet.bundleId);
}

/** Extract authored choices, revision approval, and open steering memos that remain undecided. */
export function extractPendingDecisions(packet: ViewPacket): ViewPendingDecision[] {
  const decided = activeDecisions(packet);
  const isDecided = (decisionKey: string): boolean =>
    decided.some((record) => record.decisionKey === decisionKey && record.targetRevision === targetRevisionFor(packet));
  const targetRevision = targetRevisionFor(packet);
  const pending: ViewPendingDecision[] = [];

  const contractFile = packet.files.find((file) => file.relPath === "goal-contract.md" || file.relPath === "delivery-compass.md");
  if (contractFile) {
    const fm = readFrontmatterFile(join(packet.bundleDir, contractFile.relPath));
    const decisions = Array.isArray(fm.decisions) ? fm.decisions : [];
    for (const entry of decisions) {
      if (typeof entry !== "object" || entry === null) continue;
      const item = entry as Record<string, unknown>;
      const decisionKey = asString(item.key) ?? asString(item.id);
      if (!decisionKey || isDecided(decisionKey)) continue;
      pending.push({
        bundleId: packet.bundleId,
        decisionKey,
        targetRevision,
        kind: "choice",
        title: asString(item.title) ?? decisionKey,
        prompt: asString(item.prompt) ?? "",
        options: optionsOf(item.options),
      });
    }
    const approvalKey = "approve";
    if (!isDecided(approvalKey)) {
      const title = contractFile.relPath === "goal-contract.md" ? "Approve Goal Contract" : "Approve Delivery Compass";
      pending.push({
        bundleId: packet.bundleId,
        decisionKey: approvalKey,
        targetRevision,
        kind: "approval",
        title,
        prompt: `Approve ${contractFile.relPath} at ${targetRevision}.`,
        options: [{ id: "approve", label: "Approve", recommended: true }],
      });
    }
  }

  if (packet.root === "evidence") {
    for (const file of packet.files) {
      if (!file.relPath.startsWith("steering/") || file.kind !== "markdown") continue;
      const content = readFileSync(join(packet.bundleDir, file.relPath), "utf8");
      const fm = frontmatterOf(content);
      if (asString(fm.status) !== "open") continue;
      const memoId = asString(fm.memo_id) ?? file.relPath.replace(/^steering\//, "").replace(/\.md$/, "");
      const decisionKey = `steering:${memoId}`;
      if (isDecided(decisionKey)) continue;
      const body = extractFrontmatterAndBody(content).body;
      const finding = /^##\s+Finding\s*$/m.exec(body);
      const promptText = finding ? body.slice(finding.index + finding[0].length).trim() : body.trim();
      pending.push({
        bundleId: packet.bundleId,
        decisionKey,
        targetRevision,
        kind: "steering",
        title: `Steering Memo ${memoId}`,
        prompt: promptText,
        options: [
          { id: "resolve", label: "Resolve", recommended: true },
          { id: "defer", label: "Defer", recommended: false },
        ],
      });
    }
  }

  return pending;
}

function parseRecord(data: Record<string, unknown>): OwnerDecisionRecord | null {
  const decisionId = asString(data.decision_id);
  const bundleId = asString(data.bundle_id);
  const decisionKey = asString(data.decision_key);
  const targetRevision = asString(data.target_revision);
  const action = asString(data.action);
  const decidedAt = asString(data.decided_at);
  if (!decisionId || !bundleId || !decisionKey || !targetRevision || !action || !decidedAt) return null;
  const record: OwnerDecisionRecord = { decisionId, bundleId, decisionKey, targetRevision, action, decidedAt };
  const selectedOption = asString(data.selected_option);
  const note = asString(data.note);
  const supersedes = asString(data.supersedes);
  if (selectedOption !== undefined) record.selectedOption = selectedOption;
  if (note !== undefined) record.note = note;
  if (supersedes !== undefined) record.supersedes = supersedes;
  return record;
}

/** Read the append-only owner decision log and compute active (non-superseded) records. */
export function readOwnerDecisions(bundleDir: string): OwnerDecisionState {
  const path = join(bundleDir, DECISIONS_FILE);
  if (!existsSync(path)) return { records: [], active: [] };
  const content = readFileSync(path, "utf8");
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
  const superseded = new Set(records.map((record) => record.supersedes).filter((id): id is string => typeof id === "string"));
  return { records, active: records.filter((record) => !superseded.has(record.decisionId)) };
}

/** Append one owner decision record to `owner-decisions.md`, preserving prior content. */
export function appendOwnerDecision(bundleDir: string, input: AppendOwnerDecisionInput): OwnerDecisionRecord {
  const record: OwnerDecisionRecord = {
    decisionId: `dec-${randomUUID()}`,
    bundleId: input.bundleId,
    decisionKey: input.decisionKey,
    targetRevision: input.targetRevision,
    action: input.action,
    decidedAt: new Date().toISOString(),
    ...(input.selectedOption !== undefined ? { selectedOption: input.selectedOption } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.supersedes !== undefined ? { supersedes: input.supersedes } : {}),
  };
  const path = join(bundleDir, DECISIONS_FILE);
  const header = existsSync(path) ? "" : "# Owner Decisions\n\n";
  const lines = [
    "## Owner decision",
    "",
    "```yaml",
    `decision_id: ${JSON.stringify(record.decisionId)}`,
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
  if (existsSync(path)) {
    const existing = readFileSync(path, "utf8");
    const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    appendFileSync(path, separator + lines.join("\n"), "utf8");
  } else {
    writeFileSync(path, header + lines.join("\n"), "utf8");
  }
  return record;
}

import { createHash } from "node:crypto";
import { dirname } from "node:path";
import {
  appendOwnerDecision,
  buildPacketIndex,
  extractDecisions,
  extractPendingDecisions,
  readOwnerDecisions,
  type OwnerDecisionRecord,
  type ViewDecisionOption,
  type ViewFileKind,
  type ViewPacket,
  type ViewPendingDecision,
  type ViewRoots,
} from "@mstar-harness/engine/view";
import type { SandboxCapability } from "./security.js";

/** A packet file path relative to its view root: `<packet relPath>/<file>`. */
export type ClientViewFile = {
  relPath: string;
  kind: ViewFileKind;
  revision?: string;
  sandboxCapability?: string;
};

export type ClientPacket = Omit<ViewPacket, "files" | "bundleDir"> & {
  pendingCount: number;
  files: ClientViewFile[];
};

export type ClientDecision = ViewPendingDecision & { id: string };

export type PacketCatalog = {
  packets: ClientPacket[];
  capabilities: SandboxCapability[];
  decisions: ClientDecision[];
  allDecisions: ClientDecision[];
};

export type ViewTargetSelection =
  | { ok: true; packets: ClientPacket[]; decisions: ClientDecision[]; allDecisions: ClientDecision[] }
  | { ok: false; refusal: DecisionRefusal };

export type DecisionInput = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note?: string;
  supersedesDecisionId?: string;
};

export type DecisionRefusal = {
  status: number;
  code: string;
  path: string;
  reason: string;
  recovery: string;
};

export type DecisionAppendResult =
  | { ok: true; receipt: OwnerDecisionRecord; records: OwnerDecisionRecord[] }
  | { ok: false; refusal: DecisionRefusal };

const DECISION_ID_SEPARATOR = "::";
const ACTION_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ALLOWED_KEYS = new Set([
  "bundleId",
  "decisionKey",
  "targetRevision",
  "action",
  "selectedOption",
  "note",
  "supersedesDecisionId",
]);

function capabilityFor(secret: string, bundleId: string, prototypeDir: string): string {
  return `cap-${createHash("sha256").update(`${secret}\0${bundleId}\0${prototypeDir}`).digest("hex").slice(0, 32)}`;
}

function prototypeDirOf(relPath: string): string {
  const dir = dirname(relPath).replace(/\\/g, "/");
  return dir === "" ? "." : dir;
}

function decisionIdFor(decision: ViewPendingDecision): string {
  return `${decision.bundleId}${DECISION_ID_SEPARATOR}${decision.decisionKey}`;
}

/**
 * Narrow a packet catalog to one exact bundle id/relPath or a unique title
 * substring; an absent target keeps the whole catalog.
 */
export function selectViewTarget(catalog: PacketCatalog, target: string | undefined): ViewTargetSelection {
  const raw = target?.trim();
  if (raw === undefined || raw === "") {
    return {
      ok: true,
      packets: catalog.packets,
      decisions: catalog.decisions,
      allDecisions: catalog.allDecisions,
    };
  }
  const byId = catalog.packets.filter((packet) => packet.bundleId === raw);
  const exact = byId.length > 0 ? byId : catalog.packets.filter((packet) => packet.relPath === raw);
  const needle = raw.toLowerCase();
  const matches = exact.length > 0
    ? exact
    : catalog.packets.filter((packet) => packet.title.toLowerCase().includes(needle));
  if (matches.length === 0) {
    return {
      ok: false,
      refusal: {
        status: 404,
        code: "view.target-not-found",
        path: raw,
        reason: `no view packet matches target ${JSON.stringify(raw)}`,
        recovery: "Run mstar view decisions to list bundle ids, then pass an exact bundle id or relPath.",
      },
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      refusal: {
        status: 409,
        code: "view.target-ambiguous",
        path: raw,
        reason: `target ${JSON.stringify(raw)} matches ${matches.length} view packets`,
        recovery: "Run mstar view decisions to list bundle ids, then pass an exact bundle id or relPath that matches only one bundle.",
      },
    };
  }
  const packet = matches[0]!;
  return {
    ok: true,
    packets: [packet],
    decisions: catalog.decisions.filter((decision) => decision.bundleId === packet.bundleId),
    allDecisions: catalog.allDecisions.filter((decision) => decision.bundleId === packet.bundleId),
  };
}

/** Build the client-facing packet index, sandbox capabilities, and pending decisions. */
export function buildPacketCatalog(roots: ViewRoots, secret: string): PacketCatalog {
  const raw = buildPacketIndex(roots);
  const packets: ClientPacket[] = [];
  const capabilities: SandboxCapability[] = [];
  const decisions: ClientDecision[] = [];
  const allDecisions: ClientDecision[] = [];

  for (const packet of raw) {
    const pending = extractPendingDecisions(packet);
    const all = extractDecisions(packet);
    for (const decision of pending) decisions.push({ ...decision, id: decisionIdFor(decision) });
    for (const decision of all) allDecisions.push({ ...decision, id: decisionIdFor(decision) });
    const directoryCapabilities = new Map<string, string>();
    for (const file of packet.files) {
      if (file.kind !== "prototype") continue;
      const prototypeDir = prototypeDirOf(file.relPath);
      if (directoryCapabilities.has(prototypeDir)) continue;
      const capability = capabilityFor(secret, packet.bundleId, prototypeDir);
      directoryCapabilities.set(prototypeDir, capability);
      capabilities.push({ capability, root: packet.root, packetRelPath: packet.relPath, prototypeDir });
    }
    packets.push({
      root: packet.root,
      bundleId: packet.bundleId,
      title: packet.title,
      relPath: packet.relPath,
      ...(packet.evidence !== undefined ? { evidence: packet.evidence } : {}),
      pendingCount: pending.length,
      files: packet.files.map((file) => {
        const relPath = packet.standalone === true ? packet.relPath : `${packet.relPath}/${file.relPath}`.replace(/^\/+/, "");
        const sandboxCapability =
          file.kind === "prototype" ? directoryCapabilities.get(prototypeDirOf(file.relPath)) : undefined;
        return {
          ...file,
          relPath,
          ...(sandboxCapability !== undefined ? { sandboxCapability } : {}),
        };
      }),
    });
  }
  return { packets, capabilities, decisions, allDecisions };
}

export type PacketCatalogCache = {
  get(): PacketCatalog;
  invalidate(): void;
};

/** Cache one packet catalog build until an SSE update invalidates it. */
export function createPacketCatalogCache(
  roots: ViewRoots,
  secret: string,
  initial?: PacketCatalog,
): PacketCatalogCache {
  let catalog = initial;
  return {
    get() {
      catalog ??= buildPacketCatalog(roots, secret);
      return catalog;
    },
    invalidate() {
      catalog = undefined;
    },
  };
}

/** Read the append-only owner decision history for bundle packets under the notes and evidence view roots. */
export function readDecisionRecords(roots: ViewRoots): OwnerDecisionRecord[] {
  const records: OwnerDecisionRecord[] = [];
  for (const packet of buildPacketIndex(roots)) {
    if (packet.root === "iterations" || packet.standalone === true) continue;
    records.push(...readOwnerDecisions(packet.bundleDir).records);
  }
  return records;
}

function refuse(
  code: string,
  path: string,
  reason: string,
  recovery: string,
  status = 403,
): DecisionAppendResult {
  return { ok: false, refusal: { status, code, path, reason, recovery } };
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Parse and validate the locked decision payload shape. */
export function parseDecisionInput(body: unknown): DecisionInput | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const data = body as Record<string, unknown>;
  for (const key of Object.keys(data)) {
    if (!ALLOWED_KEYS.has(key)) return null;
  }
  const bundleId = stringField(data.bundleId);
  const decisionKey = stringField(data.decisionKey);
  const targetRevision = stringField(data.targetRevision);
  const action = stringField(data.action);
  if (!bundleId || !decisionKey || !targetRevision || !action) return null;
  const selectedOption = data.selectedOption === undefined ? undefined : stringField(data.selectedOption);
  const note = data.note === undefined ? undefined : stringField(data.note);
  const supersedesDecisionId = data.supersedesDecisionId === undefined ? undefined : stringField(data.supersedesDecisionId);
  if (data.selectedOption !== undefined && selectedOption === undefined) return null;
  if (data.note !== undefined && note === undefined) return null;
  if (data.supersedesDecisionId !== undefined && (supersedesDecisionId === undefined || supersedesDecisionId === "")) return null;
  return {
    bundleId,
    decisionKey,
    targetRevision,
    action,
    ...(selectedOption !== undefined ? { selectedOption } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(supersedesDecisionId !== undefined ? { supersedesDecisionId } : {}),
  };
}

function revisionTokens(revision: string): Map<string, number> | null {
  const tokens = new Map<string, number>();
  for (const match of revision.matchAll(/([A-Za-z]+)(\d+)/g)) {
    tokens.set(match[1]!.toLowerCase(), Number(match[2]));
  }
  return tokens.size > 0 ? tokens : null;
}

function isOlderTargetRevision(previous: string, current: string): boolean {
  if (previous === current) return false;
  const prior = revisionTokens(previous);
  const next = revisionTokens(current);
  if (!prior || !next) return false;
  let newer = prior.size < next.size;
  for (const [tag, priorValue] of prior) {
    const nextValue = next.get(tag);
    if (nextValue === undefined || priorValue > nextValue) return false;
    if (priorValue < nextValue) newer = true;
  }
  return newer;
}

function actionAllowed(decision: ViewPendingDecision, action: string, selectedOption: string | undefined): boolean {
  if (!ACTION_RE.test(action)) return false;
  if (decision.kind === "lock") {
    return (action === "lock-direction" || action === "request-revision") && selectedOption === undefined;
  }
  const options: readonly ViewDecisionOption[] = decision.options;
  if (action === "select") {
    return selectedOption !== undefined && (options.length === 0 || options.some((option) => option.id === selectedOption));
  }
  if (options.length === 0) return true;
  if (!options.some((option) => option.id === action)) return false;
  return selectedOption === undefined || options.some((option) => option.id === selectedOption);
}

/** Validate a decision against the current bundle state and append it to the bundle log only. */
export function appendDecision(
  roots: ViewRoots,
  input: DecisionInput,
  options: { readOnly: boolean },
): DecisionAppendResult {
  if (options.readOnly) {
    return refuse(
      "view.read-only",
      "/api/decisions",
      "the workbench is running in read-only mode",
      "restart mstar view without --read-only to record owner decisions",
    );
  }
  if (input.bundleId.startsWith("iterations:")) {
    return refuse(
      "view.iterations-read-only",
      input.bundleId,
      "iteration packets are outside the notes/evidence owner-decision boundary",
      "record owner decisions against a bundle under notes or evidence instead of iterations",
    );
  }
  const packets = buildPacketIndex(roots);
  const packet = packets.find((candidate) => candidate.bundleId === input.bundleId);
  if (!packet) {
    return refuse(
      "view.unknown-bundle",
      input.bundleId,
      "bundle is not present in notes, iterations, or evidence",
      "refresh the packet list and pick an existing bundle",
    );
  }
  if (packet.standalone === true) {
    return refuse(
      "view.standalone-browse-only",
      input.bundleId,
      "standalone dated notes are browse-only and accept no owner decisions",
      "open a bundle directory under notes or evidence and record the decision there",
    );
  }
  const activeSameKey = readOwnerDecisions(packet.bundleDir).active.filter(
    (record) => record.bundleId === input.bundleId && record.decisionKey === input.decisionKey,
  );
  if (activeSameKey.length > 0 && input.supersedesDecisionId === undefined) {
    return refuse(
      "view.unknown-supersedes",
      `${input.bundleId}/${input.decisionKey}`,
      "an active receipt already exists for this decision; superseding it requires its decision id",
      "refresh the decision history and resubmit with supersedesDecisionId set to the latest active receipt",
    );
  }
  const decision = extractDecisions(packet).find(
    (candidate) => candidate.decisionKey === input.decisionKey && candidate.targetRevision === input.targetRevision,
  );
  if (!decision) {
    return refuse(
      "view.stale-decision",
      `${input.bundleId}/${input.decisionKey}`,
      "decision is not pending at the supplied target revision",
      "refresh the packet list and confirm the current pending decision revision",
    );
  }
  const pending = extractPendingDecisions(packet).some(
    (candidate) => candidate.decisionKey === input.decisionKey && candidate.targetRevision === input.targetRevision,
  );
  if (!pending && input.supersedesDecisionId === undefined) {
    return refuse(
      "view.stale-decision",
      `${input.bundleId}/${input.decisionKey}`,
      "decision is already decided at the supplied target revision",
      "submit the revision with supersedesDecisionId set to the active receipt",
    );
  }
  if (!actionAllowed(decision, input.action, input.selectedOption)) {
    return refuse(
      "view.invalid-action",
      `${input.bundleId}/${input.decisionKey}`,
      "action does not match the current pending decision options",
      "reload the workbench and choose an offered decision option",
    );
  }
  if (input.supersedesDecisionId !== undefined) {
    const target = activeSameKey.find((record) => record.decisionId === input.supersedesDecisionId);
    const latest = activeSameKey.at(-1);
    const validRevision =
      target !== undefined &&
      (target.targetRevision === input.targetRevision ||
        isOlderTargetRevision(target.targetRevision, input.targetRevision));
    if (!target || target !== latest || !validRevision) {
      return refuse(
        "view.unknown-supersedes",
        input.supersedesDecisionId,
        "superseded decision must be the latest active receipt for this bundle decision key at this or an older revision",
        "refresh the decision history and revise the latest active receipt",
      );
    }
  }
  let receipt: OwnerDecisionRecord;
  try {
    receipt = appendOwnerDecision(packet.bundleDir, {
      bundleId: input.bundleId,
      decisionKey: input.decisionKey,
      targetRevision: input.targetRevision,
      action: input.action,
      ...(input.selectedOption !== undefined ? { selectedOption: input.selectedOption } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.supersedesDecisionId !== undefined ? { supersedes: input.supersedesDecisionId } : {}),
    });
  } catch (error) {
    return refuse(
      "view.decision-write-refused",
      `${input.bundleId}/owner-decisions.md`,
      error instanceof Error ? error.message : "decision append failed",
      "inspect the bundle owner-decisions.md target and retry from the owner workbench",
    );
  }
  return { ok: true, receipt, records: readDecisionRecords(roots) };
}

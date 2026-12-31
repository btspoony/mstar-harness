import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveSteeringMemo, type MemoDisposition } from "@mstar-harness/engine/run";
import {
  appendOwnerDecision,
  buildPacketIndex,
  buildViewDeeplinkPath,
  extractDecisions,
  extractPendingDecisions,
  packetRelativeFilePath,
  packetTargetRevision,
  pickPrimaryViewFile,
  readOwnerDecisions,
  removeOwnerDecisionReceipt,
  type OwnerDecisionRecord,
  type ViewDecisionOption,
  type ViewFileKind,
  type ViewPacket,
  type ViewPendingDecision,
  type ViewRoot,
  type ViewRoots,
} from "@mstar-harness/engine/view";
import type { SandboxCapability } from "./security.js";

/** A packet file path relative to its view root: `<packet relPath>/<file>`. */
export type ClientViewFile = {
  relPath: string;
  kind: ViewFileKind;
  revision?: string;
  mtimeMs?: number;
  sandboxCapability?: string;
};

export type ClientPacket = Omit<ViewPacket, "files" | "bundleDir"> & {
  targetRevision?: string;
  pendingCount: number;
  approvedCount: number;
  changesRequestedCount: number;
  files: ClientViewFile[];
};

type ClientDecision = ViewPendingDecision & { id: string };

type ViewBundleSummary = {
  bundleId: string;
  root: ViewRoot;
  relPath: string;
  title: string;
  standalone: boolean;
  pendingCount: number;
  approvedCount: number;
  changesRequestedCount: number;
  fileCount: number;
  deeplinkPath: string;
  primaryFile: string | null;
  latestCheckpoint: string | null;
  latestVerdict: string | null;
  openMemoCount: number;
  updatedAt: string;
  evidence?: ViewPacket["evidence"];
};

export type PacketCatalog = {
  packets: ClientPacket[];
  capabilities: SandboxCapability[];
  decisions: ClientDecision[];
  allDecisions: ClientDecision[];
};

type ViewTargetSelection =
  | {
      ok: true;
      packets: ClientPacket[];
      decisions: ClientDecision[];
      allDecisions: ClientDecision[];
      initialFile?: string;
    }
  | { ok: false; refusal: DecisionRefusal };

type SelectViewTargetOptions = {
  roots?: ViewRoots;
  file?: string;
};

type DecisionInput = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note?: string;
  supersedesDecisionId?: string;
};

type DecisionRefusal = {
  status: number;
  code: string;
  path: string;
  reason: string;
  recovery: string;
};

type DecisionAppendResult =
  | { ok: true; receipt: OwnerDecisionRecord; records: OwnerDecisionRecord[] }
  | { ok: false; refusal: DecisionRefusal };

const CHANGES_REQUESTED_OUTCOMES = new Set([
  "request-changes",
  "request-revision",
  "reopen-plan",
  "keep-as-knowledge",
  "dismiss",
]);
const STEERING_DISPOSITIONS: Record<string, MemoDisposition> = {
  "fix-reverify": "fixed-and-reverified",
  "owner-waive": "owner-waived",
  "reopen-plan": "plan-reopened",
};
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

const VIEW_ROOT_NAMES: readonly ViewRoot[] = ["notes", "iterations", "evidence"];

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const abs = resolve(path);
    let dir = abs;
    const tail: string[] = [];
    while (!existsSync(dir)) {
      const parent = resolve(dir, "..");
      if (parent === dir) return abs;
      tail.unshift(dir.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      dir = parent;
    }
    try {
      return join(realpathSync(dir), ...tail);
    } catch {
      return abs;
    }
  }
}

function hasInvalidRelSegments(relPath: string): boolean {
  if (relPath.length === 0 || relPath.includes("\0") || relPath.includes("\\")) return true;
  if (relPath.startsWith("/") || isAbsolute(relPath)) return true;
  return relPath.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

function availableFilesHint(packet: ClientPacket): string {
  const prefix = packet.standalone === true ? "" : `${packet.relPath}/`;
  const sample = packet.files
    .slice(0, 5)
    .map((file) => (prefix && file.relPath.startsWith(prefix) ? file.relPath.slice(prefix.length) : file.relPath));
  if (sample.length === 0) {
    return "This packet has no viewable files. Run mstar view list to inspect other bundles.";
  }
  const suffix = packet.files.length > 5 ? ` (and ${packet.files.length - 5} more)` : "";
  return `Available files in ${packet.bundleId}: ${sample.join(", ")}${suffix}. Pass one with --file <subPath>, or run mstar view list.`;
}

function fileNotFoundRefusal(path: string, reason: string, recovery: string): DecisionRefusal {
  return { status: 404, code: "view.file-not-found", path, reason, recovery };
}

function parseTargetPathCandidates(
  raw: string,
  roots: ViewRoots | undefined,
): { candidates: Array<{ root: ViewRoot; rootRel: string }>; invalidRootPath?: string } {
  if (raw.includes("\0")) return { candidates: [], invalidRootPath: raw };
  const candidates: Array<{ root: ViewRoot; rootRel: string }> = [];

  if (isAbsolute(raw)) {
    if (!roots) return { candidates };
    const abs = canonicalPath(raw);
    for (const root of VIEW_ROOT_NAMES) {
      const rootDir = canonicalPath(roots[root]);
      const rel = relative(rootDir, abs);
      if (rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
        const rootRel = rel.split(sep).join("/");
        if (!hasInvalidRelSegments(rootRel)) candidates.push({ root, rootRel });
        else return { candidates: [], invalidRootPath: raw };
      } else if (raw.startsWith(`${rootDir}${sep}`) || raw.startsWith(`${resolve(roots[root])}${sep}`)) {
        return { candidates: [], invalidRootPath: raw };
      }
    }
    return { candidates };
  }

  const stripped = raw.startsWith("./") ? raw.slice(2) : raw;
  const direct = /^(notes|iterations|evidence)\/(.+)$/.exec(stripped);
  if (direct) {
    const root = direct[1] as ViewRoot;
    const rest = direct[2]!;
    if (hasInvalidRelSegments(rest)) return { candidates: [], invalidRootPath: raw };
    candidates.push({ root, rootRel: rest });
    return { candidates };
  }

  const mstarPrefixed = /^\.mstar\/(notes|iterations|evidence)\/(.+)$/.exec(stripped);
  if (mstarPrefixed) {
    const root = mstarPrefixed[1] as ViewRoot;
    const rest = mstarPrefixed[2]!;
    if (hasInvalidRelSegments(rest)) return { candidates: [], invalidRootPath: raw };
    candidates.push({ root, rootRel: rest });
    return { candidates };
  }

  if (roots) {
    for (const root of VIEW_ROOT_NAMES) {
      const harnessBase = basename(dirname(roots[root]));
      const prefix = `${harnessBase}/${root}/`;
      if (stripped.startsWith(prefix)) {
        const rest = stripped.slice(prefix.length);
        if (hasInvalidRelSegments(rest)) return { candidates: [], invalidRootPath: raw };
        candidates.push({ root, rootRel: rest });
        return { candidates };
      }
    }
  }

  return { candidates };
}

function matchPacketByPath(
  packets: readonly ClientPacket[],
  candidates: ReadonlyArray<{ root: ViewRoot; rootRel: string }>,
): { packet: ClientPacket; derivedFile?: string } | null {
  for (const candidate of candidates) {
    const exact = packets.find(
      (packet) => packet.root === candidate.root && packet.relPath === candidate.rootRel,
    );
    if (exact) {
      return exact.standalone === true
        ? { packet: exact, derivedFile: exact.relPath }
        : { packet: exact };
    }
    let longest: ClientPacket | undefined;
    for (const packet of packets) {
      if (packet.root !== candidate.root || packet.standalone === true) continue;
      if (!candidate.rootRel.startsWith(`${packet.relPath}/`)) continue;
      if (!longest || packet.relPath.length > longest.relPath.length) longest = packet;
    }
    if (longest) {
      return {
        packet: longest,
        derivedFile: candidate.rootRel.slice(longest.relPath.length + 1),
      };
    }
  }
  return null;
}

function resolveInitialFile(
  packet: ClientPacket,
  rawFile: string,
): { ok: true; relPath: string } | { ok: false; refusal: DecisionRefusal } {
  const hint = availableFilesHint(packet);
  if (rawFile.trim() === "" || hasInvalidRelSegments(rawFile)) {
    return {
      ok: false,
      refusal: fileNotFoundRefusal(
        rawFile,
        `file path ${JSON.stringify(rawFile)} is invalid or escapes the target packet`,
        hint,
      ),
    };
  }
  if (rawFile.toLowerCase().endsWith(".json")) {
    return {
      ok: false,
      refusal: fileNotFoundRefusal(
        rawFile,
        `JSON file ${JSON.stringify(rawFile)} is not viewable in the workbench`,
        hint,
      ),
    };
  }
  const candidate = packet.standalone === true
    ? (rawFile === packet.relPath || rawFile === basename(packet.relPath) ? packet.relPath : rawFile)
    : (rawFile.startsWith(`${packet.relPath}/`) ? rawFile : `${packet.relPath}/${rawFile}`);
  const match = packet.files.find((file) => file.relPath === candidate);
  if (!match) {
    return {
      ok: false,
      refusal: fileNotFoundRefusal(
        rawFile,
        `file ${JSON.stringify(rawFile)} is not in target packet ${packet.bundleId}`,
        hint,
      ),
    };
  }
  return { ok: true, relPath: match.relPath };
}

/**
 * Narrow a packet catalog to one exact bundle id/relPath, a file path under a
 * view root, or a unique title substring; an absent target keeps the whole catalog.
 */
export function selectViewTarget(
  catalog: PacketCatalog,
  target: string | undefined,
  options?: SelectViewTargetOptions,
): ViewTargetSelection {
  const raw = target?.trim();
  const explicitFile = options?.file;
  if (raw === undefined || raw === "") {
    if (explicitFile !== undefined) {
      return {
        ok: false,
        refusal: fileNotFoundRefusal(
          explicitFile,
          "--file requires --target to select a packet",
          "Pass --target <selector> alongside --file <subPath>, or pass a file path directly to --target.",
        ),
      };
    }
    return {
      ok: true,
      packets: catalog.packets,
      decisions: catalog.decisions,
      allDecisions: catalog.allDecisions,
    };
  }
  let packet: ClientPacket | undefined;
  let derivedFile: string | undefined;

  const byId = catalog.packets.filter((candidate) => candidate.bundleId === raw);
  const exact = byId.length > 0 ? byId : catalog.packets.filter((candidate) => candidate.relPath === raw);
  if (exact.length === 1) {
    packet = exact[0]!;
  } else if (exact.length > 1) {
    return {
      ok: false,
      refusal: {
        status: 409,
        code: "view.target-ambiguous",
        path: raw,
        reason: `target ${JSON.stringify(raw)} matches ${exact.length} view packets`,
        recovery: "Run mstar view list to list bundle ids, then pass an exact bundle id or relPath that matches only one bundle.",
      },
    };
  } else {
    const parsedPath = parseTargetPathCandidates(raw, options?.roots);
    if (parsedPath.invalidRootPath !== undefined) {
      return {
        ok: false,
        refusal: fileNotFoundRefusal(
          raw,
          `target file path ${JSON.stringify(raw)} is invalid or escapes the view root`,
          "Pass a valid path inside notes, iterations, or evidence, or run mstar view list to list bundle ids.",
        ),
      };
    }
    const pathMatch = matchPacketByPath(catalog.packets, parsedPath.candidates);
    if (pathMatch) {
      packet = pathMatch.packet;
      derivedFile = pathMatch.derivedFile;
    } else {
      const needle = raw.toLowerCase();
      const matches = catalog.packets.filter((candidate) => candidate.title.toLowerCase().includes(needle));
      if (matches.length === 0) {
        return {
          ok: false,
          refusal: {
            status: 404,
            code: "view.target-not-found",
            path: raw,
            reason: `no view packet matches target ${JSON.stringify(raw)}`,
            recovery: "Run mstar view list to list bundle ids, then pass an exact bundle id or relPath.",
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
            recovery: "Run mstar view list to list bundle ids, then pass an exact bundle id or relPath that matches only one bundle.",
          },
        };
      }
      packet = matches[0]!;
    }
  }

  const chosenFile = explicitFile !== undefined ? explicitFile : derivedFile;
  let initialFile: string | undefined;
  if (chosenFile !== undefined) {
    const resolvedFile = resolveInitialFile(packet, chosenFile);
    if (!resolvedFile.ok) return resolvedFile;
    initialFile = resolvedFile.relPath;
  }

  return {
    ok: true,
    packets: [packet],
    decisions: catalog.decisions.filter((decision) => decision.bundleId === packet.bundleId),
    allDecisions: catalog.allDecisions.filter((decision) => decision.bundleId === packet.bundleId),
    ...(initialFile !== undefined ? { initialFile } : {}),
  };
}

/** Project a catalog packet into the enriched store-free bundle summary shape. */
export function projectViewBundleSummary(packet: ClientPacket): ViewBundleSummary {
  const picked = pickPrimaryViewFile(packet);
  return {
    bundleId: packet.bundleId,
    root: packet.root,
    relPath: packet.relPath,
    title: packet.title,
    standalone: packet.standalone === true,
    pendingCount: packet.pendingCount,
    approvedCount: packet.approvedCount,
    changesRequestedCount: packet.changesRequestedCount,
    fileCount: packet.files.length,
    deeplinkPath: buildViewDeeplinkPath(packet.root, packet.relPath),
    primaryFile: picked ? packetRelativeFilePath(packet.relPath, picked.relPath) : null,
    latestCheckpoint: packet.evidence?.latestCheckpoint ?? null,
    latestVerdict: packet.evidence?.verdict ?? null,
    openMemoCount: packet.openMemoCount ?? packet.evidence?.openMemoCount ?? 0,
    updatedAt: packet.updatedAt ?? new Date(0).toISOString(),
    ...(packet.evidence !== undefined ? { evidence: packet.evidence } : {}),
  };
}

/** Narrow a packet catalog strictly to one exact bundle id or unique exact relPath. */
export function selectExactViewBundle(
  catalog: PacketCatalog,
  bundle: string,
): { ok: true; packet: ClientPacket } | { ok: false; refusal: DecisionRefusal } {
  const raw = bundle.trim();
  const byId = catalog.packets.filter((candidate) => candidate.bundleId === raw);
  const matches = byId.length > 0 ? byId : catalog.packets.filter((candidate) => candidate.relPath === raw);
  if (matches.length === 0) {
    return {
      ok: false,
      refusal: {
        status: 404,
        code: "view.target-not-found",
        path: raw,
        reason: `no view packet matches exact bundle ${JSON.stringify(raw)}`,
        recovery: "Run mstar view list to list bundle ids, then pass an exact bundle id or unique exact relPath.",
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
        reason: `bundle ${JSON.stringify(raw)} matches ${matches.length} view packets`,
        recovery: "Run mstar view list to list bundle ids, then pass an exact bundle id (<root>:<relPath>) that matches only one bundle.",
      },
    };
  }
  return { ok: true, packet: matches[0]! };
}

/** Build the client-facing packet index, sandbox capabilities, and pending decisions. */
export function buildPacketCatalog(roots: ViewRoots, secret: string): PacketCatalog {
  const raw = buildPacketIndex(roots);
  const packets: ClientPacket[] = [];
  const capabilities: SandboxCapability[] = [];
  const decisions: ClientDecision[] = [];
  const allDecisions: ClientDecision[] = [];

  for (const packet of raw) {
    const all = extractDecisions(packet);
    const active = all.length > 0
      ? readOwnerDecisions(packet.bundleDir).active.filter((record) => record.bundleId === packet.bundleId)
      : [];
    const pending: ViewPendingDecision[] = [];
    const decorated = new Map<ViewPendingDecision, ViewPendingDecision>();
    let approvedCount = 0;
    let changesRequestedCount = 0;
    for (const decision of all) {
      let matched: OwnerDecisionRecord | undefined;
      for (const record of active) {
        if (record.decisionKey === decision.decisionKey && record.targetRevision === decision.targetRevision) {
          matched = record;
        }
      }
      if (!matched) {
        const latestSameKey = active.filter((record) => record.decisionKey === decision.decisionKey).at(-1);
        const revisesPrior =
          latestSameKey !== undefined &&
          (latestSameKey.targetRevision === decision.targetRevision ||
            isOlderTargetRevision(latestSameKey.targetRevision, decision.targetRevision));
        const enriched = revisesPrior
          ? { ...decision, supersedesDecisionId: latestSameKey.decisionId, priorRevision: latestSameKey.targetRevision }
          : decision;
        decorated.set(decision, enriched);
        pending.push(enriched);
        continue;
      }
      const outcome = matched.action === "select" ? (matched.selectedOption ?? matched.action) : matched.action;
      if (CHANGES_REQUESTED_OUTCOMES.has(outcome)) changesRequestedCount += 1;
      else approvedCount += 1;
    }
    for (const decision of pending) decisions.push({ ...decision, id: decisionIdFor(decision) });
    for (const decision of all) allDecisions.push({ ...(decorated.get(decision) ?? decision), id: decisionIdFor(decision) });
    const directoryCapabilities = new Map<string, string>();
    const capabilityForDir = (dir: string): string => {
      let capability = directoryCapabilities.get(dir);
      if (capability === undefined) {
        capability = capabilityFor(secret, packet.bundleId, dir);
        directoryCapabilities.set(dir, capability);
        capabilities.push({ capability, root: packet.root, packetRelPath: packet.relPath, prototypeDir: dir });
      }
      return capability;
    };
    for (const file of packet.files) {
      if (file.kind === "prototype") capabilityForDir(prototypeDirOf(file.relPath));
      else if (file.kind === "report") capabilityForDir(".");
    }
    packets.push({
      root: packet.root,
      bundleId: packet.bundleId,
      title: packet.title,
      relPath: packet.relPath,
      targetRevision: packetTargetRevision(packet),
      ...(packet.standalone === true ? { standalone: true as const } : {}),
      ...(packet.evidence !== undefined ? { evidence: packet.evidence } : {}),
      ...(packet.openMemoCount !== undefined ? { openMemoCount: packet.openMemoCount } : {}),
      ...(packet.updatedAt !== undefined ? { updatedAt: packet.updatedAt } : {}),
      pendingCount: pending.length,
      approvedCount,
      changesRequestedCount,
      files: packet.files.map((file) => {
        const relPath = packet.standalone === true ? packet.relPath : `${packet.relPath}/${file.relPath}`.replace(/^\/+/, "");
        const sandboxCapability =
          file.kind === "prototype"
            ? directoryCapabilities.get(prototypeDirOf(file.relPath))
            : file.kind === "report"
              ? directoryCapabilities.get(".")
              : undefined;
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

function assertOwnerDecisionReceiptWritable(bundleDir: string): void {
  const decisionsPath = join(bundleDir, "owner-decisions.md");
  if (!existsSync(decisionsPath)) {
    accessSync(bundleDir, constants.W_OK);
    return;
  }
  const stats = lstatSync(decisionsPath);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`${decisionsPath} is not a regular owner-decisions.md file`);
  }
  accessSync(decisionsPath, constants.W_OK);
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
      "refresh the decision history and resubmit with supersedesDecisionId set to the latest active receipt via --supersedes <decisionId>",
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
      "submit the revision with supersedesDecisionId set to the active receipt via --supersedes <decisionId>",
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
  const steeringAction =
    decision.kind === "steering"
      ? input.action === "select"
        ? (input.selectedOption ?? input.action)
        : input.action
      : undefined;
  const steeringDisposition = steeringAction === undefined ? undefined : STEERING_DISPOSITIONS[steeringAction];
  if (steeringDisposition === "owner-waived" && (input.note ?? "").trim() === "") {
    return refuse(
      "view.invalid-action",
      `${input.bundleId}/${input.decisionKey}`,
      `owner-waive requires a non-empty --note reason. Rerun mstar view decide --bundle ${input.bundleId} --key ${input.decisionKey} --revision ${input.targetRevision} --action owner-waive --note "<why>".`,
      `Rerun mstar view decide --bundle ${input.bundleId} --key ${input.decisionKey} --revision ${input.targetRevision} --action owner-waive --note "<why>".`,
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
      "refresh the decision history and revise the latest active receipt via --supersedes <decisionId>",
      );
    }
  }
  const steeringTarget =
    steeringDisposition !== undefined && packet.root === "evidence"
      ? (() => {
          const segments = packet.relPath.split("/");
          const runId = segments[0] ?? "";
          if (runId === "" || segments.length > 2) return null;
          const planId = segments.length === 2 ? segments[1] : undefined;
          const memoId = input.decisionKey.startsWith("steering:")
            ? input.decisionKey.slice("steering:".length)
            : input.decisionKey;
          return { runId, planId, memoId };
        })()
      : null;
  const resolveForTarget = (receipt?: OwnerDecisionRecord): void => {
    if (steeringTarget === null || steeringDisposition === undefined) return;
    resolveSteeringMemo({
      harnessRoot: dirname(roots.evidence),
      runId: steeringTarget.runId,
      ...(steeringTarget.planId !== undefined && steeringTarget.planId !== ""
        ? { planId: steeringTarget.planId }
        : {}),
      memoId: steeringTarget.memoId,
      disposition: steeringDisposition,
      ...(input.note !== undefined && input.note.trim() !== "" ? { reason: input.note } : {}),
      ...(steeringDisposition === "owner-waived" && receipt !== undefined
        ? { ownerWaiverReceipt: receipt.receiptId, ownerDecisionFile: join(packet.bundleDir, "owner-decisions.md") }
        : {}),
    });
  };
  const refusalRecovery =
    "Inspect verification state with mstar verify status --run <id> --plan <plan-id>, then rerun mstar view decide --bundle <id> --key steering:<memo-id> --revision <targetRevision> --action <action>.";
  if (steeringTarget !== null && steeringDisposition !== "owner-waived") {
    try {
      assertOwnerDecisionReceiptWritable(packet.bundleDir);
      resolveForTarget();
    } catch (error) {
      return refuse(
        "view.decision-write-refused",
        `${input.bundleId}/${input.decisionKey}`,
        error instanceof Error ? error.message : "steering memo resolution failed",
        refusalRecovery,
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
  if (steeringTarget !== null && steeringDisposition === "owner-waived") {
    try {
      resolveForTarget(receipt);
    } catch (error) {
      removeOwnerDecisionReceipt(packet.bundleDir, receipt.decisionId);
      return refuse(
        "view.decision-write-refused",
        `${input.bundleId}/${input.decisionKey}`,
        error instanceof Error ? error.message : "steering memo resolution failed",
        refusalRecovery,
      );
    }
  }
  return { ok: true, receipt, records: readDecisionRecords(roots) };
}

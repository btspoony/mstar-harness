import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ARTIFACT_SECTIONS,
  ArtifactBundleError,
  unpackArtifactBundle,
  verifyArtifactBundle,
  type ArtifactManifest,
} from "@mstar-harness/engine/artifact";
import {
  dashboardFailure,
  dashboardFilters,
  readDashboardView,
  type DashboardViewData,
} from "@mstar-harness/engine/application";
import { resolveCollaborationLocation } from "@mstar-harness/engine/kernel";
import type { ViewRoots } from "@mstar-harness/engine/view";

export type FrameAncestorsResult =
  | { ok: true; value: string }
  | { ok: false; message: string; recovery: string };

const FRAME_ANCESTORS_RECOVERY =
  "Run mstar view serve --frame-ancestors 'self' or a comma-separated list of explicit http(s) origins such as https://app.example.com, then restart the listener.";
const ORIGIN_PATTERN =
  /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::(\d{1,5}))?$/;
const BUNDLE_REPACK_RECOVERY =
  "Run mstar artifact verify <bundle> to inspect the bundle refusal, repack it with mstar artifact pack --out <bundle>, then rerun mstar view serve --bundle <path>.";
export const BUNDLE_SCOPE_CONFLICT_MESSAGE = "view serve accepts either --bundle <path> or --target/--file, not both";
export const BUNDLE_SCOPE_CONFLICT_RECOVERY =
  "Run mstar view serve --bundle <path> to serve a portable artifact bundle, or run mstar view serve --target <selector> --file <subPath> to open one packet; use either --bundle or --target/--file, not both.";
const BUNDLE_MANIFEST_MISMATCH_MESSAGE = "unpacked artifact bundle manifest does not match the verified bundle manifest";
const BUNDLE_UNPACK_FAILED_MESSAGE = "artifact bundle could not be unpacked into the temporary view directory";
const BUNDLE_CLEANUP_FAILED_MESSAGE = "artifact bundle temporary directory could not be removed";
const BUNDLE_CLEANUP_RECOVERY =
  "Check write permissions on the system temporary directory and remove any leftover mstar-view-bundle-* directory, then rerun mstar view serve --bundle <path>.";

function refuseFrameAncestors(message: string): FrameAncestorsResult {
  return { ok: false, message, recovery: FRAME_ANCESTORS_RECOVERY };
}

/**
 * Parse a comma-separated CSP frame-ancestors allowlist. Only 'self' (quoted or
 * bare) and explicit http(s) origins without path, query, or wildcard are
 * accepted; duplicates collapse while preserving first-seen order.
 */
export function parseFrameAncestors(raw: string): FrameAncestorsResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return refuseFrameAncestors("frame-ancestors allowlist is empty");
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const entry = part.trim();
    if (entry.length === 0) return refuseFrameAncestors("frame-ancestors allowlist contains an empty entry");
    // Shell quote removal turns --frame-ancestors 'self' into bare self.
    const token = entry === "self" ? "'self'" : entry;
    if (token !== "'self'") {
      if (token === "*") {
        return refuseFrameAncestors("frame-ancestors wildcard '*' is not allowed; name explicit origins");
      }
      if (token.startsWith("'")) {
        return refuseFrameAncestors(
          `frame-ancestors keyword ${JSON.stringify(token)} is not allowed; only 'self' and explicit http(s) origins are accepted`,
        );
      }
      const match = ORIGIN_PATTERN.exec(token);
      const port = match?.[1];
      if (match === null || (port !== undefined && (Number(port) < 1 || Number(port) > 65535))) {
        return refuseFrameAncestors(
          `frame-ancestors entry ${JSON.stringify(token)} must be an explicit http(s) origin without path, query, or wildcard`,
        );
      }
    }
    if (!seen.has(token)) {
      seen.add(token);
      tokens.push(token);
    }
  }
  return { ok: true, value: tokens.join(" ") };
}

export type OpenedArtifactBundle = {
  roots: ViewRoots;
  manifest: ArtifactManifest;
  cleanup(): void;
};

export type OpenArtifactBundleDeps = Readonly<{
  unpack?: typeof unpackArtifactBundle;
  removeDir?: (path: string) => void;
}>;

function bundleRefusalError(message: string, causeCode: string, recovery: string): Error {
  return Object.assign(new Error(message), {
    name: "ViewBundleRefusalError",
    code: "view.bundle-refused",
    status: 400,
    causeCode,
    details: { causeCode },
    recovery,
  });
}

function bundleDirName(bundleId: string): string {
  const sanitized = bundleId.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "").slice(0, 64);
  return sanitized.length > 0 && sanitized !== "." && sanitized !== ".." ? sanitized : "bundle";
}

function unpackedManifestMatches(verified: ArtifactManifest, raw: unknown): boolean {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const manifest = raw as Record<string, unknown>;
  if (
    manifest.schemaVersion !== verified.schemaVersion ||
    manifest.bundleId !== verified.bundleId ||
    manifest.role !== verified.role ||
    manifest.redacted !== verified.redacted ||
    manifest.createdAt !== verified.createdAt ||
    manifest.sourceRepo !== verified.sourceRepo ||
    manifest.sourceRef !== verified.sourceRef
  ) {
    return false;
  }
  if (manifest.sections === null || typeof manifest.sections !== "object") return false;
  const sections = manifest.sections as Record<string, unknown>;
  for (const section of ARTIFACT_SECTIONS) {
    const listed = sections[section];
    if (!Array.isArray(listed) || JSON.stringify(listed) !== JSON.stringify(verified.sections[section])) return false;
  }
  if (!Array.isArray(manifest.entries) || manifest.entries.length !== verified.entries.length) return false;
  for (const [index, entry] of verified.entries.entries()) {
    const candidate = manifest.entries[index] as Record<string, unknown> | null | undefined;
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate !== "object" ||
      candidate.path !== entry.path ||
      candidate.section !== entry.section ||
      candidate.size !== entry.size ||
      candidate.sha256 !== entry.sha256
    ) {
      return false;
    }
  }
  if (!Array.isArray(manifest.strippedEntries) || manifest.strippedEntries.length !== verified.strippedEntries.length) {
    return false;
  }
  for (const [index, entry] of verified.strippedEntries.entries()) {
    const candidate = manifest.strippedEntries[index] as Record<string, unknown> | null | undefined;
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate !== "object" ||
      candidate.path !== entry.path ||
      candidate.section !== entry.section ||
      candidate.reason !== entry.reason
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Verify an artifact bundle fail-closed, then unpack it into a private temporary
 * directory exposed as view roots. The caller owns `cleanup()` and must call it on
 * server close or startup failure.
 */
export function openArtifactBundle(bundlePath: string, deps: OpenArtifactBundleDeps = {}): OpenedArtifactBundle {
  const verified = verifyArtifactBundle(bundlePath);
  if (!verified.ok) {
    const first = verified.refusals[0];
    const message = first?.message ?? "artifact bundle verification failed";
    const recovery = first?.recovery ?? BUNDLE_REPACK_RECOVERY;
    const causeCode = first?.code ?? "artifact.manifest-invalid";
    throw bundleRefusalError(message, causeCode, recovery);
  }
  let tempRoot: string | undefined;
  const removeDir = deps.removeDir ?? ((path: string) => rmSync(path, { recursive: true, force: true }));
  const cleanup = (): void => {
    if (tempRoot === undefined) return;
    try {
      removeDir(tempRoot);
    } catch {
      throw bundleRefusalError(BUNDLE_CLEANUP_FAILED_MESSAGE, "cleanup-failed", BUNDLE_CLEANUP_RECOVERY);
    }
  };
  try {
    tempRoot = mkdtempSync(join(tmpdir(), "mstar-view-bundle-"));
    const roots: ViewRoots = {
      notes: join(tempRoot, "notes"),
      iterations: join(tempRoot, "iterations"),
      evidence: join(tempRoot, "evidence"),
    };
    mkdirSync(roots.notes, { recursive: true });
    mkdirSync(roots.iterations, { recursive: true });
    mkdirSync(roots.evidence, { recursive: true });
    // see packages/engine/src/domains/view/paths.ts
    roots.notes = realpathSync(roots.notes);
    roots.iterations = realpathSync(roots.iterations);
    roots.evidence = realpathSync(roots.evidence);
    const unpacked = (deps.unpack ?? unpackArtifactBundle)(
      bundlePath,
      join(roots.evidence, bundleDirName(verified.manifest.bundleId)),
    );
    let unpackedManifest: unknown;
    try {
      unpackedManifest = JSON.parse(readFileSync(unpacked.manifestPath, "utf8"));
    } catch {
      throw bundleRefusalError(BUNDLE_UNPACK_FAILED_MESSAGE, "unpack-failed", BUNDLE_REPACK_RECOVERY);
    }
    if (!unpackedManifestMatches(verified.manifest, unpackedManifest)) {
      throw bundleRefusalError(BUNDLE_MANIFEST_MISMATCH_MESSAGE, "manifest-mismatch", BUNDLE_REPACK_RECOVERY);
    }
    return { roots, manifest: verified.manifest, cleanup };
  } catch (error) {
    try {
      cleanup();
    } catch {}
    if (error !== null && typeof error === "object" && "code" in error && error.code === "view.bundle-refused") {
      throw error;
    }
    if (error instanceof ArtifactBundleError) {
      throw bundleRefusalError(
        `artifact bundle could not be unpacked (${error.causeCode})`,
        error.causeCode,
        error.recovery,
      );
    }
    throw bundleRefusalError(BUNDLE_UNPACK_FAILED_MESSAGE, "unpack-failed", BUNDLE_REPACK_RECOVERY);
  }
}

/**
 * Report whether the collaboration store exists and holds a non-empty database
 * without opening SQLite or writing any file. Any refusal or error degrades to
 * unavailable.
 */
export async function probeCollaboration(harnessDir: string): Promise<boolean> {
  try {
    const location = resolveCollaborationLocation({ harnessDir });
    if (!existsSync(location.dbPath)) return false;
    const stats = statSync(location.dbPath);
    return stats.isFile() && stats.size > 0;
  } catch {
    return false;
  }
}

export type CollabReadResult<T> =
  | { available: true; data: T }
  | { available: false; failure?: { code: string; message: string } };

type IssueSummaryRow = DashboardViewData["issues"]["items"][number];
export type CollabIssueListRow = IssueSummaryRow & { provider: string };
export type CollabIssuePage = Omit<DashboardViewData["issues"], "items"> & { items: CollabIssueListRow[] };
export type CollabIssueDetail = DashboardViewData["issue-detail"];
export type CollabMilestoneRead = DashboardViewData["milestones"];

const ISSUE_PROVIDER_CONCURRENCY = 8;

export type CollabIssueDetailReader = (harnessDir: string, id: string) => Promise<unknown>;

const defaultIssueDetailReader: CollabIssueDetailReader = async (harnessDir, id) =>
  (await readDashboardView({ context: { harnessDir }, view: "issue-detail", id })).data;

function providerFromDetail(detail: unknown): string {
  if (typeof detail !== "object" || detail === null) return "unknown";
  const record = detail as { provider?: unknown; identity?: { provider?: unknown } };
  const raw =
    typeof record.provider === "string"
      ? record.provider
      : typeof record.identity?.provider === "string"
        ? record.identity.provider
        : "";
  return raw.trim() || "unknown";
}

async function readIssueProvider(
  harnessDir: string,
  id: string,
  readDetail: CollabIssueDetailReader,
): Promise<string> {
  try {
    return providerFromDetail(await readDetail(harnessDir, id));
  } catch {
    return "unknown";
  }
}

async function enrichIssueProviders(
  harnessDir: string,
  items: readonly IssueSummaryRow[],
  readDetail: CollabIssueDetailReader,
): Promise<CollabIssueListRow[]> {
  const rows = new Array<CollabIssueListRow>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor++;
      const item = items[index];
      if (item === undefined) continue;
      rows[index] = { ...item, provider: await readIssueProvider(harnessDir, item.id, readDetail) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(ISSUE_PROVIDER_CONCURRENCY, items.length) }, worker));
  return rows;
}

/**
 * Validate raw query parameters against the engine's dashboard filter contract
 * without touching the store. Returns the sanitized refusal message when the
 * request is invalid.
 */
export function validateCollabQuery(
  view: "issues" | "issue-detail" | "milestones",
  params: Record<string, string | undefined> = {},
  id?: string,
): string | null {
  try {
    dashboardFilters(view, params, id);
    return null;
  } catch (error) {
    return dashboardFailure(error).message;
  }
}

async function readCollab<T>(
  harnessDir: string,
  read: () => Promise<T>,
): Promise<CollabReadResult<T>> {
  if (!(await probeCollaboration(harnessDir))) return { available: false };
  try {
    return { available: true, data: await read() };
  } catch (error) {
    return { available: false, failure: dashboardFailure(error) };
  }
}

export function readCollabIssues(
  harnessDir: string,
  params: Record<string, string | undefined> = {},
  readDetail: CollabIssueDetailReader = defaultIssueDetailReader,
): Promise<CollabReadResult<CollabIssuePage>> {
  return readCollab(harnessDir, async () => {
    const page = (await readDashboardView({ context: { harnessDir }, view: "issues", params })).data as DashboardViewData["issues"];
    return { ...page, items: await enrichIssueProviders(harnessDir, page.items, readDetail) };
  });
}

export function readCollabIssueDetail(
  harnessDir: string,
  id: string,
): Promise<CollabReadResult<CollabIssueDetail>> {
  return readCollab(
    harnessDir,
    async () =>
      (await readDashboardView({ context: { harnessDir }, view: "issue-detail", id })).data as CollabIssueDetail,
  );
}

export function readCollabMilestones(harnessDir: string): Promise<CollabReadResult<CollabMilestoneRead>> {
  return readCollab(
    harnessDir,
    async () =>
      (await readDashboardView({ context: { harnessDir }, view: "milestones" })).data as CollabMilestoneRead,
  );
}

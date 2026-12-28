import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import type { Socket } from "node:net";
import type { ArtifactManifest } from "@mstar-harness/engine/artifact";
import { resolveHarnessDir, resolveLanguagePreferences } from "@mstar-harness/engine/kernel";
import {
  buildViewDeeplinkPath,
  encodeViewRelPath,
  isContainedPath,
  renderViewMarkdown,
  resolveViewRoots,
  type ViewRoot,
  type ViewRoots,
} from "@mstar-harness/engine/view";
import { viewCss, viewHtml, viewJs } from "./assets.generated.js";
import {
  appendDecision,
  buildPacketCatalog,
  createPacketCatalogCache,
  parseDecisionInput,
  readDecisionRecords,
  selectViewTarget,
  type PacketCatalogCache,
} from "./decisions.js";
import { createViewEventHub, type ViewEventHub, type ViewWatch } from "./events.js";
import { resolveBindAddress } from "./network.js";
import {
  BUNDLE_SCOPE_CONFLICT_MESSAGE,
  BUNDLE_SCOPE_CONFLICT_RECOVERY,
  isSameSiteFrameAncestor,
  isSameSiteOriginPair,
  openArtifactBundle,
  parseFrameAncestors,
  probeCollaboration,
  readCollabIssueDetail,
  readCollabIssues,
  readCollabMilestones,
  validateCollabQuery,
  type OpenedArtifactBundle,
} from "./unified.js";
import {
  createSession,
  isAllowedHost,
  isAllowedOrigin,
  makeRefusal,
  matchTrustedProxy,
  resolveSandboxPath,
  resolveViewDocumentRequest,
  trustedProxyOrigins,
  verifyCsrf,
  type TrustedProxy,
  type ViewSession,
} from "./security.js";

export type StartViewOptions = {
  harnessDir?: string;
  port?: number;
  bind?: string;
  lang?: "auto" | "zh" | "en";
  open?: boolean;
  readOnly?: boolean;
  trustProxy?: readonly TrustedProxy[];
  target?: string;
  file?: string;
  embed?: "sidebar" | "panel";
  frameAncestors?: readonly string[];
  bundle?: string;
  userHome?: string;
  env?: Record<string, string | undefined>;
  maxSseClients?: number;
  serverTimeouts?: Partial<ViewServerTimeouts>;
  watch?: ViewWatch;
};

export type ViewServerTimeouts = {
  headersTimeout: number;
  keepAliveTimeout: number;
  requestTimeout: number;
};

export const VIEW_SERVER_TIMEOUTS: Readonly<ViewServerTimeouts> = {
  headersTimeout: 60_000,
  keepAliveTimeout: 5_000,
  requestTimeout: 60_000,
};

export const MAX_SSE_CLIENTS = 64;

type TargetLock = {
  bundleId: string;
  root: ViewRoot;
  relPath: string;
  standalone: boolean;
  initialFile?: string;
};

const VIEW_ROOT_NAMES = new Set<ViewRoot>(["notes", "iterations", "evidence"]);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const TARGET_OUT_OF_SCOPE_RECOVERY =
  "restart mstar view serve with --target for that bundle, or omit --target to browse all packets";
const SCOPE_ISSUES_DISABLED_RECOVERY =
  "restart mstar view serve without --target, --file, or --bundle to browse Issues and Milestones across all packets";
const COLLAB_METHOD_RECOVERY =
  "reload the workbench page; the Issues and Milestones panels are read-only and only accept GET";
const COLLAB_ISSUES_QUERY_RECOVERY =
  "request /api/issues with only disposition, kind, severity, q, limit (1-200), or offset, then reload the workbench page";
const COLLAB_MILESTONES_QUERY_RECOVERY =
  "request /api/milestones without query parameters, then reload the workbench page";
const COLLAB_ISSUE_ID_RECOVERY =
  "request /api/issues/<id> with a single issue id such as I-000001, then reload the workbench page";
const SSE_LIMIT_RECOVERY =
  "close another workbench tab or wait for an existing event stream to disconnect, then reload the workbench page";
const SSE_LIMIT_STATUS = 429;

export { encodeViewRelPath };

/** Convert a root-relative client file path to the packet-relative `?file=` query value. */
export function toQueryFileParam(
  target: { relPath: string; standalone?: boolean },
  clientFileRelPath: string,
): string {
  if (target.standalone === true || clientFileRelPath === target.relPath) {
    return basename(clientFileRelPath);
  }
  const prefix = `${target.relPath}/`;
  return clientFileRelPath.startsWith(prefix)
    ? clientFileRelPath.slice(prefix.length)
    : clientFileRelPath;
}

function canonicalTargetPath(target: Pick<TargetLock, "root" | "relPath">): string {
  return buildViewDeeplinkPath(target.root, target.relPath);
}

function isValidViewRoot(value: string): value is ViewRoot {
  return VIEW_ROOT_NAMES.has(value as ViewRoot);
}

function isCleanRelPath(relPath: string): boolean {
  if (relPath.length === 0 || CONTROL_CHAR_RE.test(relPath) || relPath.includes("\\")) return false;
  if (relPath.startsWith("/") || isAbsolute(relPath)) return false;
  return relPath.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function parseDeeplinkPath(pathname: string): { root: ViewRoot; relPath: string } | null {
  const rest = pathname.slice("/p/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const root = rest.slice(0, slash);
  if (!isValidViewRoot(root)) return null;
  const rawRel = rest.slice(slash + 1);
  if (rawRel.length === 0) return null;
  const segments: string[] = [];
  for (const rawSeg of rawRel.split("/")) {
    if (rawSeg.length === 0) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (
      decoded === "" ||
      decoded === "." ||
      decoded === ".." ||
      CONTROL_CHAR_RE.test(decoded) ||
      decoded.includes("\\") ||
      decoded.includes("/")
    ) {
      return null;
    }
    segments.push(decoded);
  }
  return { root, relPath: segments.join("/") };
}

function isTargetMember(target: TargetLock, root: string, relPath: string): boolean {
  if (root !== target.root) return false;
  if (target.standalone) return relPath === target.relPath;
  return relPath.startsWith(`${target.relPath}/`);
}

function canonicalFsPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isPathInTargetLock(
  roots: ViewRoots,
  target: TargetLock,
  root: string,
  relPath: string,
  absolutePath: string,
): boolean {
  if (!isTargetMember(target, root, relPath)) return false;
  const canonicalTarget = canonicalFsPath(join(roots[target.root], target.relPath));
  const canonicalFile = canonicalFsPath(absolutePath);
  if (target.standalone) return canonicalFile === canonicalTarget;
  return canonicalFile !== canonicalTarget && isContainedPath(canonicalTarget, canonicalFile);
}

function selectLockedTarget(ctx: RequestContext, targetLock: TargetLock) {
  const targetOnDisk = join(ctx.roots[targetLock.root], targetLock.relPath);
  if (!existsSync(targetOnDisk)) {
    ctx.catalog.invalidate();
    return {
      ok: false as const,
      refusal: makeRefusal(
        404,
        "view.target-not-found",
        targetLock.bundleId,
        `target bundle ${JSON.stringify(targetLock.bundleId)} is no longer available`,
        TARGET_OUT_OF_SCOPE_RECOVERY,
      ),
    };
  }
  const catalog = ctx.catalog.get();
  const packet = catalog.packets.find((candidate) => candidate.bundleId === targetLock.bundleId);
  if (!packet) {
    return {
      ok: false as const,
      refusal: makeRefusal(
        404,
        "view.target-not-found",
        targetLock.bundleId,
        `target bundle ${JSON.stringify(targetLock.bundleId)} is no longer available`,
        TARGET_OUT_OF_SCOPE_RECOVERY,
      ),
    };
  }
  return {
    ok: true as const,
    packets: [packet],
    decisions: catalog.decisions.filter((decision) => decision.bundleId === packet.bundleId),
    allDecisions: catalog.allDecisions.filter((decision) => decision.bundleId === packet.bundleId),
  };
}

function verifySingleToken(url: URL, session: ViewSession): boolean {
  const tokens = url.searchParams.getAll("token");
  return tokens.length === 1 && safeEqual(tokens[0]!, session.token);
}

function targetOutOfScopeRefusal(path: string, reason: string) {
  return makeRefusal(403, "view.target-out-of-scope", path, reason, TARGET_OUT_OF_SCOPE_RECOVERY);
}

function buildRedirectLocation(basePath: string, query: URLSearchParams, defaultFile?: string): string {
  const next = new URLSearchParams(query);
  next.delete("token");
  if (defaultFile !== undefined && !next.has("file")) next.set("file", defaultFile);
  const qs = next.toString();
  return qs.length > 0 ? `${basePath}?${qs}` : basePath;
}

export type RunningView = { url: string; port: number; close(): Promise<void> };

const MAX_BODY_BYTES = 16 * 1024;
const CLOSE_DRAIN_MS = 250;

const WORKBENCH_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const SANDBOX_CSP =
  "sandbox allow-scripts; default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";

function workbenchCsp(frameAncestors: string): string {
  return WORKBENCH_CSP.replace("frame-ancestors 'none'", `frame-ancestors ${frameAncestors}`);
}

function sandboxCsp(frameAncestors: string): string {
  const tokens = frameAncestors.split(" ").filter((token) => token !== "'none'");
  if (!tokens.includes("'self'")) tokens.push("'self'");
  return `${SANDBOX_CSP}; frame-ancestors ${tokens.join(" ")}`;
}

function cookieNameFor(port: number): string {
  return `mstar-view-session-${port}`;
}

function lockedCookieNameFor(port: number): string {
  return `mstar-view-locked-${port}`;
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"]);

function contentTypeFor(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isLoopbackPeer(req: IncomingMessage): boolean {
  const address = req.socket.remoteAddress ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function baseHeaders(extra: Record<string, string | string[]>): Record<string, string | string[]> {
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extra,
  };
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extra: Record<string, string | string[]> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, baseHeaders({ "content-type": "application/json; charset=utf-8", ...extra }));
  res.end(payload);
}

function sendRefusal(
  res: ServerResponse,
  refusal: { status: number; [key: string]: unknown },
  extra: Record<string, string | string[]> = {},
): void {
  sendJson(res, refusal.status, { refusal }, extra);
}

function sendInternalError(res: ServerResponse, path: string): void {
  if (res.writableEnded) return;
  if (res.headersSent) {
    res.end();
    return;
  }
  sendRefusal(
    res,
    makeRefusal(
      500,
      "view.internal-error",
      path,
      "unexpected view request failure",
      "retry the request; if it persists, restart mstar view and inspect the harness files",
    ),
  );
}

function sendText(res: ServerResponse, status: number, contentType: string, body: string, extra: Record<string, string | string[]> = {}): void {
  res.writeHead(status, baseHeaders({ "content-type": contentType, ...extra }));
  res.end(body);
}

function readBodyCapped(req: IncomingMessage, cap: number): Promise<{ ok: true; body: Buffer } | { ok: false }> {
  const { promise, resolve } = Promise.withResolvers<{ ok: true; body: Buffer } | { ok: false }>();
  const chunks: Buffer[] = [];
  let size = 0;
  let settled = false;
  const finish = (result: { ok: true; body: Buffer } | { ok: false }): void => {
    if (settled) return;
    settled = true;
    req.off("data", onData);
    req.off("end", onEnd);
    req.off("error", onError);
    resolve(result);
  };
  const onData = (chunk: Buffer): void => {
    size += chunk.length;
    if (size > cap) {
      chunks.length = 0;
      req.pause();
      finish({ ok: false });
      return;
    }
    chunks.push(chunk);
  };
  const onEnd = (): void => finish({ ok: true, body: Buffer.concat(chunks) });
  const onError = (): void => finish({ ok: false });
  req.on("data", onData);
  req.on("end", onEnd);
  req.on("error", onError);
  return promise;
}

function decodeSegmentPath(raw: string): string | null {
  try {
    return raw
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
  } catch {
    return null;
  }
}

function htmlShell(
  session: ViewSession,
  lang: StartViewOptions["lang"],
  shell: { embed?: "sidebar" | "panel"; locked: boolean },
): string {
  const mode = lang === "zh" || lang === "en" ? lang : "auto";
  const embedAttr = shell.embed !== undefined ? ` data-ms-embed="${shell.embed}"` : "";
  const lockedAttr = shell.locked ? ' data-ms-locked="1"' : "";
  let html = viewHtml.replace(/<html\b([^>]*)>/, (_whole, attrs: string) => {
    let nextAttrs = attrs;
    if (mode === "en") nextAttrs = attrs.replace(/lang="[^"]*"/, 'lang="en"');
    if (mode === "zh") nextAttrs = attrs.replace(/lang="[^"]*"/, 'lang="zh-CN"');
    return `<html${nextAttrs} data-ms-lang="${mode}" data-csrf="${session.csrf}"${embedAttr}${lockedAttr}>`;
  });
  if (!html.includes('data-csrf="')) {
    html = html.replace("<head>", `<head><meta name="csrf-token" content="${session.csrf}" />`);
  }
  return html;
}

type RequestContext = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  bindHost: string;
  port: number;
  trustedProxies: readonly TrustedProxy[];
  session: ViewSession;
  roots: ViewRoots;
  readOnly: boolean;
  lang: StartViewOptions["lang"];
  harnessDir: string | undefined;
  embed: StartViewOptions["embed"];
  frameAncestors: string;
  bundleManifest: ArtifactManifest | undefined;
  bundleName: string | undefined;
  targetLock: TargetLock | undefined;
  catalog: PacketCatalogCache;
  hub: ViewEventHub;
};

// see packages/commands/src/view/events.ts (ViewEventHub.isHealthy) — a refresh forces a rebuild; an unhealthy watcher bypasses the cache.
function refreshCatalogForRead(ctx: RequestContext): void {
  if (ctx.url.searchParams.get("refresh") === "1" || !ctx.hub.isHealthy()) ctx.catalog.invalidate();
}

function refererIsDeeplink(referer: string | undefined): boolean {
  if (referer === undefined) return false;
  try {
    return new URL(referer).pathname.startsWith("/p/");
  } catch {
    return false;
  }
}

function collaborationHarnessDir(ctx: RequestContext): string | undefined {
  return ctx.bundleManifest === undefined ? ctx.harnessDir : undefined;
}

function lockedRequestScope(ctx: RequestContext): boolean {
  return (
    ctx.targetLock !== undefined ||
    ctx.bundleManifest !== undefined ||
    ctx.url.searchParams.get("scope") === "locked" ||
    parseCookies(ctx.req.headers.cookie)[lockedCookieNameFor(ctx.port)] === "1" ||
    refererIsDeeplink(ctx.req.headers.referer)
  );
}

function expectedOrigin(ctx: RequestContext): string {
  const hostHeader = ctx.req.headers.host ?? "";
  if (ctx.trustedProxies.length > 0 && isLoopbackPeer(ctx.req)) {
    const forwardedHost = firstHeader(ctx.req.headers["x-forwarded-host"])?.split(",")[0]?.trim();
    const forwardedProto = firstHeader(ctx.req.headers["x-forwarded-proto"])?.split(",")[0]?.trim();
    const validatedProto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : undefined;
    const matched = matchTrustedProxy(ctx.trustedProxies, forwardedHost, validatedProto);
    if (matched !== null) {
      const scheme = matched.entry.scheme ?? validatedProto ?? "https";
      return new URL(`${scheme}://${forwardedHost}`).origin;
    }
  }
  return `http://${hostHeader}`;
}

function handleSandbox(ctx: RequestContext): void {
  const { res, url } = ctx;
  const rest = url.pathname.slice("/sandbox/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    sendRefusal(res, makeRefusal(403, "view.out-of-root", url.pathname, "sandbox request is missing a capability or path", "open the prototype from the packet view"));
    return;
  }
  let capability: string;
  try {
    capability = decodeURIComponent(rest.slice(0, slash));
  } catch {
    sendRefusal(res, makeRefusal(403, "view.out-of-root", url.pathname, "sandbox capability is malformed", "reload the packet view and open the prototype again"));
    return;
  }
  const rel = rest.slice(slash + 1);
  const catalog = ctx.catalog.get();
  const resolved = resolveSandboxPath(
    { roots: ctx.roots, capabilities: catalog.capabilities },
    capability,
    rel,
    ctx.targetLock ? { root: ctx.targetLock.root, relPath: ctx.targetLock.relPath } : undefined,
  );
  if (!resolved.ok) {
    sendRefusal(res, resolved.refusal);
    return;
  }
  if (ctx.targetLock && !isPathInTargetLock(ctx.roots, ctx.targetLock, resolved.root, resolved.relPath, resolved.absolutePath)) {
    sendRefusal(res, targetOutOfScopeRefusal(`${resolved.root}/${resolved.relPath}`, "sandbox asset is outside the active --target selection"));
    return;
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved.absolutePath);
  } catch {
    sendRefusal(res, makeRefusal(403, "view.not-found", `${resolved.root}/${resolved.relPath}`, "sandbox asset could not be read", "reload the packet view and open the prototype again"));
    return;
  }
  res.writeHead(
    200,
    baseHeaders({
      "content-type": contentTypeFor(resolved.relPath),
      "content-security-policy": sandboxCsp(ctx.frameAncestors),
      "content-length": String(bytes.length),
    }),
  );
  res.end(bytes);
}

function handleViewAsset(ctx: RequestContext): void {
  const { res, url } = ctx;
  const raw = url.pathname.slice("/view/".length);
  const slash = raw.indexOf("/");
  if (slash <= 0) {
    if (ctx.targetLock) {
      sendRefusal(res, targetOutOfScopeRefusal(url.pathname, "view asset is outside the active --target selection"));
      return;
    }
    sendRefusal(res, makeRefusal(403, "view.out-of-root", url.pathname, "view asset request is missing a root or path", "open the file from the packet view"));
    return;
  }
  const root = raw.slice(0, slash);
  const decoded = decodeSegmentPath(raw.slice(slash + 1));
  if (decoded === null) {
    if (ctx.targetLock) {
      sendRefusal(res, targetOutOfScopeRefusal(url.pathname, "view asset is outside the active --target selection"));
      return;
    }
    sendRefusal(res, makeRefusal(403, "view.out-of-root", url.pathname, "view asset path is malformed", "open the file from the packet view"));
    return;
  }
  if (ctx.targetLock && (!isValidViewRoot(root) || !isCleanRelPath(decoded) || !isTargetMember(ctx.targetLock, root, decoded))) {
    sendRefusal(res, targetOutOfScopeRefusal(`${root}/${decoded}`, "view asset is outside the active --target selection"));
    return;
  }
  const resolved = resolveViewDocumentRequest(ctx.roots, { root: root as never, relPath: decoded });
  if (!resolved.ok) {
    sendRefusal(res, resolved.refusal);
    return;
  }
  if (ctx.targetLock && !isPathInTargetLock(ctx.roots, ctx.targetLock, resolved.root, resolved.relPath, resolved.absolutePath)) {
    sendRefusal(res, targetOutOfScopeRefusal(`${resolved.root}/${resolved.relPath}`, "view asset is outside the active --target selection"));
    return;
  }
  const ext = extname(resolved.relPath).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) {
    sendRefusal(res, makeRefusal(403, "view.out-of-root", `${resolved.root}/${resolved.relPath}`, "only image assets are served from this route", "open Markdown through the document API and HTML prototypes through the sandbox"));
    return;
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved.absolutePath);
  } catch {
    sendRefusal(res, makeRefusal(403, "view.not-found", `${resolved.root}/${resolved.relPath}`, "image asset could not be read", "check the path against the packet index"));
    return;
  }
  res.writeHead(
    200,
    baseHeaders({
      "content-type": contentTypeFor(resolved.relPath),
      "content-security-policy": "default-src 'none'; sandbox",
      "content-length": String(bytes.length),
    }),
  );
  res.end(bytes);
}

async function handlePackets(ctx: RequestContext): Promise<void> {
  refreshCatalogForRead(ctx);
  const { res } = ctx;
  const selected = ctx.targetLock
    ? selectLockedTarget(ctx, ctx.targetLock)
    : selectViewTarget(ctx.catalog.get(), undefined);
  if (!selected.ok) {
    sendRefusal(res, selected.refusal);
    return;
  }
  const bundleMode = ctx.bundleManifest !== undefined;
  const scope = ctx.targetLock
    ? {
        mode: "target" as const,
        bundleId: ctx.targetLock.bundleId,
        ...(ctx.targetLock.initialFile !== undefined ? { file: ctx.targetLock.initialFile } : {}),
      }
    : bundleMode
      ? {
          mode: "bundle" as const,
          ...(ctx.bundleName !== undefined ? { bundleName: ctx.bundleName } : {}),
        }
      : { mode: "all" as const };
  const collabDir = collaborationHarnessDir(ctx);
  const collaboration = collabDir === undefined ? false : await probeCollaboration(collabDir);
  const scoped = lockedRequestScope(ctx);
  const capabilities = {
    collaboration,
    issues: scoped ? false : collaboration,
    milestones: scoped ? false : collaboration,
  };
  sendJson(res, 200, { packets: selected.packets, readOnly: ctx.readOnly, scope, capabilities });
}

type CollabRoute = "issues" | "issue-detail" | "milestones";

function searchParamsRecord(searchParams: URLSearchParams): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = Object.create(null);
  for (const [key, value] of searchParams) {
    if (!Object.hasOwn(out, key)) out[key] = value;
  }
  return out;
}

function parseIssueDetailId(pathname: string): { ok: true; id: string } | { ok: false } {
  const raw = pathname.slice("/api/issues/".length);
  if (raw.length === 0) return { ok: false };
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return { ok: false };
  }
  if (id.length === 0 || id === "." || id === ".." || id.includes("/") || id.includes("\\") || CONTROL_CHAR_RE.test(id)) {
    return { ok: false };
  }
  return { ok: true, id };
}

async function handleCollabRead(ctx: RequestContext, route: CollabRoute, id?: string): Promise<void> {
  const { res, url } = ctx;
  const params = searchParamsRecord(url.searchParams);
  const invalid = validateCollabQuery(route, params, id);
  if (invalid !== null) {
    const recovery =
      route === "issues"
        ? COLLAB_ISSUES_QUERY_RECOVERY
        : route === "milestones"
          ? COLLAB_MILESTONES_QUERY_RECOVERY
          : COLLAB_ISSUE_ID_RECOVERY;
    sendRefusal(res, makeRefusal(400, "view.invalid-query", url.pathname, invalid, recovery));
    return;
  }
  const collabDir = collaborationHarnessDir(ctx);
  if (collabDir === undefined) {
    if (route === "issues") {
      sendJson(res, 200, { available: false, items: [], total: 0 });
    } else if (route === "issue-detail") {
      sendJson(res, 200, { available: false });
    } else {
      sendJson(res, 200, { available: false, milestones: [], issues: [], unassignedIssues: 0 });
    }
    return;
  }
  if (route === "issues") {
    const result = await readCollabIssues(collabDir, params);
    sendJson(
      res,
      200,
      result.available ? { available: true, ...result.data } : { available: false, items: [], total: 0 },
    );
    return;
  }
  if (route === "issue-detail") {
    const result = await readCollabIssueDetail(collabDir, id ?? "");
    sendJson(res, 200, result.available ? { available: true, issue: result.data } : { available: false });
    return;
  }
  const result = await readCollabMilestones(collabDir);
  sendJson(
    res,
    200,
    result.available
      ? { available: true, ...result.data }
      : { available: false, milestones: [], issues: [], unassignedIssues: 0 },
  );
}

async function handlePostDecision(ctx: RequestContext): Promise<void> {
  const { req, res } = ctx;
  const capped = await readBodyCapped(req, MAX_BODY_BYTES);
  if (!capped.ok) {
    res.once("finish", () => {
      const socket = req.socket;
      if (!socket) return;
      socket.end();
      socket.once("finish", () => socket.destroy());
    });
    sendRefusal(
      res,
      {
        status: 413,
        code: "view.body-too-large",
        path: "/api/decisions",
        reason: "decision payload exceeds the 16KB request cap",
        recovery: "shorten the note and resubmit the decision from the workbench",
      },
      { connection: "close" },
    );
    return;
  }
  const contentType = (firstHeader(req.headers["content-type"]) ?? "").split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    sendRefusal(res, makeRefusal(403, "view.invalid-content-type", "/api/decisions", "decisions require Content-Type application/json", "reload the workbench and submit through the decision form"));
    return;
  }
  const csrf = firstHeader(req.headers["x-mstar-view-token"]);
  if (!verifyCsrf(ctx.session, csrf)) {
    sendRefusal(res, makeRefusal(403, "view.csrf-mismatch", "/api/decisions", "CSRF token is missing or does not match this session", "reload the workbench page and submit the decision again"));
    return;
  }
  if (!isAllowedOrigin(expectedOrigin(ctx), firstHeader(req.headers.origin))) {
    sendRefusal(res, makeRefusal(403, "view.origin-mismatch", "/api/decisions", "decision Origin must exactly match the workbench origin", "reload the workbench from its printed URL and submit the decision again"));
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(capped.body.toString("utf8"));
  } catch {
    sendRefusal(res, makeRefusal(403, "view.invalid-json", "/api/decisions", "decision body is not valid JSON", "reload the workbench and submit the decision again"));
    return;
  }
  const input = parseDecisionInput(parsed);
  if (!input) {
    sendRefusal(res, makeRefusal(403, "view.invalid-decision", "/api/decisions", "decision payload does not match the accepted shape", "reload the workbench and submit the decision form again"));
    return;
  }
  if (ctx.targetLock && input.bundleId !== ctx.targetLock.bundleId) {
    sendRefusal(
      res,
      targetOutOfScopeRefusal(input.bundleId, "bundle is outside the active --target selection"),
    );
    return;
  }
  const selected = ctx.targetLock
    ? selectLockedTarget(ctx, ctx.targetLock)
    : selectViewTarget(ctx.catalog.get(), undefined);
  if (!selected.ok) {
    sendRefusal(res, selected.refusal);
    return;
  }
  const allowed = new Set(selected.packets.map((packet) => packet.bundleId));
  const result = appendDecision(ctx.roots, input, { readOnly: ctx.readOnly });
  if (!result.ok) {
    sendRefusal(res, result.refusal);
    return;
  }
  ctx.catalog.invalidate();
  sendJson(res, 200, {
    receipt: result.receipt,
    records: result.records.filter((record) => allowed.has(record.bundleId)),
  });
}

function handleDocument(ctx: RequestContext): void {
  const { res, url } = ctx;
  const root = url.searchParams.get("root") ?? "";
  const relPath = url.searchParams.get("relPath") ?? "";
  if (ctx.targetLock && (!isValidViewRoot(root) || !isCleanRelPath(relPath) || !isTargetMember(ctx.targetLock, root, relPath))) {
    sendRefusal(res, targetOutOfScopeRefusal(`${root}/${relPath}`, "document is outside the active --target selection"));
    return;
  }
  const resolved = resolveViewDocumentRequest(ctx.roots, { root: root as never, relPath });
  if (!resolved.ok) {
    sendRefusal(res, resolved.refusal);
    return;
  }
  if (ctx.targetLock && !isPathInTargetLock(ctx.roots, ctx.targetLock, resolved.root, resolved.relPath, resolved.absolutePath)) {
    sendRefusal(res, targetOutOfScopeRefusal(`${resolved.root}/${resolved.relPath}`, "document is outside the active --target selection"));
    return;
  }
  if (!/\.(?:md|markdown)$/i.test(resolved.relPath)) {
    sendRefusal(res, makeRefusal(403, "view.out-of-root", `${resolved.root}/${resolved.relPath}`, "only Markdown documents are rendered by this endpoint", "open images and prototypes from the packet view"));
    return;
  }
  let source: string;
  try {
    if (!statSync(resolved.absolutePath).isFile()) throw new Error("not a file");
    source = readFileSync(resolved.absolutePath, "utf8");
  } catch {
    sendRefusal(res, makeRefusal(403, "view.not-found", `${resolved.root}/${resolved.relPath}`, "document could not be read", "check the path against the packet index"));
    return;
  }
  const document = renderViewMarkdown({
    roots: ctx.roots,
    root: resolved.root,
    relPath: resolved.relPath,
    source,
  });
  sendJson(res, 200, { document });
}

function handleEvents(
  ctx: RequestContext,
  hub: ViewEventHub,
  clients: Set<ServerResponse>,
  maxClients: number,
): void {
  const { req, res } = ctx;
  if (clients.size >= maxClients) {
    sendRefusal(
      res,
      makeRefusal(
        SSE_LIMIT_STATUS,
        "view.sse-limit-reached",
        "/api/events",
        "too many concurrent SSE clients are connected to this workbench",
        SSE_LIMIT_RECOVERY,
      ),
    );
    return;
  }
  const unsubscribe = hub.subscribe((payload) => {
    if (!res.writableEnded) res.write(payload);
  });
  clients.add(res);
  const cleanup = (): void => {
    unsubscribe();
    clients.delete(res);
  };
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.writeHead(
    200,
    baseHeaders({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "content-security-policy": WORKBENCH_CSP,
    }),
  );
  res.write(": connected\n\n");
}

function createViewHandler(
  roots: ViewRoots,
  session: ViewSession,
  bindHost: string,
  port: number,
  options: StartViewOptions,
  targetLock: TargetLock | undefined,
  hub: ViewEventHub,
  sseClients: Set<ServerResponse>,
  catalog: PacketCatalogCache,
  harnessDir: string | undefined,
  frameAncestors: string,
  bundleManifest: ArtifactManifest | undefined,
  bundleName: string | undefined,
  maxSseClients: number,
): (req: IncomingMessage, res: ServerResponse) => void {
  const trustedProxies = options.trustProxy ?? [];
  const cookieName = cookieNameFor(port);
  const lockedCookieName = lockedCookieNameFor(port);
  const lockedCookieSet = `${lockedCookieName}=1; Path=/; HttpOnly; SameSite=Lax`;
  const lockedCookieClear = `${lockedCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  const dispatch = (req: IncomingMessage, res: ServerResponse): void => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      sendRefusal(res, makeRefusal(403, "view.invalid-request", req.url ?? "/", "request URL is malformed", "reload the workbench from its printed URL"));
      return;
    }
    if (!isAllowedHost({ host: bindHost, port, trustedProxies }, req.headers.host)) {
      sendRefusal(res, makeRefusal(403, "view.host-refused", url.pathname, "Host header does not match the workbench listener", "open the workbench from the exact URL printed at startup"));
      return;
    }
    const ctx: RequestContext = {
      req,
      res,
      url,
      bindHost,
      port,
      trustedProxies,
      session,
      roots,
      readOnly: options.readOnly === true,
      lang: options.lang ?? "auto",
      harnessDir,
      embed: options.embed,
      frameAncestors,
      bundleManifest,
      bundleName,
      targetLock,
      catalog,
      hub,
    };

    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (pathname === "/" || pathname === "/index.html") {
      if (method !== "GET") {
        sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for the workbench shell", "open the workbench URL in a browser"));
        return;
      }
      if (url.searchParams.has("token")) {
        if (!verifySingleToken(url, session)) {
          sendRefusal(res, makeRefusal(403, "view.invalid-token", pathname, "session token does not match this workbench session", "open the exact URL printed at startup"));
          return;
        }
        const defaultFile = targetLock?.initialFile !== undefined
          ? toQueryFileParam(targetLock, targetLock.initialFile)
          : undefined;
        const location = targetLock
          ? buildRedirectLocation(canonicalTargetPath(targetLock), url.searchParams, defaultFile)
          : buildRedirectLocation("/", url.searchParams);
        res.writeHead(
          302,
          baseHeaders({
            location,
            "set-cookie": `${cookieName}=${session.token}; Path=/; HttpOnly; SameSite=Lax`,
          }),
        );
        res.end();
        return;
      }
      const cookie = parseCookies(req.headers.cookie)[cookieName];
      if (!cookie || !safeEqual(cookie, session.token)) {
        sendRefusal(res, makeRefusal(403, "view.auth-required", pathname, "a valid workbench session cookie is required", "open the exact URL printed at startup to start a session"));
        return;
      }
      if (targetLock) {
        const defaultFile = targetLock.initialFile !== undefined
          ? toQueryFileParam(targetLock, targetLock.initialFile)
          : undefined;
        const location = buildRedirectLocation(canonicalTargetPath(targetLock), url.searchParams, defaultFile);
        res.writeHead(302, baseHeaders({ location }));
        res.end();
        return;
      }
      const full = url.searchParams.get("full") === "1";
      const scopeLocked = url.searchParams.get("scope") === "locked";
      if (sendCrossSiteFrameAncestorsRefusal(ctx, pathname)) return;
      sendText(
        res,
        200,
        "text/html; charset=utf-8",
        htmlShell(session, ctx.lang, { ...(full || ctx.embed === undefined ? {} : { embed: ctx.embed }), locked: false }),
        {
          "content-security-policy": workbenchCsp(ctx.frameAncestors),
          "set-cookie": scopeLocked ? lockedCookieSet : lockedCookieClear,
        },
      );
      return;
    }

    if (pathname.startsWith("/p/")) {
      if (method !== "GET") {
        sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for the workbench shell", "open the workbench URL in a browser"));
        return;
      }
      const parsedDeeplink = parseDeeplinkPath(pathname);
      if (!parsedDeeplink) {
        sendRefusal(res, makeRefusal(403, "view.out-of-root", pathname, "deeplink path is invalid", "open a packet deeplink from the workbench URL"));
        return;
      }
      if (
        targetLock &&
        (parsedDeeplink.root !== targetLock.root ||
          (parsedDeeplink.relPath !== targetLock.relPath &&
            !isTargetMember(targetLock, parsedDeeplink.root, parsedDeeplink.relPath)))
      ) {
        sendRefusal(res, targetOutOfScopeRefusal(pathname, "deeplink path is outside the active --target selection"));
        return;
      }
      if (url.searchParams.has("token")) {
        if (!verifySingleToken(url, session)) {
          sendRefusal(res, makeRefusal(403, "view.invalid-token", pathname, "session token does not match this workbench session", "open the exact URL printed at startup"));
          return;
        }
        const location = buildRedirectLocation(pathname, url.searchParams);
        res.writeHead(
          302,
          baseHeaders({
            location,
            "set-cookie": [
              `${cookieName}=${session.token}; Path=/; HttpOnly; SameSite=Lax`,
              lockedCookieSet,
            ],
          }),
        );
        res.end();
        return;
      }
      const cookie = parseCookies(req.headers.cookie)[cookieName];
      if (!cookie || !safeEqual(cookie, session.token)) {
        sendRefusal(res, makeRefusal(403, "view.auth-required", pathname, "a valid workbench session cookie is required", "open the exact URL printed at startup to start a session"));
        return;
      }
      const full = url.searchParams.get("full") === "1";
      if (sendCrossSiteFrameAncestorsRefusal(ctx, pathname)) return;
      sendText(
        res,
        200,
        "text/html; charset=utf-8",
        htmlShell(session, ctx.lang, { ...(full || ctx.embed === undefined ? {} : { embed: ctx.embed }), locked: true }),
        { "content-security-policy": workbenchCsp(ctx.frameAncestors), "set-cookie": lockedCookieSet },
      );
      return;
    }

    if (pathname === "/assets/app.js" || pathname === "/app.js") {
      sendText(res, 200, "application/javascript; charset=utf-8", viewJs, { "content-security-policy": WORKBENCH_CSP });
      return;
    }
    if (pathname === "/assets/styles.css" || pathname === "/styles.css") {
      sendText(res, 200, "text/css; charset=utf-8", viewCss, { "content-security-policy": WORKBENCH_CSP });
      return;
    }

    if (pathname.startsWith("/sandbox/")) {
      if (method !== "GET") {
        sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for sandbox assets", "open the prototype from the packet view"));
        return;
      }
      handleSandbox(ctx);
      return;
    }

    if (pathname.startsWith("/view/")) {
      const cookie = parseCookies(req.headers.cookie)[cookieName];
      if (!cookie || !safeEqual(cookie, session.token)) {
        sendRefusal(res, makeRefusal(403, "view.auth-required", pathname, "a valid workbench session cookie is required", "open the exact URL printed at startup to start a session"));
        return;
      }
      if (method !== "GET") {
        sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for view assets", "open the file from the packet view"));
        return;
      }
      handleViewAsset(ctx);
      return;
    }

    if (pathname.startsWith("/api/")) {
      const cookie = parseCookies(req.headers.cookie)[cookieName];
      if (!cookie || !safeEqual(cookie, session.token)) {
        sendRefusal(res, makeRefusal(403, "view.auth-required", pathname, "a valid workbench session cookie is required", "open the exact URL printed at startup to start a session"));
        return;
      }
      if (pathname === "/api/packets") {
        if (method !== "GET") {
          sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for the packet index", "reload the workbench page"));
          return;
        }
        void handlePackets(ctx).catch(() => {
          sendInternalError(res, "/api/packets");
        });
        return;
      }
      if (pathname === "/api/bundle") {
        if (method !== "GET") {
          sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for the bundle manifest", "reload the workbench page"));
          return;
        }
        if (ctx.bundleManifest === undefined) {
          sendRefusal(
            res,
            makeRefusal(
              404,
              "view.not-found",
              pathname,
              "no artifact bundle is loaded in this workbench",
              "restart mstar view serve --bundle <path> to inspect an artifact bundle",
            ),
          );
          return;
        }
        sendJson(res, 200, ctx.bundleManifest);
        return;
      }
      if (pathname === "/api/decisions") {
        if (method === "GET") {
          refreshCatalogForRead(ctx);
          const selected = ctx.targetLock
            ? selectLockedTarget(ctx, ctx.targetLock)
            : selectViewTarget(ctx.catalog.get(), undefined);
          if (!selected.ok) {
            sendRefusal(res, selected.refusal);
            return;
          }
          const allowed = new Set(selected.packets.map((packet) => packet.bundleId));
          const records = readDecisionRecords(roots).filter((record) => allowed.has(record.bundleId));
          sendJson(res, 200, {
            decisions: selected.decisions,
            allDecisions: selected.allDecisions,
            records,
            readOnly: ctx.readOnly,
          });
          return;
        }
        if (method === "POST") {
          void handlePostDecision(ctx).catch(() => {
            sendInternalError(res, "/api/decisions");
          });
          return;
        }
        sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET and POST are allowed for decisions", "reload the workbench page"));
        return;
      }
      if (pathname === "/api/issues" || pathname.startsWith("/api/issues/") || pathname === "/api/milestones") {
        if (method !== "GET") {
          sendRefusal(
            res,
            makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for collaboration reads", COLLAB_METHOD_RECOVERY),
          );
          return;
        }
        if (lockedRequestScope(ctx)) {
          sendRefusal(
            res,
            makeRefusal(
              403,
              "view.scope-issues-disabled",
              pathname,
              "target, bundle, or locked scope never loads Issues and Milestones",
              SCOPE_ISSUES_DISABLED_RECOVERY,
            ),
          );
          return;
        }
        if (pathname === "/api/issues") {
          void handleCollabRead(ctx, "issues").catch(() => {
            sendInternalError(res, pathname);
          });
          return;
        }
        if (pathname === "/api/milestones") {
          void handleCollabRead(ctx, "milestones").catch(() => {
            sendInternalError(res, pathname);
          });
          return;
        }
        const parsedId = parseIssueDetailId(pathname);
        if (!parsedId.ok) {
          sendRefusal(
            res,
            makeRefusal(
              400,
              "view.invalid-request",
              pathname,
              "issue id must be a single non-empty path segment",
              COLLAB_ISSUE_ID_RECOVERY,
            ),
          );
          return;
        }
        void handleCollabRead(ctx, "issue-detail", parsedId.id).catch(() => {
          sendInternalError(res, pathname);
        });
        return;
      }
      if (pathname === "/api/document") {
        if (method !== "GET") {
          sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for documents", "reload the workbench page"));
          return;
        }
        handleDocument(ctx);
        return;
      }
      if (pathname === "/api/events") {
        if (method !== "GET") {
          sendRefusal(res, makeRefusal(403, "view.method-not-allowed", pathname, "only GET is allowed for events", "reload the workbench page"));
          return;
        }
        handleEvents(ctx, hub, sseClients, maxSseClients);
        return;
      }
      sendRefusal(res, makeRefusal(403, "view.not-found", pathname, "unknown workbench API route", "reload the workbench page"));
      return;
    }

    sendRefusal(res, makeRefusal(403, "view.not-found", pathname, "unknown workbench route", "open the workbench from its printed URL"));
  };
  return (req: IncomingMessage, res: ServerResponse): void => {
    try {
      dispatch(req, res);
    } catch {
      sendInternalError(res, req.url ?? "/");
    }
  };
}

function resolveFrameAncestorsCsp(options: StartViewOptions): string {
  if (options.frameAncestors !== undefined) {
    const parsed = parseFrameAncestors(options.frameAncestors.join(","));
    if (!parsed.ok) {
      throw Object.assign(new Error(parsed.message), {
        code: "command.invalid-input",
        status: 400,
        recovery: parsed.recovery,
      });
    }
    return parsed.value;
  }
  return options.embed !== undefined ? "'self'" : "'none'";
}

const CROSS_SITE_FRAME_ANCESTORS_RECOVERY =
  "Run mstar view serve --frame-ancestors 'self' or a comma-separated list of same-site http origins matching the workbench host (same scheme and host, any port); cross-site ancestors cannot send the SameSite=Lax session cookie, then restart the listener.";

function assertSameSiteFrameAncestors(
  frameAncestors: string,
  bindHost: string,
  trustedProxies: readonly TrustedProxy[],
): void {
  const proxyOrigins = trustedProxyOrigins(trustedProxies);
  for (const token of frameAncestors.split(" ")) {
    if (token === "'self'" || token === "'none'") continue;
    const sameSite =
      isSameSiteFrameAncestor(bindHost, token) ||
      proxyOrigins.some((origin) => isSameSiteOriginPair(origin, token));
    if (!sameSite) {
      throw Object.assign(
        new Error(`frame-ancestors origin ${token} is cross-site to the workbench host and cannot authenticate with the SameSite=Lax session cookie`),
        { code: "command.invalid-input", status: 400, recovery: CROSS_SITE_FRAME_ANCESTORS_RECOVERY },
      );
    }
  }
}

function requestFrameAncestorsCrossSite(frameAncestors: string, workbenchOrigin: string): string | undefined {
  for (const token of frameAncestors.split(" ")) {
    if (token === "'self'" || token === "'none'") continue;
    if (!isSameSiteOriginPair(workbenchOrigin, token)) return token;
  }
  return undefined;
}

function sendCrossSiteFrameAncestorsRefusal(ctx: RequestContext, pathname: string): boolean {
  const workbenchOrigin = expectedOrigin(ctx);
  const crossSite = requestFrameAncestorsCrossSite(ctx.frameAncestors, workbenchOrigin);
  if (crossSite === undefined) return false;
  sendRefusal(
    ctx.res,
    makeRefusal(
      403,
      "view.frame-ancestors-cross-site",
      pathname,
      `frame-ancestors origin ${crossSite} is cross-site to ${workbenchOrigin} and cannot authenticate with the SameSite=Lax session cookie`,
      CROSS_SITE_FRAME_ANCESTORS_RECOVERY,
    ),
  );
  return true;
}

/** Start the standalone review workbench HTTP server on the requested bind address. */
export async function startView(options: StartViewOptions = {}): Promise<RunningView> {
  const harnessDir = (options.harnessDir !== undefined ? resolve(options.harnessDir) : resolveHarnessDir(process.cwd())) ?? undefined;
  if (!harnessDir && options.bundle === undefined) {
    throw new Error("harness dir not found; pass --harness <path>, pass --bundle <path>, or run from a repository with .mstar");
  }
  if (options.bundle !== undefined && (options.target !== undefined || options.file !== undefined)) {
    throw Object.assign(new Error(BUNDLE_SCOPE_CONFLICT_MESSAGE), {
      code: "command.invalid-input",
      status: 400,
      recovery: BUNDLE_SCOPE_CONFLICT_RECOVERY,
    });
  }
  const effectiveLang: "auto" | "zh" | "en" =
    options.lang === "zh" || options.lang === "en"
      ? options.lang
      : resolveLanguagePreferences({
          ...(harnessDir !== undefined ? { harnessDir } : {}),
          explicitProcess: "auto",
          ...(options.userHome !== undefined ? { userHome: options.userHome } : {}),
          ...(options.env !== undefined ? { env: options.env } : {}),
        }).process;
  const frameAncestors = resolveFrameAncestorsCsp(options);
  let bundle: OpenedArtifactBundle | undefined;
  try {
    const bind = resolveBindAddress(options.bind, networkInterfaces());
    if (!bind.ok) throw new Error(`${bind.reason}; ${bind.recovery}`);
    const bindHost = bind.host;
    assertSameSiteFrameAncestors(frameAncestors, bindHost, options.trustProxy ?? []);
    const resolvedBundlePath = options.bundle !== undefined ? resolve(options.bundle) : undefined;
    bundle = resolvedBundlePath !== undefined ? openArtifactBundle(resolvedBundlePath) : undefined;
    const bundleName = resolvedBundlePath !== undefined ? basename(resolvedBundlePath) : undefined;
    const roots = bundle ? bundle.roots : resolveViewRoots(harnessDir!);
    const secret = randomBytes(32).toString("hex");
    const initialCatalog = buildPacketCatalog(roots, secret);
    const preflight = selectViewTarget(initialCatalog, options.target, {
      roots,
      ...(options.file !== undefined ? { file: options.file } : {}),
    });
    if (!preflight.ok) {
      throw Object.assign(new Error(preflight.refusal.reason), {
        code: preflight.refusal.code,
        recovery: preflight.refusal.recovery,
        status: preflight.refusal.status,
      });
    }
    const hasTarget = (options.target?.trim() ?? "") !== "";
    const lockedPacket = hasTarget ? preflight.packets[0] : undefined;
    const targetLock: TargetLock | undefined = lockedPacket
      ? {
          bundleId: lockedPacket.bundleId,
          root: lockedPacket.root,
          relPath: lockedPacket.relPath,
          standalone: lockedPacket.standalone === true,
          ...(preflight.initialFile !== undefined ? { initialFile: preflight.initialFile } : {}),
        }
      : undefined;
    const session = createSession();
    const sseClients = new Set<ServerResponse>();
    const sockets = new Set<Socket>();

    let actualPort = options.port ?? 0;
    let handler: ((req: IncomingMessage, res: ServerResponse) => void) | undefined;
    const server = createServer((req, res) => handler?.(req, res));
    const timeouts = { ...VIEW_SERVER_TIMEOUTS, ...options.serverTimeouts };
    server.headersTimeout = timeouts.headersTimeout;
    server.keepAliveTimeout = timeouts.keepAliveTimeout;
    server.requestTimeout = timeouts.requestTimeout;
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(actualPort, bindHost, () => {
        server.off("error", rejectListen);
        const address = server.address() as AddressInfo | null;
        actualPort = address?.port ?? actualPort;
        resolveListen();
      });
    });

    const hub = createViewEventHub(roots, {
      ...(targetLock ? { scope: { root: targetLock.root, relPath: targetLock.relPath } } : {}),
      ...(options.watch !== undefined ? { watchImpl: options.watch } : {}),
    });
    const catalog = createPacketCatalogCache(roots, secret, initialCatalog);
    hub.subscribe((payload) => {
      if (payload.startsWith("event: update") || payload.startsWith("event: owner-decision")) {
        catalog.invalidate();
      }
    });
    handler = createViewHandler(
      roots,
      session,
      bindHost,
      actualPort,
      { ...options, readOnly: bundle !== undefined ? true : options.readOnly === true, lang: effectiveLang, trustProxy: options.trustProxy ?? [] },
      targetLock,
      hub,
      sseClients,
      catalog,
      harnessDir,
      frameAncestors,
      bundle?.manifest,
      bundleName,
      options.maxSseClients ?? MAX_SSE_CLIENTS,
    );

    const urlHost = bindHost.includes(":") ? `[${bindHost}]` : bindHost;
    let url: string;
    if (targetLock) {
      const params = new URLSearchParams();
      if (targetLock.initialFile !== undefined) {
        params.set("file", toQueryFileParam(targetLock, targetLock.initialFile));
      }
      params.set("token", session.token);
      url = `http://${urlHost}:${actualPort}${canonicalTargetPath(targetLock)}?${params.toString()}`;
    } else {
      url = `http://${urlHost}:${actualPort}/?token=${session.token}`;
    }

    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => {
      if (closing) return closing;
      const { promise, resolve: resolveClose, reject: rejectClose } = Promise.withResolvers<void>();
      closing = promise;
      hub.close();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
        }
      }
      sseClients.clear();
      const force = setTimeout(() => {
        server.closeAllConnections?.();
        for (const socket of sockets) socket.destroy();
      }, CLOSE_DRAIN_MS);
      force.unref?.();
      server.close(() => {
        clearTimeout(force);
        try {
          bundle?.cleanup();
          resolveClose();
        } catch (error) {
          rejectClose(error);
        }
      });
      server.closeIdleConnections?.();
      return closing;
    };

    return { url, port: actualPort, close };
  } catch (error) {
    try {
      bundle?.cleanup();
    } catch {}
    throw error;
  }
}

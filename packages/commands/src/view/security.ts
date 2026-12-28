import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  isContainedPath,
  isSensitivePath,
  resolveViewResource,
  type ViewRefusal,
  type ViewResourceRequest,
  type ViewResourceResult,
  type ViewRoot,
} from "@mstar-harness/engine/view";
import type { TrustedProxy } from "../types.js";

export type { TrustedProxy } from "../types.js";

export type SecurityRoots = { notes: string; iterations: string; evidence: string };

export type ViewSession = { token: string; csrf: string };

export type TrustProxyParseResult =
  | { ok: true; value: readonly TrustedProxy[] }
  | { ok: false; message: string; recovery: string };

type HostCheck = { host: string; port: number; trustedProxies?: readonly TrustedProxy[] };

export type SandboxCapability = {
  capability: string;
  root: ViewRoot;
  packetRelPath: string;
  prototypeDir: string;
};

type SandboxRoute = { roots: SecurityRoots; capabilities: readonly SandboxCapability[] };

type SandboxResolution =
  | { ok: true; root: ViewRoot; relPath: string; absolutePath: string }
  | { ok: false; refusal: ViewRefusal };

const ROOT_NAMES: readonly ViewRoot[] = ["notes", "iterations", "evidence"];

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** Create one high-entropy session token and a separate CSRF token. */
export function createSession(): ViewSession {
  return { token: randomBytes(32).toString("base64url"), csrf: randomBytes(32).toString("base64url") };
}

/** Constant-time CSRF equality check. */
export function verifyCsrf(session: ViewSession, value: string | undefined): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length !== session.csrf.length) return false;
  try {
    return timingSafeEqual(Buffer.from(value, "utf8"), Buffer.from(session.csrf, "utf8"));
  } catch {
    return false;
  }
}

function ipv6Groups(literal: string): number[] | null {
  if (!literal.includes(":") || literal.includes(":::")) return null;
  const halves = literal.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string, allowIpv4: boolean): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const groups: number[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.includes(".")) {
        if (!allowIpv4 || index !== tokens.length - 1) return null;
        const parts = token.split(".");
        if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return null;
        const octets = parts.map((part) => Number(part));
        if (octets.some((part) => part > 255)) return null;
        groups.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
        continue;
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };
  if (halves.length === 1) {
    const groups = parseSide(halves[0]!, true);
    return groups && groups.length === 8 ? groups : null;
  }
  const head = parseSide(halves[0]!, false);
  const tail = parseSide(halves[1]!, true);
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function normalizeHostname(hostname: string): string {
  const lower = hostname.toLowerCase();
  if (!lower.includes(":")) return lower;
  const groups = ipv6Groups(lower);
  return groups ? groups.map((group) => group.toString(16)).join(":") : lower;
}

function parseHostHeader(header: string): { hostname: string; port: number | null } | null {
  if (header.length === 0 || /[\s/@\\]/.test(header)) return null;
  const bracketed = /^\[([0-9a-fA-F:.]+)\](?::(\d{1,5}))?$/.exec(header);
  if (bracketed) {
    const port = bracketed[2] !== undefined ? Number(bracketed[2]) : null;
    if (port !== null && (port < 0 || port > 65535)) return null;
    return { hostname: bracketed[1]!, port };
  }
  const plain = /^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(header);
  if (!plain) return null;
  const port = plain[2] !== undefined ? Number(plain[2]) : null;
  if (port !== null && (port < 0 || port > 65535)) return null;
  return { hostname: plain[1]!, port };
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === normalizeHostname("::1");
}

const PROXY_HOST_PATTERN =
  /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*))(?::(\d{1,5}))?$/;
const TRUST_PROXY_RECOVERY =
  "Run mstar view serve --trust-proxy <host-or-origin[,...]> with explicit hosts such as review.example.com or https://review.example.com (no wildcard, path, query, fragment, credentials, or non-http(s) scheme), then restart the listener.";

function formatHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

function defaultPortFor(scheme: "http" | "https"): number {
  return scheme === "https" ? 443 : 80;
}

function trustProxyEntryKey(entry: TrustedProxy): string {
  const host = formatHost(entry.host);
  if (entry.scheme !== null) return `${entry.scheme}://${host}:${entry.port}`;
  return entry.port === null ? host : `${host}:${entry.port}`;
}

function compareTrustedProxies(a: TrustedProxy, b: TrustedProxy): number {
  const aScheme = a.scheme !== null ? 0 : 1;
  const bScheme = b.scheme !== null ? 0 : 1;
  if (aScheme !== bScheme) return aScheme - bScheme;
  const aKey = trustProxyEntryKey(a);
  const bKey = trustProxyEntryKey(b);
  return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
}

function parseTrustProxyEntry(raw: string): { ok: true; entry: TrustedProxy } | { ok: false; reason: string } {
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw);
  let scheme: "http" | "https" | null = null;
  let authority = raw;
  if (schemeMatch !== null) {
    const candidate = schemeMatch[1]!.toLowerCase();
    if (candidate !== "http" && candidate !== "https") {
      return { ok: false, reason: "non-http(s) scheme is not allowed" };
    }
    scheme = candidate;
    authority = raw.slice(schemeMatch[0].length);
  }
  if (raw.includes("*")) return { ok: false, reason: "wildcard '*' is not allowed" };
  if (authority.length === 0) return { ok: false, reason: "host is missing" };
  if (/[?#]/.test(authority)) return { ok: false, reason: "path, query, fragment, and credentials are not allowed" };
  if (authority.includes("@")) return { ok: false, reason: "userinfo credentials are not allowed" };
  if (authority.includes("/")) return { ok: false, reason: "path is not allowed" };
  const match = PROXY_HOST_PATTERN.exec(authority);
  if (match === null) {
    return { ok: false, reason: "entry must be host[:port] or http(s)://host[:port] with a valid port" };
  }
  const bracketed = match[1];
  const plain = match[2];
  const rawPort = match[3];
  if (bracketed !== undefined && ipv6Groups(bracketed) === null) {
    return { ok: false, reason: "IPv6 literal is malformed" };
  }
  const host = normalizeHostname(bracketed ?? plain!);
  const explicitPort = rawPort !== undefined ? Number(rawPort) : null;
  if (explicitPort !== null && (explicitPort < 1 || explicitPort > 65535)) {
    return { ok: false, reason: "port must be between 1 and 65535" };
  }
  if (scheme !== null) {
    return { ok: true, entry: { host, port: explicitPort ?? defaultPortFor(scheme), scheme } };
  }
  return { ok: true, entry: { host, port: explicitPort, scheme } };
}

/** Parse a comma-separated startup trust-proxy allowlist; an empty value disables proxy trust. */
export function parseTrustProxy(raw: string): TrustProxyParseResult {
  if (raw.trim().length === 0) return { ok: true, value: [] };
  const entries: TrustedProxy[] = [];
  const seen = new Set<string>();
  const failures: string[] = [];
  for (const part of raw.split(",")) {
    const token = part.trim();
    if (token.length === 0) {
      failures.push("empty entry is not allowed");
      continue;
    }
    const parsed = parseTrustProxyEntry(token);
    if (!parsed.ok) {
      failures.push(`${JSON.stringify(token)}: ${parsed.reason}`);
      continue;
    }
    const key = trustProxyEntryKey(parsed.entry);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(parsed.entry);
  }
  if (failures.length > 0) {
    return {
      ok: false,
      message: `invalid --trust-proxy allowlist: ${failures.join("; ")}`,
      recovery: TRUST_PROXY_RECOVERY,
    };
  }
  return { ok: true, value: entries.sort(compareTrustedProxies) };
}

/** Canonical, order-insensitive listener configuration key for the startup trust-proxy allowlist. */
export function trustProxyKey(entries: readonly TrustedProxy[] | undefined): readonly string[] {
  return [...new Set((entries ?? []).map(trustProxyEntryKey))].sort();
}

/** Match a Host-style header against startup-configured trusted proxy entries in canonical order; never derives entries from request headers. */
export function matchTrustedProxy(
  entries: readonly TrustedProxy[],
  hostHeader: string | undefined,
  forwardedProto?: "http" | "https",
): { entry: TrustedProxy; port: number | null } | null {
  if (typeof hostHeader !== "string") return null;
  const parsed = parseHostHeader(hostHeader);
  if (!parsed) return null;
  if (parsed.port === 0) return null;
  const hostname = normalizeHostname(parsed.hostname);
  const matches: { entry: TrustedProxy; port: number | null }[] = [];
  for (const entry of entries) {
    if (entry.host !== hostname) continue;
    if (entry.port === null) matches.push({ entry, port: parsed.port });
    else if (parsed.port === entry.port) matches.push({ entry, port: parsed.port });
    else if (parsed.port === null && entry.scheme !== null && entry.port === defaultPortFor(entry.scheme)) {
      matches.push({ entry, port: null });
    }
  }
  if (matches.length === 0) return null;
  const schemeMatches = forwardedProto === undefined ? [] : matches.filter((match) => match.entry.scheme === forwardedProto);
  const pool = schemeMatches.length > 0 ? schemeMatches : matches;
  pool.sort((a, b) => compareTrustedProxies(a.entry, b.entry));
  return pool[0]!;
}

/** Same-site origins implied by startup-configured trusted proxies for frame-ancestors validation. */
export function trustedProxyOrigins(entries: readonly TrustedProxy[]): readonly string[] {
  const origins: string[] = [];
  for (const entry of entries) {
    const host = formatHost(entry.host);
    const schemes: readonly ("http" | "https")[] = entry.scheme !== null ? [entry.scheme] : ["http", "https"];
    for (const scheme of schemes) {
      const port = entry.port ?? defaultPortFor(scheme);
      try {
        origins.push(new URL(`${scheme}://${host}:${port}`).origin);
      } catch {
      }
    }
  }
  return origins;
}

/** Strict Host allowlist: the bound host:port, loopback aliases on a loopback bind, plus startup-configured trusted proxy hosts. */
export function isAllowedHost(allowed: HostCheck, hostHeader: string | undefined): boolean {
  if (typeof hostHeader !== "string") return false;
  const parsed = parseHostHeader(hostHeader);
  if (!parsed) return false;
  const hostname = normalizeHostname(parsed.hostname);
  if (hostname === normalizeHostname(allowed.host)) {
    return parsed.port === allowed.port;
  }
  if (isLoopbackHostname(hostname) && isLoopbackHostname(allowed.host)) {
    return parsed.port === allowed.port;
  }
  if (allowed.trustedProxies !== undefined && allowed.trustedProxies.length > 0) {
    return matchTrustedProxy(allowed.trustedProxies, hostHeader) !== null;
  }
  return false;
}

/** Exact same-origin check; missing, empty, or opaque `null` origins are refused. */
export function isAllowedOrigin(origin: string, originHeader: string | undefined): boolean {
  if (typeof originHeader !== "string") return false;
  if (originHeader === "" || originHeader === "null") return false;
  return originHeader === origin;
}

function outOfRoot(path: string, reason: string): { ok: false; refusal: ViewRefusal } {
  return {
    ok: false,
    refusal: {
      status: 403,
      code: "view.out-of-root",
      path,
      reason,
      recovery: "request a path inside notes, iterations, or evidence",
    },
  };
}

function sensitiveRefusal(path: string): { ok: false; refusal: ViewRefusal } {
  return {
    ok: false,
    refusal: {
      status: 403,
      code: "view.sensitive-path",
      path,
      reason: "sensitive file or directory is not viewable",
      recovery: "choose a non-sensitive document under the packet index",
    },
  };
}

function notFoundRefusal(path: string): { ok: false; refusal: ViewRefusal } {
  return {
    ok: false,
    refusal: {
      status: 403,
      code: "view.not-found",
      path,
      reason: "resource does not exist",
      recovery: "check the path against the packet index",
    },
  };
}

function hasNestedMstarSegment(relPath: string): boolean {
  return relPath.replace(/\\/g, "/").split("/").some((segment) => segment.toLowerCase() === ".mstar");
}

function nestedMstarRefusal(path: string): { ok: false; refusal: ViewRefusal } {
  return {
    ok: false,
    refusal: {
      status: 403,
      code: "view.sensitive-path",
      path,
      reason: "nested .mstar paths are excluded from the packet index and not viewable",
      recovery: "choose a non-sensitive document indexed in the packet catalog",
    },
  };
}

/** Resolve an `/api/document` request through the canonical three-root jail. */
export function resolveViewDocumentRequest(
  roots: SecurityRoots,
  request: ViewResourceRequest,
): ViewResourceResult {
  if (!ROOT_NAMES.includes(request.root)) {
    return outOfRoot(String(request.root), "unknown view root");
  }
  if (typeof request.relPath !== "string") {
    return outOfRoot(`${request.root}/`, "resource path must be a relative string");
  }
  const normalizedInput = request.relPath.replace(/\\/g, "/");
  const resolved = resolveViewResource(roots, { root: request.root, relPath: request.relPath });
  if (
    !resolved.ok &&
    resolved.refusal.code === "view.sensitive-path" &&
    (hasNestedMstarSegment(normalizedInput) || hasNestedMstarSegment(resolved.refusal.path))
  ) {
    return nestedMstarRefusal(
      hasNestedMstarSegment(resolved.refusal.path) ? resolved.refusal.path : normalizedInput,
    );
  }
  return resolved;
}

function refusalForCapability(path: string, reason: string): SandboxResolution {
  return {
    ok: false,
    refusal: {
      status: 403,
      code: "view.out-of-root",
      path,
      reason,
      recovery: "reload the packet view and open the prototype from its sandbox capability",
    },
  };
}

function decodeSandboxRel(rel: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (decoded.length === 0 || decoded.includes("\0") || decoded.includes("\\")) return null;
  if (isAbsolute(decoded) || decoded.startsWith("/")) return null;
  const segments = decoded.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return null;
  }
  return segments.join("/");
}

/** Resolve a capability-scoped sandbox request inside one prototype directory. */
export function resolveSandboxPath(
  sandbox: SandboxRoute,
  capability: string,
  rel: string,
  targetScope?: { root: ViewRoot; relPath: string; standalone?: boolean },
): SandboxResolution {
  const cap = sandbox.capabilities.find((entry) => entry.capability === capability);
  if (!cap) return refusalForCapability(`/sandbox/${capability}/`, "unknown sandbox capability");
  if (targetScope && (cap.root !== targetScope.root || cap.packetRelPath !== targetScope.relPath)) {
    return {
      ok: false,
      refusal: makeRefusal(
        403,
        "view.target-out-of-scope",
        `/sandbox/${capability}/`,
        "sandbox capability belongs to a bundle outside the active --target selection",
        "restart mstar view serve with --target for that bundle, or omit --target to browse all packets",
      ),
    };
  }
  const shown = `${cap.root}/${cap.packetRelPath}/${cap.prototypeDir}/${rel}`;
  const decoded = decodeSandboxRel(rel);
  if (!decoded) return refusalForCapability(shown, "sandbox path escapes the prototype directory");
  const rootDir = canonical(sandbox.roots[cap.root]);
  const base = canonical(join(rootDir, cap.packetRelPath, cap.prototypeDir));
  const prototypePrefix = cap.prototypeDir === "." || cap.prototypeDir === "" ? "" : `${cap.prototypeDir}/`;
  const scoped = prototypePrefix !== "" && decoded.startsWith(prototypePrefix) ? decoded.slice(prototypePrefix.length) : decoded;
  if (scoped === "") return refusalForCapability(shown, "sandbox path escapes the prototype directory");
  if (!isContainedPath(rootDir, base)) {
    return refusalForCapability(shown, "prototype directory escapes the view root");
  }
  const candidate = canonical(join(base, scoped));
  if (!isContainedPath(base, candidate)) {
    return refusalForCapability(shown, "sandbox path escapes the prototype directory");
  }
  const rootRel = relative(rootDir, candidate).split(sep).join("/");
  if (isSensitivePath(rootRel)) return refusalForCapability(shown, "sensitive file is not served from the sandbox");
  if (/\.(?:md|markdown)$/i.test(rootRel)) {
    return refusalForCapability(shown, "Markdown documents are not served from the sandbox");
  }
  if (rootRel.toLowerCase().endsWith(".json")) {
    return {
      ok: false,
      refusal: {
        status: 403,
        code: "view.raw-json",
        path: `${cap.root}/${rootRel}`,
        reason: "raw JSON files are not served",
        recovery: "open the packet view instead",
      },
    };
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    const missing = notFoundRefusal(`${cap.root}/${rootRel}`);
    return { ok: false, refusal: missing.refusal };
  }
  return { ok: true, root: cap.root, relPath: rootRel, absolutePath: candidate };
}

/** Refusal object helper shared by the HTTP handlers. */
export function makeRefusal(
  status: number,
  code: string,
  path: string,
  reason: string,
  recovery: string,
): ViewRefusal {
  return { status, code: code as ViewRefusal["code"], path, reason, recovery };
}

export { sensitiveRefusal, notFoundRefusal };

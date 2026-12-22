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

export type SecurityRoots = { notes: string; iterations: string; evidence: string };

export type ViewSession = { token: string; csrf: string };

export type HostCheck = { host: string; port: number; trustProxy?: boolean; proxyHost?: string };

export type SandboxCapability = {
  capability: string;
  root: ViewRoot;
  packetRelPath: string;
  prototypeDir: string;
};

export type SandboxRoute = { roots: SecurityRoots; capabilities: readonly SandboxCapability[] };

export type SandboxResolution =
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

/** Strict Host allowlist: the configured host:port, plus an explicit proxy host when trustProxy is on. */
export function isAllowedHost(allowed: HostCheck, hostHeader: string | undefined): boolean {
  if (typeof hostHeader !== "string") return false;
  const parsed = parseHostHeader(hostHeader);
  if (!parsed) return false;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === allowed.host.toLowerCase()) {
    return parsed.port === allowed.port;
  }
  if (allowed.trustProxy === true && allowed.proxyHost) {
    const proxy = allowed.proxyHost.toLowerCase();
    if (hostname === proxy) return parsed.port === null || parsed.port > 0;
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
  return resolveViewResource(roots, { root: request.root, relPath: request.relPath });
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
): SandboxResolution {
  const cap = sandbox.capabilities.find((entry) => entry.capability === capability);
  if (!cap) return refusalForCapability(`/sandbox/${capability}/`, "unknown sandbox capability");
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

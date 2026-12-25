import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveIterationDir, resolveNotesDir } from "../../kernel/path.js";
import type { ViewRefusal, ViewResourceRequest, ViewResourceResult, ViewRoot, ViewRoots } from "./types.js";

const SENSITIVE_NAME =
  /^(?:\.env(?:\..*)?|\.git|\.mstar|\.ssh|\.aws|\.netrc|\.npmrc|\.git-credentials|\.kube|\.docker|\.gnupg|.*\.db(?:-.*)?|.*\.sqlite\d?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx)$/i;

function canonical(path: string): string {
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

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Whether a path's canonical location stays within a root. */
export function isContainedPath(root: string, path: string): boolean {
  return inside(canonical(root), canonical(path));
}

function refusal(code: ViewRefusal["code"], path: string, reason: string, recovery: string): ViewResourceResult {
  return { ok: false, refusal: { status: 403, code, path, reason, recovery } };
}

/** Resolve the three view roots from the harness without touching the store. */
export function resolveViewRoots(harnessDir: string): ViewRoots {
  return {
    notes: canonical(resolveNotesDir(harnessDir, { harnessDir })),
    iterations: canonical(resolveIterationDir(harnessDir)),
    evidence: canonical(join(harnessDir, "evidence")),
  };
}

export function isSensitivePath(relPath: string): boolean {
  return relPath.split(/[\\/]/).some((part) => SENSITIVE_NAME.test(part));
}

/** Resolve one resource request within a view root, refusing escapes and sensitive paths. */
export function resolveViewResource(roots: ViewRoots, request: ViewResourceRequest): ViewResourceResult {
  const root = roots[request.root];
  const relPath = request.relPath.replace(/\\/g, "/");
  const shown = `${request.root}/${relPath}`;
  if (relPath === "" || isAbsolute(relPath) || relPath.startsWith("/")) {
    return refusal("view.out-of-root", shown, "resource path must be relative to the view root", "request a path inside the view root");
  }
  const candidate = canonical(join(root, relPath));
  if (!inside(root, candidate)) {
    return refusal("view.out-of-root", shown, "resource escapes its view root", "request a path inside the view root");
  }
  const normalized = relative(root, candidate).replace(/\\/g, "/");
  if (isSensitivePath(relPath) || isSensitivePath(normalized)) {
    const sensitivePath = isSensitivePath(normalized) ? normalized : relPath;
    return refusal("view.sensitive-path", sensitivePath, "sensitive file or directory is not viewable", "choose a non-sensitive document");
  }
  if (normalized.toLowerCase().endsWith(".json")) {
    return refusal("view.raw-json", normalized, "raw JSON documents are not served directly", "open the packet view instead");
  }
  if (!existsSync(candidate) || !inside(root, canonical(candidate))) {
    return refusal("view.not-found", shown, "resource does not exist", "check the path against the packet index");
  }
  return { ok: true, root: request.root as ViewRoot, relPath: normalized, absolutePath: candidate };
}

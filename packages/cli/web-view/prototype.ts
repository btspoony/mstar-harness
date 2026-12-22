const CAPABILITY_RE = /^(?!\.{1,2}$)[A-Za-z0-9._~%-]+$/;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function sortPrototypeRevisions(revisions: readonly string[]): string[] {
  return [...revisions].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export function buildSandboxUrl(capability: string, relPath: string): string | null {
  if (typeof capability !== "string" || !CAPABILITY_RE.test(capability) || capability.includes("..")) {
    return null;
  }
  if (typeof relPath !== "string" || relPath === "" || relPath.startsWith("/") || relPath.includes("\\")) {
    return null;
  }
  if (relPath.includes("?") || relPath.includes("#") || SCHEME_RE.test(relPath) || /[\x00-\x1f]/.test(relPath)) {
    return null;
  }
  const segments = relPath.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return null;
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
      return null;
    }
  }
  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join("/");
  return `/sandbox/${capability}/${encodedPath}`;
}

export function clampCurtainPosition(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(100, Math.max(0, value));
}

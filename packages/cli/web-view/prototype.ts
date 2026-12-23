const CAPABILITY_RE = /^(?!\.{1,2}$)[A-Za-z0-9._~%-]+$/;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function sortPrototypeRevisions(revisions: readonly string[]): string[] {
  return [...revisions].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export function buildSandboxUrl(capability: string | undefined, relPath: string): string | null {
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

export type ParsedViewLink = {
  root: string;
  relPath: string;
  fragment: string | null;
};

export function parseViewLinkHref(href: string, origin: string): ParsedViewLink | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (!url.pathname.startsWith("/view/")) return null;
  const segments = url.pathname.split("/");
  let relPath: string;
  try {
    relPath = segments.slice(3).map((part) => decodeURIComponent(part)).join("/");
  } catch {
    return null;
  }
  let fragment: string | null = null;
  if (url.hash.length > 1) {
    const raw = url.hash.slice(1);
    try {
      fragment = decodeURIComponent(raw);
    } catch {
      fragment = raw;
    }
  }
  return { root: segments[2] ?? "", relPath, fragment };
}

export function pinTargetBelongsToFile(target: string | null | undefined, fileRelPath: string | null | undefined): boolean {
  if (!target || !fileRelPath) return false;
  return target === fileRelPath || target.startsWith(`${fileRelPath}#`);
}

export function applyDecisionRefresh<TDecision, TRecord>(
  current: { decisions: TDecision[]; records: TRecord[] },
  incoming: { all: readonly TDecision[]; records?: readonly TRecord[] },
): { decisions: TDecision[]; records: TRecord[] } {
  return {
    decisions: [...incoming.all],
    records: incoming.records !== undefined ? [...incoming.records] : current.records,
  };
}

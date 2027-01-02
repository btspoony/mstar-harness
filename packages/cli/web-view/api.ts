import type { ArtifactManifest } from "../../engine/src/domains/artifact/types";
import type {
  OwnerDecisionRecord,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import { decisionListsFromResponse } from "./decisions";
import { bootFailureRefusal, parsePacketsResponse, type BootPacketsOutcome } from "./state";
import type {
  CollabIssue,
  CollabIssueDetail,
  CollabMilestone,
  CollabMilestoneIssue,
  DecisionItem,
  ProviderOnlyIssue,
} from "./types";

export type IssuesQueryParams = {
  disposition?: string;
  kind?: string;
  severity?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export type LoadIssuesOutcome =
  | {
      ok: true;
      available: true;
      items: CollabIssue[];
      total: number;
      storeRevision?: number;
      providerIssues: ProviderOnlyIssue[];
    }
  | { ok: true; available: false; items: []; total: 0 }
  | { ok: false; status: number; error?: string };

export type LoadIssueDetailOutcome =
  | { ok: true; available: true; issue: CollabIssueDetail }
  | { ok: true; available: false }
  | { ok: false; status: number; error?: string };

export type LoadMilestonesOutcome =
  | {
      ok: true;
      available: true;
      milestones: CollabMilestone[];
      issues: CollabMilestoneIssue[];
      unassignedIssues: number;
    }
  | { ok: true; available: false; milestones: []; issues: []; unassignedIssues: 0 }
  | { ok: false; status: number; error?: string };

export function buildIssuesPath(params: IssuesQueryParams = {}): string {
  const query = new URLSearchParams();
  for (const key of ["disposition", "kind", "severity", "q"] as const) {
    const value = params[key]?.trim();
    if (value && !(key !== "q" && value === "all")) query.set(key, value);
  }
  for (const key of ["limit", "offset"] as const) {
    const value = params[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && (key === "offset" || value >= 1)) {
      query.set(key, String(value));
    }
  }
  const search = query.toString();
  return search ? `/api/issues?${search}` : "/api/issues";
}

export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

function isScopeLockedRequest(): boolean {
  if (typeof window !== "undefined" && window.location) {
    if (window.location.pathname.startsWith("/p/")) return true;
    if (new URLSearchParams(window.location.search).get("scope") === "locked") return true;
  }
  return (
    typeof document !== "undefined" &&
    document.documentElement?.dataset.msLocked === "1"
  );
}

function withScopeLockParam(path: string): string {
  if (!isScopeLockedRequest()) return path;
  return `${path}${path.includes("?") ? "&" : "?"}scope=locked`;
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  return (
    document.documentElement.dataset.csrf ??
    document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") ??
    ""
  );
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const external = init?.signal ?? undefined;
  const signal = external ? AbortSignal.any([controller.signal, external]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal, credentials: "same-origin" });
  } finally {
    clearTimeout(timer);
  }
}

export async function bootPackets(options: { refresh?: boolean } = {}): Promise<BootPacketsOutcome> {
  try {
    const basePath = withScopeLockParam("/api/packets");
    const path = options.refresh ? `${basePath}${basePath.includes("?") ? "&" : "?"}refresh=1` : basePath;
    const res = await fetchWithTimeout(path);
    const body = await res.json().catch(() => null);
    return parsePacketsResponse(res.status, res.ok, body);
  } catch (error) {
    return { kind: "error", refusal: bootFailureRefusal(error) };
  }
}

type LoadDecisionsOutcome =
  | {
      ok: true;
      pending: DecisionItem[];
      all: DecisionItem[];
      records?: OwnerDecisionRecord[];
      readOnly?: boolean;
    }
  | { ok: false; status: number; error?: string };

export async function loadDecisions(options: { refresh?: boolean } = {}): Promise<LoadDecisionsOutcome> {
  try {
    const basePath = withScopeLockParam("/api/decisions");
    const path = options.refresh ? `${basePath}${basePath.includes("?") ? "&" : "?"}refresh=1` : basePath;
    const res = await fetchWithTimeout(path);
    if (!res.ok) return { ok: false, status: res.status };
    const body = await res.json();
    const lists = decisionListsFromResponse<DecisionItem>(body);
    const hasEnvelope = body !== null && typeof body === "object" && !Array.isArray(body);
    const records = hasEnvelope && Array.isArray((body as Record<string, unknown>).records)
      ? ((body as Record<string, unknown>).records as OwnerDecisionRecord[])
      : undefined;
    const readOnly = hasEnvelope && typeof (body as Record<string, unknown>).readOnly === "boolean"
      ? ((body as Record<string, unknown>).readOnly as boolean)
      : undefined;
    return {
      ok: true,
      pending: lists.pending,
      all: lists.all,
      ...(records !== undefined ? { records } : {}),
      ...(readOnly !== undefined ? { readOnly } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

type PostDecisionPayload = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note: string;
  supersedesDecisionId?: string;
};

type PostDecisionOutcome =
  | { ok: true; receipt: OwnerDecisionRecord; records?: OwnerDecisionRecord[] }
  | { ok: false; status: number; refusal?: ViewRefusal; error?: string };

export async function postDecision(payload: PostDecisionPayload): Promise<PostDecisionOutcome> {
  try {
    const res = await fetchWithTimeout("/api/decisions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mstar-View-Token": csrfToken(),
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok === false) {
      return {
        ok: false,
        status: res.status,
        refusal: body?.refusal as ViewRefusal | undefined,
      };
    }
    const receipt = body?.receipt;
    if (!receipt || typeof receipt !== "object" || typeof receipt.decisionId !== "string") {
      return { ok: false, status: res.status, error: "invalid receipt response" };
    }
    const records = Array.isArray(body?.records) ? (body.records as OwnerDecisionRecord[]) : undefined;
    return {
      ok: true,
      receipt: receipt as OwnerDecisionRecord,
      ...(records !== undefined ? { records } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

type LoadDocumentOutcome =
  | { ok: true; document: ViewRenderedDocument }
  | { ok: false; status: number; refusal?: ViewRefusal; error?: string };

const inFlightDocuments = new Map<string, Promise<LoadDocumentOutcome>>();

/** Drop all tracked in-flight document requests so post-refresh callers never join pre-refresh fetches. */
export function clearInFlightDocuments(): void {
  inFlightDocuments.clear();
}

export async function loadDocument(root: ViewRoot, relPath: string): Promise<LoadDocumentOutcome> {
  const key = `${root}:${relPath}`;
  const existing = inFlightDocuments.get(key);
  if (existing) return existing;

  const pending = (async (): Promise<LoadDocumentOutcome> => {
    try {
      const res = await fetchWithTimeout(
        `/api/document?root=${encodeURIComponent(root)}&relPath=${encodeURIComponent(relPath)}`,
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.ok === false) {
        return {
          ok: false,
          status: res.status,
          refusal: (body?.refusal ?? (body && typeof body.code === "string" ? body : undefined)) as ViewRefusal | undefined,
        };
      }
      return { ok: true, document: (body?.document ?? body) as ViewRenderedDocument };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  })();

  inFlightDocuments.set(key, pending);
  try {
    return await pending;
  } finally {
    if (inFlightDocuments.get(key) === pending) {
      inFlightDocuments.delete(key);
    }
  }
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function loadIssues(params: IssuesQueryParams = {}, signal?: AbortSignal): Promise<LoadIssuesOutcome> {
  try {
    const res = await fetchWithTimeout(withScopeLockParam(buildIssuesPath(params)), signal ? { signal } : undefined);
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status };
    if (!body || body.available !== true || !Array.isArray(body.items)) {
      return { ok: true, available: false, items: [], total: 0 };
    }
    return {
      ok: true,
      available: true,
      items: body.items as CollabIssue[],
      total: typeof body.total === "number" ? body.total : body.items.length,
      ...(typeof body.storeRevision === "number" ? { storeRevision: body.storeRevision } : {}),
      providerIssues: Array.isArray(body.providerIssues)
        ? (body.providerIssues as ProviderOnlyIssue[])
        : [],
    };
  } catch (error) {
    return { ok: false, status: 0, error: errorMessageOf(error) };
  }
}

export async function loadIssueDetail(id: string): Promise<LoadIssueDetailOutcome> {
  if (!id || id === "." || id === ".." || /[/\\\u0000]/.test(id)) {
    return { ok: false, status: 400, error: "invalid issue id" };
  }
  try {
    const res = await fetchWithTimeout(withScopeLockParam(`/api/issues/${encodeURIComponent(id)}`));
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status };
    if (!body || body.available !== true || !body.issue || typeof body.issue !== "object") {
      return { ok: true, available: false };
    }
    return { ok: true, available: true, issue: body.issue as CollabIssueDetail };
  } catch (error) {
    return { ok: false, status: 0, error: errorMessageOf(error) };
  }
}

export type LoadBundleManifestOutcome =
  | { ok: true; manifest: ArtifactManifest }
  | { ok: false; status: number; error?: string };

export async function loadBundleManifest(): Promise<LoadBundleManifestOutcome> {
  try {
    const res = await fetchWithTimeout(withScopeLockParam("/api/bundle"));
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const refusalCode =
        body?.refusal && typeof body.refusal.code === "string" ? body.refusal.code : undefined;
      const message = typeof body?.error === "string" ? body.error : refusalCode;
      return { ok: false, status: res.status, ...(message ? { error: message } : {}) };
    }
    if (
      !body ||
      typeof body !== "object" ||
      typeof body.bundleId !== "string" ||
      (body.role !== "owner-full" && body.role !== "blind-verifier") ||
      !body.sections ||
      typeof body.sections !== "object" ||
      !Array.isArray(body.entries) ||
      !Array.isArray(body.strippedEntries)
    ) {
      return { ok: false, status: res.status, error: "invalid bundle manifest" };
    }
    return { ok: true, manifest: body as ArtifactManifest };
  } catch (error) {
    return { ok: false, status: 0, error: errorMessageOf(error) };
  }
}

export async function loadMilestones(): Promise<LoadMilestonesOutcome> {
  try {
    const res = await fetchWithTimeout(withScopeLockParam("/api/milestones"));
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status };
    if (!body || body.available !== true || !Array.isArray(body.milestones)) {
      return { ok: true, available: false, milestones: [], issues: [], unassignedIssues: 0 };
    }
    return {
      ok: true,
      available: true,
      milestones: body.milestones as CollabMilestone[],
      issues: Array.isArray(body.issues) ? (body.issues as CollabMilestoneIssue[]) : [],
      unassignedIssues: typeof body.unassignedIssues === "number" ? body.unassignedIssues : 0,
    };
  } catch (error) {
    return { ok: false, status: 0, error: errorMessageOf(error) };
  }
}

type SseCallbacks = {
  onUpdate: () => void;
  onOwnerDecision: () => void;
  onOpen: () => void;
  onError: () => void;
};

export type SseController = {
  close(): void;
  reconnect(): void;
};

export function connectEvents(callbacks: SseCallbacks): SseController {
  let source: EventSource | null = null;

  const open = () => {
    if (source) {
      source.close();
      source = null;
    }
    if (typeof EventSource === "undefined" || typeof window === "undefined") return;
    if (window.location?.protocol === "file:") return;
    const es = new EventSource("/api/events");
    es.onopen = () => callbacks.onOpen();
    es.onerror = () => callbacks.onError();
    es.onmessage = () => callbacks.onUpdate();
    es.addEventListener("update", () => callbacks.onUpdate());
    es.addEventListener("owner-decision", () => callbacks.onOwnerDecision());
    source = es;
  };

  open();
  return {
    close() {
      if (source) {
        source.close();
        source = null;
      }
    },
    reconnect() {
      open();
    },
  };
}

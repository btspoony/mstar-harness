import type {
  OwnerDecisionRecord,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import { decisionListsFromResponse } from "./decisions";
import { bootFailureRefusal, parsePacketsResponse, type BootPacketsOutcome } from "./state";
import type { DecisionItem } from "./types";

export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

export function csrfToken(): string {
  if (typeof document === "undefined") return "";
  return (
    document.documentElement.dataset.csrf ??
    document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") ??
    ""
  );
}

export async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, credentials: "same-origin" });
  } finally {
    clearTimeout(timer);
  }
}

export async function bootPackets(): Promise<BootPacketsOutcome> {
  try {
    const res = await fetchWithTimeout("/api/packets");
    const body = await res.json().catch(() => null);
    return parsePacketsResponse(res.status, res.ok, body);
  } catch (error) {
    return { kind: "error", refusal: bootFailureRefusal(error) };
  }
}

export type LoadDecisionsOutcome =
  | {
      ok: true;
      pending: DecisionItem[];
      all: DecisionItem[];
      records?: OwnerDecisionRecord[];
      readOnly?: boolean;
    }
  | { ok: false; status: number; error?: string };

export async function loadDecisions(): Promise<LoadDecisionsOutcome> {
  try {
    const res = await fetchWithTimeout("/api/decisions");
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

export type PostDecisionPayload = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note: string;
  supersedesDecisionId?: string;
};

export type PostDecisionOutcome =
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

export type LoadDocumentOutcome =
  | { ok: true; document: ViewRenderedDocument }
  | { ok: false; status: number; refusal?: ViewRefusal; error?: string };

export async function loadDocument(root: ViewRoot, relPath: string): Promise<LoadDocumentOutcome> {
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
}

export type SseCallbacks = {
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

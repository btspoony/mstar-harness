import { existsSync, watch, type FSWatcher } from "node:fs";
import { dirname } from "node:path";
import type { ViewRoot, ViewRoots } from "@mstar-harness/engine/view";

const DEBOUNCE_MS = 40;
const HEARTBEAT_MS = 15_000;

type Subscriber = (payload: string) => void;
type ViewEventType = "update" | "owner-decision";
type RootWatch = { root: string; watcher: FSWatcher | undefined; watchedPath: string | undefined; failed: boolean };

const EVENT_PAYLOADS: Record<ViewEventType, string> = {
  update: 'event: update\ndata: {"type":"update"}\n\n',
  "owner-decision": 'event: owner-decision\ndata: {"type":"owner-decision"}\n\n',
};

function eventTypeForFilename(filename: string | null): ViewEventType {
  if (typeof filename !== "string" || filename.length === 0) return "update";
  const normalized = filename.replace(/\\/g, "/");
  return normalized === "owner-decisions.md" || normalized.endsWith("/owner-decisions.md")
    ? "owner-decision"
    : "update";
}

/** see docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md */
export type ViewEventHub = {
  subscribe(send: Subscriber): () => void;
  isHealthy(): boolean;
  close(): void;
};

export type ViewWatch = (
  path: string,
  options: { recursive: boolean; persistent: boolean },
  listener: (filename: string | null) => void,
) => FSWatcher;

type ViewEventScope = { root: ViewRoot; relPath: string };
type ViewEventHubOptions = { scope?: ViewEventScope; watchImpl?: ViewWatch };

const defaultWatch: ViewWatch = (path, options, listener) =>
  watch(path, options, (_eventType, filename) => listener(filename));

export function matchesScope(filename: string | null, scope: ViewEventScope | undefined): boolean {
  if (!scope) return true;
  if (typeof filename !== "string" || filename.length === 0) return false;
  const normalized = filename.replace(/\\/g, "/");
  return normalized === scope.relPath || normalized.startsWith(`${scope.relPath}/`);
}

/**
 * Watch the three open roots (or only the scoped target root and relPath) and
 * broadcast content-free `update` notices without file paths or contents.
 */
export function createViewEventHub(roots: ViewRoots, options?: ViewEventHubOptions): ViewEventHub {
  const scope = options?.scope;
  const watchImpl = options?.watchImpl ?? defaultWatch;
  const subscribers = new Set<Subscriber>();
  const debounces: Partial<Record<ViewEventType, ReturnType<typeof setTimeout>>> = {};
  let closed = false;

  const broadcast = (type: ViewEventType): void => {
    if (closed) return;
    const payload = EVENT_PAYLOADS[type];
    for (const send of subscribers) send(payload);
  };

  const schedule = (type: ViewEventType): void => {
    if (closed) return;
    clearTimeout(debounces[type]);
    const timer = setTimeout(() => {
      delete debounces[type];
      broadcast(type);
    }, DEBOUNCE_MS);
    timer.unref?.();
    debounces[type] = timer;
  };

  const watchedRoots = scope !== undefined ? [roots[scope.root]] : Object.values(roots);
  const activeFilter = scope;
  const rootWatches: RootWatch[] = watchedRoots.map((root) => ({
    root,
    watcher: undefined,
    watchedPath: undefined,
    failed: false,
  }));

  const closeWatcher = (entry: RootWatch): void => {
    if (!entry.watcher) return;
    try {
      entry.watcher.close();
    } catch {
    }
    entry.watcher = undefined;
    entry.watchedPath = undefined;
  };

  const nearestExisting = (path: string): string => {
    let cursor = path;
    while (!existsSync(cursor)) {
      const parent = dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
    return cursor;
  };

  const watchPath = (
    entry: RootWatch,
    path: string,
    recursive: boolean,
    onChange: (filename: string | null) => void,
  ): void => {
    if (closed) return;
    try {
      const watcher = watchImpl(path, { recursive, persistent: false }, onChange);
      watcher.on("error", () => {
        if (entry.watcher === watcher) entry.failed = true;
      });
      entry.watcher = watcher;
      entry.watchedPath = path;
      entry.failed = false;
    } catch {
      entry.watcher = undefined;
      entry.watchedPath = undefined;
      entry.failed = true;
    }
  };

  const attachRoot = (entry: RootWatch): void => {
    if (closed) return;
    if (existsSync(entry.root)) {
      if (entry.watchedPath === entry.root) return;
      closeWatcher(entry);
      watchPath(entry, entry.root, true, (filename) => {
        if (!matchesScope(filename, activeFilter)) return;
        schedule(eventTypeForFilename(filename));
      });
      return;
    }
    const ancestor = nearestExisting(entry.root);
    if (entry.watchedPath === ancestor) return;
    closeWatcher(entry);
    watchPath(entry, ancestor, false, () => {
      if (closed) return;
      if (existsSync(entry.root)) {
        closeWatcher(entry);
        watchPath(entry, entry.root, true, (filename) => {
          if (!matchesScope(filename, activeFilter)) return;
          schedule(eventTypeForFilename(filename));
        });
        schedule("update");
        return;
      }
      if (nearestExisting(entry.root) !== entry.watchedPath) attachRoot(entry);
    });
  };

  for (const entry of rootWatches) attachRoot(entry);

  const heartbeat = setInterval(() => {
    if (closed) return;
    for (const send of subscribers) send(": keepalive\n\n");
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  return {
    subscribe(send) {
      if (closed) return () => undefined;
      subscribers.add(send);
      return () => subscribers.delete(send);
    },
    isHealthy() {
      return rootWatches.every((entry) => !entry.failed);
    },
    close() {
      if (closed) return;
      closed = true;
      for (const type of Object.keys(debounces) as ViewEventType[]) {
        clearTimeout(debounces[type]);
        delete debounces[type];
      }
      clearInterval(heartbeat);
      for (const entry of rootWatches) closeWatcher(entry);
      subscribers.clear();
    },
  };
}

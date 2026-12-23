import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { dirname, join } from "node:path";
import type { ViewRoot, ViewRoots } from "@mstar-harness/engine/view";

const DEBOUNCE_MS = 40;
const HEARTBEAT_MS = 15_000;

type Subscriber = (payload: string) => void;
type ViewEventType = "update" | "owner-decision";
type RootWatch = { root: string; watcher: FSWatcher | undefined; watchedPath: string | undefined };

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
  close(): void;
};

export type ViewEventScope = { root: ViewRoot; relPath: string };
export type ViewEventHubOptions = { scope?: ViewEventScope };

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

  const scopedTarget = scope ? join(roots[scope.root], scope.relPath) : undefined;
  let scopedIsDir = false;
  if (scopedTarget !== undefined) {
    try {
      scopedIsDir = statSync(scopedTarget).isDirectory();
    } catch {
      scopedIsDir = false;
    }
  }
  const watchedRoots = scope !== undefined
    ? [scopedIsDir ? scopedTarget! : roots[scope.root]]
    : Object.values(roots);
  const activeFilter = scopedIsDir ? undefined : scope;
  const rootWatches: RootWatch[] = watchedRoots.map((root) => ({
    root,
    watcher: undefined,
    watchedPath: undefined,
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
      const watcher = watch(path, { recursive, persistent: false }, (_eventType, filename) => onChange(filename));
      watcher.on("error", () => undefined);
      entry.watcher = watcher;
      entry.watchedPath = path;
    } catch {
      entry.watcher = undefined;
      entry.watchedPath = undefined;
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

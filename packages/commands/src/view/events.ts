import { existsSync, watch, type FSWatcher } from "node:fs";
import { dirname } from "node:path";
import type { ViewRoots } from "@mstar-harness/engine/view";

const DEBOUNCE_MS = 40;
const HEARTBEAT_MS = 15_000;

type Subscriber = (payload: string) => void;
type RootWatch = { root: string; watcher: FSWatcher | undefined; watchedPath: string | undefined };

/** see docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md */
export type ViewEventHub = {
  subscribe(send: Subscriber): () => void;
  close(): void;
};

/**
 * Watch the three open roots and broadcast content-free `update` notices.
 * Only the fact that something changed is sent, never file paths or contents.
 */
export function createViewEventHub(roots: ViewRoots): ViewEventHub {
  const subscribers = new Set<Subscriber>();
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const broadcast = (): void => {
    if (closed) return;
    const payload = "event: update\ndata: {\"type\":\"update\"}\n\n";
    for (const send of subscribers) send(payload);
  };

  const schedule = (): void => {
    if (closed) return;
    if (debounce !== undefined) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      broadcast();
    }, DEBOUNCE_MS);
    debounce.unref?.();
  };

  const rootWatches: RootWatch[] = Object.values(roots).map((root) => ({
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

  const watchPath = (entry: RootWatch, path: string, recursive: boolean, onChange: () => void): void => {
    if (closed) return;
    try {
      const watcher = watch(path, { recursive, persistent: false }, () => onChange());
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
      watchPath(entry, entry.root, true, () => schedule());
      return;
    }
    const ancestor = nearestExisting(entry.root);
    if (entry.watchedPath === ancestor) return;
    closeWatcher(entry);
    watchPath(entry, ancestor, false, () => {
      if (closed) return;
      if (existsSync(entry.root)) {
        closeWatcher(entry);
        watchPath(entry, entry.root, true, () => schedule());
        schedule();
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
      if (debounce !== undefined) clearTimeout(debounce);
      debounce = undefined;
      clearInterval(heartbeat);
      for (const entry of rootWatches) closeWatcher(entry);
      subscribers.clear();
    },
  };
}

import { watch, type FSWatcher } from "node:fs";
import type { ViewRoots } from "@mstar-harness/engine/view";

const DEBOUNCE_MS = 40;
const HEARTBEAT_MS = 15_000;

type Subscriber = (payload: string) => void;

export type ViewEventHub = {
  /** Subscribe to update ticks; returns an unsubscribe function. */
  subscribe(send: Subscriber): () => void;
  /** Stop all watchers and timers; subscribers are not called again. */
  close(): void;
};

/**
 * Watch the three open roots and broadcast content-free `update` notices.
 * Only the fact that something changed is sent, never file paths or contents.
 */
export function createViewEventHub(roots: ViewRoots): ViewEventHub {
  const subscribers = new Set<Subscriber>();
  const watchers: FSWatcher[] = [];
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

  for (const root of Object.values(roots)) {
    try {
      const watcher = watch(root, { recursive: true, persistent: false }, () => schedule());
      watcher.on("error", () => undefined);
      watchers.push(watcher);
    } catch {
      // A missing root simply has no events; the other roots stay watched.
    }
  }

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
      for (const watcher of watchers.splice(0)) {
        try {
          watcher.close();
        } catch {
          /* already closed */
        }
      }
      subscribers.clear();
    },
  };
}

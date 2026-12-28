import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { createViewEventHub, matchesScope } from "../src/view/events";
import { startView, type RunningView } from "../src/view/server";
import { cookieFor, makeHarnessDir, openSse, request, sleep, writeFile } from "./view.test-support.js";

const cleanup: string[] = [];
const running: RunningView[] = [];

afterEach(async () => {
  for (const view of running.splice(0)) {
    try {
      await view.close();
    } catch {
    }
  }
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHarness(): string {
  const harnessDir = makeHarnessDir("mstar-view-events-", cleanup);
  writeFile(harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal Contract\n");
  return harnessDir;
}

describe("SSE updates", () => {
  test("emits an update event when an in-root file changes without mutating it or leaking contents", async () => {
    const harnessDir = makeHarness();
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    running.push(view);
    const parsed = new URL(view.url);
    const exchange = await request(view.port, {
      path: `${parsed.pathname}${parsed.search}`,
      headers: { host: `127.0.0.1:${view.port}` },
    });
    const cookie = cookieFor(exchange.headers["set-cookie"]);

    const sse = await openSse(view.port, cookie);
    try {
      expect(sse.status).toBe(200);
      expect(sse.headers["content-type"]).toContain("text/event-stream");

      await sleep(150);

      const marker = "SSE-SECRET-BODY-MARKER";
      const changedPath = join(harnessDir, "notes/2026-12-23/demo/new-revision.md");
      const written = `# New Revision\n\n${marker}\n`;
      writeFile(harnessDir, "notes/2026-12-23/demo/new-revision.md", written);

      const buffer = await sse.readUntil((text) => /event:\s*update/.test(text), 5_000);
      expect(buffer).toContain("event: update");
      expect(buffer).not.toContain(marker);
      expect(readFileSync(changedPath, "utf8")).toBe(written);
    } finally {
      sse.close();
    }
  });

  test("types owner-decisions.md as owner-decision and other Markdown as update with independent debounce", async () => {
    const harnessDir = makeHarness();
    const hub = createViewEventHub(resolveViewRoots(harnessDir));
    const seen: string[] = [];
    const done = Promise.withResolvers<void>();
    const unsubscribe = hub.subscribe((payload) => {
      seen.push(payload);
      const hasOwner = seen.some((entry) => /event:\s*owner-decision/.test(entry));
      const hasUpdate = seen.some((entry) => /event:\s*update/.test(entry));
      if (hasOwner && hasUpdate) done.resolve();
    });
    try {
      const ownerMarker = "OWNER-DECISION-SECRET-BODY";
      const otherMarker = "OTHER-MARKDOWN-SECRET-BODY";
      writeFile(harnessDir, "notes/2026-12-23/demo/owner-decisions.md", `# Owner Decisions\n\n${ownerMarker}\n`);
      // shortcut: real fs.watch may coalesce writes, so wait 10ms inside the 40ms debounce; upgrade: replace the timer with an injectable watch source when deterministic event tests are required.
      await sleep(10);
      writeFile(harnessDir, "notes/2026-12-23/demo/review-notes.md", `# Review Notes\n\n${otherMarker}\n`);
      await done.promise;
      const ownerEvent = seen.find((entry) => /event:\s*owner-decision/.test(entry));
      const updateEvent = seen.find((entry) => /event:\s*update/.test(entry));
      expect(ownerEvent).toContain('data: {"type":"owner-decision"}');
      expect(updateEvent).toContain('data: {"type":"update"}');
      const combined = seen.join("");
      expect(combined).not.toContain(ownerMarker);
      expect(combined).not.toContain(otherMarker);
      expect(combined).not.toContain("review-notes.md");
    } finally {
      unsubscribe();
      hub.close();
    }
  }, 30_000);

  test("requires session authentication for /api/events", async () => {
    const harnessDir = makeHarness();
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    running.push(view);

    const anonymous = await request(view.port, {
      path: "/api/events",
      headers: { host: `127.0.0.1:${view.port}`, accept: "text/event-stream" },
    });
    expect(anonymous.status).toBe(403);
  });

  test("refuses a concurrent SSE client over the cap with a structured JSON refusal and recovery", async () => {
    const harnessDir = makeHarness();
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en", maxSseClients: 1 });
    running.push(view);
    const parsed = new URL(view.url);
    const exchange = await request(view.port, {
      path: `${parsed.pathname}${parsed.search}`,
      headers: { host: `127.0.0.1:${view.port}` },
    });
    const cookie = cookieFor(exchange.headers["set-cookie"]);

    const first = await openSse(view.port, cookie);
    const second = await openSse(view.port, cookie);
    try {
      expect(first.status).toBe(200);
      expect(second.status).toBe(429);
      expect(second.headers["content-type"]).toContain("application/json");
      const body = await second.readUntil((text) => text.includes("view.sse-limit-reached"), 2_000);
      const refusal = JSON.parse(body).refusal;
      expect(refusal.code).toBe("view.sse-limit-reached");
      expect(typeof refusal.reason).toBe("string");
      expect(typeof refusal.recovery).toBe("string");
    } finally {
      first.close();
      second.close();
    }
  });

  test("keeps a healthy SSE connection delivering events under short explicit server timeouts", async () => {
    const harnessDir = makeHarness();
    const view = await startView({
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      serverTimeouts: { headersTimeout: 30, keepAliveTimeout: 20, requestTimeout: 30 },
    });
    running.push(view);
    const parsed = new URL(view.url);
    const exchange = await request(view.port, {
      path: `${parsed.pathname}${parsed.search}`,
      headers: { host: `127.0.0.1:${view.port}` },
    });
    const cookie = cookieFor(exchange.headers["set-cookie"]);

    const sse = await openSse(view.port, cookie);
    try {
      expect(sse.status).toBe(200);
      await sleep(80);
      writeFile(harnessDir, "notes/2026-12-23/demo/new-revision.md", "# New Revision\n");
      const buffer = await sse.readUntil((text) => /event:\s*update/.test(text), 5_000);
      expect(buffer).toContain("event: update");
    } finally {
      sse.close();
    }
  });
});

describe("scoped SSE updates", () => {
  test("ignores changes outside the target scope and emits updates for target changes without leaking paths", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/other/note.md", "# Other\n");
    writeFile(harnessDir, "evidence/ev-1/digest.md", "# Evidence\n");
    const hub = createViewEventHub(resolveViewRoots(harnessDir), {
      scope: { root: "notes", relPath: "2026-12-23/demo" },
    });
    const seen: string[] = [];
    const targetHit = Promise.withResolvers<string>();
    let armed = false;
    const unsubscribe = hub.subscribe((payload) => {
      seen.push(payload);
      if (armed && /event:\s*update/.test(payload)) targetHit.resolve(payload);
    });
    try {
      await sleep(150);
      const before = seen.length;
      writeFile(harnessDir, "notes/2026-12-23/other/changed.md", "# Unrelated\n");
      writeFile(harnessDir, "notes/2026-12-23/other/owner-decisions.md", "# Unrelated Decision\n");
      writeFile(harnessDir, "evidence/ev-1/changed.md", "# Unrelated Evidence\n");
      await sleep(180);
      expect(seen.slice(before)).toEqual([]);

      armed = true;
      const marker = "SCOPED-SECRET-BODY";
      writeFile(harnessDir, "notes/2026-12-23/demo/in-scope.md", `# In Scope\n${marker}\n`);
      const payload = await targetHit.promise;
      expect(payload).toContain('data: {"type":"update"}');
      expect(payload).not.toContain(marker);
      expect(payload).not.toContain("in-scope.md");
    } finally {
      unsubscribe();
      hub.close();
    }
  }, 30_000);

  test("fails closed for null or empty filenames when a file scope filter is active", () => {
    const scope = { root: "notes" as const, relPath: "2026-12-23/standalone-note.md" };
    expect(matchesScope(null, scope)).toBe(false);
    expect(matchesScope("", scope)).toBe(false);
    expect(matchesScope("2026-12-23/other.md", scope)).toBe(false);
    expect(matchesScope("2026-12-23/standalone-note.md", scope)).toBe(true);
    expect(matchesScope(null, undefined)).toBe(true);
  });

  test("continues emitting updates after a scoped directory is removed, recreated, and written", async () => {
    const harnessDir = makeHarness();
    const targetDir = join(harnessDir, "notes/2026-12-23/demo");
    const hub = createViewEventHub(resolveViewRoots(harnessDir), {
      scope: { root: "notes", relPath: "2026-12-23/demo" },
    });
    const seen: string[] = [];
    let targetHit = Promise.withResolvers<string>();
    let armed = false;
    const unsubscribe = hub.subscribe((payload) => {
      seen.push(payload);
      if (armed && /event:\s*update/.test(payload)) targetHit.resolve(payload);
    });
    try {
      await sleep(150);

      rmSync(targetDir, { recursive: true, force: true });
      await sleep(180);

      const beforeUnrelated = seen.length;
      writeFile(harnessDir, "notes/2026-12-23/other/changed.md", "# Unrelated\n");
      await sleep(180);
      expect(seen.slice(beforeUnrelated)).toEqual([]);

      armed = true;
      targetHit = Promise.withResolvers<string>();
      const marker = "RECREATED-SCOPED-SECRET";
      writeFile(harnessDir, "notes/2026-12-23/demo/recreated.md", `# Recreated\n${marker}\n`);
      const payload = await targetHit.promise;
      expect(payload).toContain('data: {"type":"update"}');
      expect(payload).not.toContain(marker);
      expect(payload).not.toContain("recreated.md");
    } finally {
      unsubscribe();
      hub.close();
    }
  }, 30_000);
});

describe("watcher health", () => {
  test("stays healthy when watchers attach and reports unhealthy when a mount fails", () => {
    const harnessDir = makeHarness();
    const healthy = createViewEventHub(resolveViewRoots(harnessDir));
    try {
      expect(healthy.isHealthy()).toBe(true);
    } finally {
      healthy.close();
    }

    const failedMount = createViewEventHub(resolveViewRoots(harnessDir), {
      watchImpl: () => {
        throw new Error("watch unavailable");
      },
    });
    try {
      expect(failedMount.isHealthy()).toBe(false);
    } finally {
      failedMount.close();
    }
  });

  test("marks the hub unhealthy when an attached watcher emits an error", () => {
    const harnessDir = makeHarness();
    const errorListeners: Array<(error: Error) => void> = [];
    const fakeWatcher = {
      on(event: string, listener: (error: Error) => void) {
        if (event === "error") errorListeners.push(listener);
        return fakeWatcher;
      },
      close() {},
    } as unknown as FSWatcher;
    const hub = createViewEventHub(resolveViewRoots(harnessDir), { watchImpl: () => fakeWatcher });
    try {
      expect(hub.isHealthy()).toBe(true);
      for (const listener of errorListeners) listener(new Error("watch failed"));
      expect(hub.isHealthy()).toBe(false);
    } finally {
      hub.close();
    }
  });
});

describe("missing roots", () => {
  test("emits an update after a root missing at startup is created and filled", async () => {
    const harnessDir = makeHarnessDir("mstar-view-events-missing-", cleanup, ["notes", "iterations"]);
    const roots = resolveViewRoots(harnessDir);
    const hub = createViewEventHub(roots);
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    const updates: string[] = [];
    const unsubscribe = hub.subscribe((payload) => {
      if (!/event:\s*update/.test(payload)) return;
      if (updates.length === 0) first.resolve(payload);
      if (updates.length === 1) second.resolve(payload);
      updates.push(payload);
    });
    try {
      mkdirSync(join(harnessDir, "evidence"), { recursive: true });
      const rootPayload = await first.promise;
      expect(rootPayload).toContain("event: update");
      writeFile(harnessDir, "evidence/20261222-first/digest.md", "# First\n");
      const filePayload = await second.promise;
      expect(filePayload).toContain("event: update");
      expect(filePayload).not.toContain("digest.md");
      expect(updates).toHaveLength(2);
    } finally {
      unsubscribe();
      hub.close();
    }
  }, 30_000);
});

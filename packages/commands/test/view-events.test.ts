import { afterEach, describe, expect, test } from "bun:test";
import http from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { createViewEventHub, matchesScope } from "../src/view/events";
import { startView, type RunningView } from "../src/view/server";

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

type RawResponse = { status: number; headers: http.IncomingHttpHeaders; body: string };
type SseConnection = {
  status: number;
  headers: http.IncomingHttpHeaders;
  readUntil(predicate: (buffer: string) => boolean, timeoutMs: number): Promise<string>;
  close(): void;
};

function request(
  port: number,
  options: { path: string; headers?: Record<string, string> },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method: "GET", path: options.path, headers: options.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function cookieFor(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!raw) throw new Error("missing set-cookie header");
  return raw.split(";")[0] ?? "";
}

function writeFile(harnessDir: string, relPath: string, content: string): string {
  const abs = join(harnessDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

function makeHarness(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-events-")));
  cleanup.push(base);
  const harnessDir = join(base, ".mstar");
  mkdirSync(join(harnessDir, "notes"), { recursive: true });
  mkdirSync(join(harnessDir, "iterations"), { recursive: true });
  mkdirSync(join(harnessDir, "evidence"), { recursive: true });
  writeFile(harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal Contract\n");
  return harnessDir;
}

function openSse(port: number, cookie: string): Promise<SseConnection> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "GET",
        path: "/api/events",
        headers: { host: `127.0.0.1:${port}`, cookie, accept: "text/event-stream" },
      },
      (res) => {
        let buffer = "";
        const waiters: Array<() => void> = [];
        res.on("data", (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          for (const wake of waiters.splice(0)) wake();
        });
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          async readUntil(predicate, timeoutMs) {
            const deadline = Date.now() + timeoutMs;
            while (!predicate(buffer)) {
              const remaining = deadline - Date.now();
              if (remaining <= 0) return buffer;
              await new Promise<void>((done) => {
                waiters.push(done);
                const timer = setTimeout(done, remaining);
                timer.unref?.();
              });
            }
            return buffer;
          },
          close() {
            req.destroy();
          },
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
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

      await new Promise((done) => setTimeout(done, 150));

      const marker = "SSE-SECRET-BODY-MARKER";
      const changedPath = join(harnessDir, "notes/2026-12-23/demo/new-revision.md");
      writeFile(harnessDir, "notes/2026-12-23/demo/new-revision.md", `# New Revision\n\n${marker}\n`);

      const buffer = await sse.readUntil((text) => /event:\s*update/.test(text), 5_000);
      expect(buffer).toContain("event: update");
      expect(buffer).not.toContain(marker);
      expect(readFileSync(changedPath, "utf8")).toBe(`# New Revision\n\n${marker}\n`);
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
      await new Promise((done) => setTimeout(done, 10));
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
  }, 5_000);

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
      await new Promise((done) => setTimeout(done, 150));
      const before = seen.length;
      writeFile(harnessDir, "notes/2026-12-23/other/changed.md", "# Unrelated\n");
      writeFile(harnessDir, "notes/2026-12-23/other/owner-decisions.md", "# Unrelated Decision\n");
      writeFile(harnessDir, "evidence/ev-1/changed.md", "# Unrelated Evidence\n");
      await new Promise((done) => setTimeout(done, 180));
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
  }, 5_000);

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
      await new Promise((done) => setTimeout(done, 150));

      rmSync(targetDir, { recursive: true, force: true });
      await new Promise((done) => setTimeout(done, 180));

      const beforeUnrelated = seen.length;
      writeFile(harnessDir, "notes/2026-12-23/other/changed.md", "# Unrelated\n");
      await new Promise((done) => setTimeout(done, 180));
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
  }, 5_000);
});

describe("missing roots", () => {
  test("emits an update after a root missing at startup is created and filled", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-events-missing-")));
    cleanup.push(base);
    const harnessDir = join(base, ".mstar");
    mkdirSync(join(harnessDir, "notes"), { recursive: true });
    mkdirSync(join(harnessDir, "iterations"), { recursive: true });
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
  }, 5_000);
});

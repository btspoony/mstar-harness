import { afterEach, describe, expect, test } from "bun:test";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appendOwnerDecision } from "@mstar-harness/engine/view";
import { startView, type RunningView } from "./server";

const cleanup: string[] = [];
const running: RunningView[] = [];

afterEach(async () => {
  for (const view of running.splice(0)) {
    try {
      await view.close();
    } catch {
      /* already closed */
    }
  }
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type RawResponse = { status: number; headers: http.IncomingHttpHeaders; body: string };

function request(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "GET",
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
}

function writeFile(harnessDir: string, relPath: string, content: string): string {
  const abs = join(harnessDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

function makeHarness(options: { prototypes?: boolean } = {}): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-regressions-")));
  cleanup.push(base);
  const harnessDir = join(base, ".mstar");
  for (const root of ["notes", "iterations", "evidence"]) mkdirSync(join(harnessDir, root), { recursive: true });
  writeFile(
    harnessDir,
    "notes/2026-12-23/demo/goal-contract.md",
    `---
revision: r2
prototype_revision: p2
decisions:
  - key: timeout-ux
    title: Timeout UX
    prompt: Choose timeout recovery UX.
    options:
      - id: A
        label: Inline retry banner
        recommended: true
      - id: B
        label: Modal dialog
        recommended: false
---
# Goal Contract
Body stays unchanged.
`,
  );
  if (options.prototypes !== false) {
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
  }
  return harnessDir;
}

type Session = { view: RunningView; port: number; cookie: string; csrf: string; html: string; harnessDir: string };

async function openSession(harnessDir: string, options: { lang?: "auto" | "zh" | "en" } = {}): Promise<Session> {
  const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: options.lang ?? "en" });
  running.push(view);
  const parsed = new URL(view.url);
  const exchange = await request(view.port, {
    path: `${parsed.pathname}${parsed.search}`,
    headers: { host: `127.0.0.1:${view.port}` },
  });
  const rawCookie = Array.isArray(exchange.headers["set-cookie"]) ? exchange.headers["set-cookie"][0] : exchange.headers["set-cookie"];
  const cookie = (rawCookie ?? "").split(";")[0] ?? "";
  const shell = await request(view.port, { path: "/", headers: { host: `127.0.0.1:${view.port}`, cookie } });
  const csrf = /data-csrf="([^"]+)"/.exec(shell.body)?.[1] ?? "";
  return { view, port: view.port, cookie, csrf, html: shell.body, harnessDir };
}

async function postDecision(
  session: Session,
  body: Record<string, unknown>,
): Promise<RawResponse> {
  const payload = JSON.stringify(body);
  return request(session.port, {
    method: "POST",
    path: "/api/decisions",
    headers: {
      host: `127.0.0.1:${session.port}`,
      cookie: session.cookie,
      "content-type": "application/json",
      "x-mstar-view-token": session.csrf,
      origin: `http://127.0.0.1:${session.port}`,
      "content-length": String(Buffer.byteLength(payload)),
    },
    body: payload,
  });
}

describe("R1: sandbox never serves raw JSON", () => {
  test("refuses lowercase and uppercase .json prototype siblings while serving the prototype", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/data.json", "{\"secret\":true}\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/UPPER.JSON", "{\"secret\":\"upper\"}\n");
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const packetsRes = await request(session.port, { path: "/api/packets", headers: { host, cookie: session.cookie } });
    const packets = field(JSON.parse(packetsRes.body), "packets");
    if (!Array.isArray(packets)) throw new Error("expected packets");
    const capability = field(packets[0], "sandboxCapability");
    if (typeof capability !== "string") throw new Error("expected sandboxCapability");

    const html = await request(session.port, { path: `/sandbox/${capability}/p2.html`, headers: { host } });
    expect(html.status).toBe(200);

    for (const rel of ["data.json", "UPPER.JSON"]) {
      const res = await request(session.port, { path: `/sandbox/${capability}/${rel}`, headers: { host } });
      expect(res.status).toBe(403);
      const payload = JSON.parse(res.body);
      expect(field(payload, "refusal")).toBeDefined();
      expect(JSON.stringify(payload)).not.toContain("secret");
    }
  });
});

describe("R2: supersedesDecisionId must target the active same-key receipt", () => {
  test("refuses superseding an unrelated active receipt without changing history", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);
    const approve = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
    });
    expect(approve.status).toBe(200);
    const approveReceipt = field(JSON.parse(approve.body), "receipt");
    const approveId = field(approveReceipt, "decisionId");
    if (typeof approveId !== "string") throw new Error("expected approve receipt id");
    const logPath = join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    const before = readFileSync(logPath, "utf8");

    const res = await postDecision(session, {
      bundleId: "notes/2026-12-23/demo",
      decisionKey: "timeout-ux",
      targetRevision: "r2+p2",
      action: "select",
      selectedOption: "A",
      supersedesDecisionId: approveId,
    });
    expect(res.status).toBe(403);
    expect(field(JSON.parse(res.body), "refusal")).toBeDefined();
    expect(readFileSync(logPath, "utf8")).toBe(before);
  });

  test("refuses superseding an inactive historical receipt without changing history", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, "notes/2026-12-23/demo");
    const first = appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
    });
    const second = appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
      supersedes: first.decisionId,
    });
    expect(existsSync(join(bundleDir, "owner-decisions.md"))).toBe(true);
    const session = await openSession(harnessDir);
    const before = readFileSync(join(bundleDir, "owner-decisions.md"), "utf8");

    for (const staleId of [first.decisionId, second.decisionId]) {
      const res = await postDecision(session, {
        bundleId: "notes:2026-12-23/demo",
        decisionKey: "timeout-ux",
        targetRevision: "r2+p2",
        action: "select",
        selectedOption: "A",
        supersedesDecisionId: staleId,
      });
      expect(res.status).toBe(403);
      expect(field(JSON.parse(res.body), "refusal")).toBeDefined();
    }
    expect(readFileSync(join(bundleDir, "owner-decisions.md"), "utf8")).toBe(before);
  });
});

describe("R3: server injects requested locale mode", () => {
  test("emits data-ms-lang for en, zh, and auto sessions", async () => {
    const harnessDir = makeHarness();
    for (const mode of ["en", "zh", "auto"] as const) {
      const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: mode });
      running.push(view);
      const parsed = new URL(view.url);
      const exchange = await request(view.port, {
        path: `${parsed.pathname}${parsed.search}`,
        headers: { host: `127.0.0.1:${view.port}` },
      });
      const rawCookie = Array.isArray(exchange.headers["set-cookie"]) ? exchange.headers["set-cookie"][0] : exchange.headers["set-cookie"];
      const cookie = (rawCookie ?? "").split(";")[0] ?? "";
      const shell = await request(view.port, { path: "/", headers: { host: `127.0.0.1:${view.port}`, cookie } });
      expect(shell.status).toBe(200);
      expect(shell.body).toContain(`data-ms-lang="${mode}"`);
    }
  });
});

describe("R5: packet DTOs omit absolute bundleDir", () => {
  test("GET /api/packets has no bundleDir while root-relative files remain", async () => {
    const session = await openSession(makeHarness());
    const res = await request(session.port, {
      path: "/api/packets",
      headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
    });
    expect(res.status).toBe(200);
    const packets = field(JSON.parse(res.body), "packets");
    if (!Array.isArray(packets)) throw new Error("expected packets");
    const packet = packets[0];
    expect(field(packet, "bundleDir")).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(packet, "bundleDir")).toBe(false);
    const files = field(packet, "files");
    if (!Array.isArray(files)) throw new Error("expected files");
    expect(files.map((file) => field(file, "relPath"))).toContain("2026-12-23/demo/goal-contract.md");
  });
});

describe("R6: failed listener startup leaves no leaked server state", () => {
  test("rejects an occupied port without adding signal listeners and keeps the first server healthy", async () => {
    const harnessDir = makeHarness();
    const first = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    running.push(first);
    const sigintBefore = process.listenerCount("SIGINT");
    const sigtermBefore = process.listenerCount("SIGTERM");

    let rejected = false;
    try {
      const duplicate = await startView({ harnessDir, port: first.port, bind: "127.0.0.1", lang: "en" });
      running.push(duplicate);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);

    const res = await request(first.port, { path: "/", headers: { host: `127.0.0.1:${first.port}` } });
    expect([403, 200]).toContain(res.status);
  });
});

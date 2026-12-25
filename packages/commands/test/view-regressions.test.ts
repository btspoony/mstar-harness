import { afterEach, describe, expect, test } from "bun:test";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appendOwnerDecision } from "@mstar-harness/engine/view";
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

async function openSession(
  harnessDir: string,
  options: { lang?: "auto" | "zh" | "en"; target?: string; trustProxy?: boolean } = {},
): Promise<Session> {
  const view = await startView({
    harnessDir,
    port: 0,
    bind: "127.0.0.1",
    lang: options.lang ?? "en",
    ...(options.target !== undefined ? { target: options.target } : {}),
    ...(options.trustProxy !== undefined ? { trustProxy: options.trustProxy } : {}),
  });
  running.push(view);
  const parsed = new URL(view.url);
  const exchange = await request(view.port, {
    path: `${parsed.pathname}${parsed.search}`,
    headers: { host: `127.0.0.1:${view.port}` },
  });
  const rawCookie = Array.isArray(exchange.headers["set-cookie"]) ? exchange.headers["set-cookie"][0] : exchange.headers["set-cookie"];
  const cookie = (rawCookie ?? "").split(";")[0] ?? "";
  const shellPath = exchange.headers.location ?? "/";
  const shell = await request(view.port, { path: shellPath, headers: { host: `127.0.0.1:${view.port}`, cookie } });
  const csrf = /data-csrf="([^"]+)"/.exec(shell.body)?.[1] ?? "";
  return { view, port: view.port, cookie, csrf, html: shell.body, harnessDir };
}

async function postDecision(
  session: Session,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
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
      ...headers,
    },
    body: payload,
  });
}

type SseConnection = {
  status: number;
  headers: http.IncomingHttpHeaders;
  readUntil(predicate: (buffer: string) => boolean, timeoutMs: number): Promise<string>;
  close(): void;
};

function openSse(port: number, cookie: string): Promise<SseConnection> {
  const { promise, resolve, reject } = Promise.withResolvers<SseConnection>();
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
            const wait = Promise.withResolvers<void>();
            waiters.push(wait.resolve);
            const timer = setTimeout(wait.resolve, remaining);
            timer.unref?.();
            await wait.promise;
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
  return promise;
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
    const files = field(packets[0], "files");
    if (!Array.isArray(files)) throw new Error("expected files");
    const prototypeFile = files.find(
      (file) => typeof field(file, "relPath") === "string" && (field(file, "relPath") as string).endsWith("/p2.html"),
    );
    const capability = field(prototypeFile, "sandboxCapability");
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
      const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: mode, userHome: harnessDir });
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

describe("R7: same-target Revise supersedes the active receipt", () => {
  test("accepts a superseding active receipt for the same bundle, key, and revision and preserves history", async () => {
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
    expect(field(approveReceipt, "receiptId")).toBe("OD-001");
    const approveId = field(approveReceipt, "decisionId");
    if (typeof approveId !== "string") throw new Error("expected approve receipt id");
    const logPath = join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    const afterApprove = readFileSync(logPath, "utf8");

    const revise = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "request-changes",
      supersedesDecisionId: approveId,
    });
    expect(revise.status).toBe(200);
    const reviseBody = JSON.parse(revise.body);
    const receipt = field(reviseBody, "receipt");
    expect(field(receipt, "action")).toBe("request-changes");
    expect(field(receipt, "supersedes")).toBe(approveId);
    expect(field(receipt, "receiptId")).toBe("OD-002");
    expect(typeof field(receipt, "decisionId")).toBe("string");
    expect(field(receipt, "decisionId")).not.toBe(approveId);
    const log = readFileSync(logPath, "utf8");
    expect(log.startsWith(afterApprove)).toBe(true);
    expect(log).toContain(approveId);
    expect(log).toContain('receipt_id: "OD-001"');
    expect(log).toContain('receipt_id: "OD-002"');
    const records = field(reviseBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
    expect(records.map((record) => field(record, "receiptId"))).toEqual(["OD-001", "OD-002"]);

    const decisionsRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
    });
    const decisionsBody = JSON.parse(decisionsRes.body);
    const pending = field(decisionsBody, "decisions");
    if (!Array.isArray(pending)) throw new Error("expected decisions");
    expect(pending.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
  });

  test("requires the superseded receipt to be the latest active same-key record", async () => {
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
      targetRevision: "r1+p2",
      action: "approve",
    });
    const session = await openSession(harnessDir);
    const logPath = join(bundleDir, "owner-decisions.md");
    const before = readFileSync(logPath, "utf8");

    const supersededEarlier = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
      supersedesDecisionId: first.decisionId,
    });
    expect(supersededEarlier.status).toBe(403);
    expect(field(JSON.parse(supersededEarlier.body), "refusal")).toBeDefined();
    expect(readFileSync(logPath, "utf8")).toBe(before);

    const latest = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
      supersedesDecisionId: second.decisionId,
    });
    expect(latest.status).toBe(200);
    const latestReceipt = field(JSON.parse(latest.body), "receipt");
    expect(field(latestReceipt, "supersedes")).toBe(second.decisionId);
    expect(field(latestReceipt, "receiptId")).toBe("OD-003");
  });

  test("refuses superseding a newer active receipt", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, "notes/2026-12-23/demo");
    const newer = appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r3+p3",
      action: "approve",
    });
    const session = await openSession(harnessDir);
    const logPath = join(bundleDir, "owner-decisions.md");
    const before = readFileSync(logPath, "utf8");

    const res = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
      supersedesDecisionId: newer.decisionId,
    });
    expect(res.status).toBe(403);
    expect(field(JSON.parse(res.body), "refusal")).toBeDefined();
    expect(readFileSync(logPath, "utf8")).toBe(before);
  });
});

describe("R8: startView leaves signal ownership to the transport", () => {
  test("adds no SIGINT or SIGTERM listeners and removes none on close", async () => {
    const harnessDir = makeHarness();
    const sigintBefore = process.listenerCount("SIGINT");
    const sigtermBefore = process.listenerCount("SIGTERM");
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    running.push(view);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    await view.close();
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
  });
});

describe("R9: POST /api/decisions honors the active --target selection", () => {
  test("refuses a bundle outside the selected target and filters returned records", async () => {
    const harnessDir = makeHarness();
    writeFile(
      harnessDir,
      "notes/2026-12-23/other/goal-contract.md",
      `---
revision: r1
decisions:
  - key: other-choice
    title: Other Choice
    prompt: Pick other.
    options:
      - id: A
        label: Option A
        recommended: true
      - id: B
        label: Option B
        recommended: false
---
# Other Review
`,
    );
    const otherDir = join(harnessDir, "notes/2026-12-23/other");
    appendOwnerDecision(otherDir, {
      bundleId: "notes:2026-12-23/other",
      decisionKey: "other-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    const otherLog = join(otherDir, "owner-decisions.md");
    const otherBefore = readFileSync(otherLog, "utf8");
    const session = await openSession(harnessDir, { target: "notes:2026-12-23/demo" });

    const outside = await postDecision(session, {
      bundleId: "notes:2026-12-23/other",
      decisionKey: "other-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "B",
    });
    expect(outside.status).toBe(403);
    const refusal = field(JSON.parse(outside.body), "refusal");
    expect(field(refusal, "code")).toBe("view.target-out-of-scope");
    expect(readFileSync(otherLog, "utf8")).toBe(otherBefore);

    const inside = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
    });
    expect(inside.status).toBe(200);
    const body = JSON.parse(inside.body);
    const receipt = field(body, "receipt");
    expect(field(receipt, "bundleId")).toBe("notes:2026-12-23/demo");
    const records = field(body, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((record) => field(record, "bundleId") === "notes:2026-12-23/demo")).toBe(true);
  });
});

describe("R10: trust-proxy ports and default-port Origin normalization", () => {
  test("accepts explicit forwarded ports and a default :443 Origin without a port", async () => {
    const session = await openSession(makeHarness(), { trustProxy: true });
    const forwardedPort = await postDecision(
      session,
      {
        bundleId: "notes:2026-12-23/demo",
        decisionKey: "timeout-ux",
        targetRevision: "r2+p2",
        action: "select",
        selectedOption: "A",
      },
      {
        host: "review.tailnet.ts.net:8443",
        "x-forwarded-host": "review.tailnet.ts.net:8443",
        "x-forwarded-proto": "https",
        origin: "https://review.tailnet.ts.net:8443",
      },
    );
    expect(forwardedPort.status).toBe(200);

    const defaultPort = await postDecision(
      session,
      {
        bundleId: "notes:2026-12-23/demo",
        decisionKey: "approve",
        targetRevision: "r2+p2",
        action: "approve",
      },
      {
        host: "review.tailnet.ts.net:443",
        "x-forwarded-host": "review.tailnet.ts.net:443",
        "x-forwarded-proto": "https",
        origin: "https://review.tailnet.ts.net",
      },
    );
    expect(defaultPort.status).toBe(200);
  });
});

describe("R11: manifest-less evidence packets over HTTP", () => {
  test("lists evidence bundles that contain review files without manifest metadata", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "evidence/20261222-review-only/review/qc1.md", "# Review QC\n");
    const session = await openSession(harnessDir);
    const res = await request(session.port, {
      path: "/api/packets",
      headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
    });
    expect(res.status).toBe(200);
    const packets = field(JSON.parse(res.body), "packets");
    if (!Array.isArray(packets)) throw new Error("expected packets");
    const evidence = packets.find((packet) => field(packet, "bundleId") === "evidence:20261222-review-only");
    expect(evidence).toBeDefined();
    expect(field(evidence, "evidence")).toBeUndefined();
    const files = field(evidence, "files");
    if (!Array.isArray(files)) throw new Error("expected files");
    expect(files.map((file) => field(file, "relPath"))).toContain("20261222-review-only/review/qc1.md");
  });
});

describe("R12: confirmed or locked contracts have no revision approval pending", () => {
  test("returns no approval decision for owner-confirmed and locked contracts", async () => {
    for (const line of ["confirmation_status: owner-confirmed", "status: locked"]) {
      const harnessDir = makeHarness();
      const contractPath = join(harnessDir, "notes/2026-12-23/demo/goal-contract.md");
      writeFileSync(
        contractPath,
        readFileSync(contractPath, "utf8").replace("prototype_revision: p2", `prototype_revision: p2\n${line}`),
        "utf8",
      );
      const session = await openSession(harnessDir);
      const res = await request(session.port, {
        path: "/api/decisions",
        headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
      });
      expect(res.status).toBe(200);
      const decisions = field(JSON.parse(res.body), "decisions");
      if (!Array.isArray(decisions)) throw new Error("expected decisions");
      expect(decisions.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
      expect(decisions.some((decision) => field(decision, "decisionKey") === "timeout-ux")).toBe(true);
    }
  });
});

describe("R13: sandbox refuses Markdown with a root-level prototype", () => {
  test("serves root-level HTML but refuses Markdown siblings", async () => {
    const harnessDir = makeHarness();
    writeFile(
      harnessDir,
      "notes/2026-12-23/root/goal-contract.md",
      "---\nrevision: r1\n---\n# Root Prototype\n",
    );
    writeFile(harnessDir, "notes/2026-12-23/root/index.html", "<!doctype html><html><body>root</body></html>\n");
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const packetsRes = await request(session.port, {
      path: "/api/packets",
      headers: { host, cookie: session.cookie },
    });
    const packets = field(JSON.parse(packetsRes.body), "packets");
    if (!Array.isArray(packets)) throw new Error("expected packets");
    const packet = packets.find((entry) => field(entry, "bundleId") === "notes:2026-12-23/root");
    const files = field(packet, "files");
    if (!Array.isArray(files)) throw new Error("expected files");
    const prototypeFile = files.find(
      (file) => typeof field(file, "relPath") === "string" && (field(file, "relPath") as string).endsWith("/index.html"),
    );
    const capability = field(prototypeFile, "sandboxCapability");
    if (typeof capability !== "string") throw new Error("expected sandboxCapability");

    const html = await request(session.port, { path: `/sandbox/${capability}/index.html`, headers: { host } });
    expect(html.status).toBe(200);
    const markdown = await request(session.port, {
      path: `/sandbox/${capability}/goal-contract.md`,
      headers: { host },
    });
    expect(markdown.status).toBe(403);
    expect(field(JSON.parse(markdown.body), "refusal")).toBeDefined();
  });
});

describe("R14: packet catalog cache and request error boundary", () => {
  test("rebuilds after an SSE update and returns structured 500 on a catalog read failure", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const sse = await openSse(session.port, session.cookie);
    try {
      writeFile(harnessDir, "notes/2026-12-23/second/goal-contract.md", "# Second Review\n");
      const update = await sse.readUntil((text) => /event:\s*update/.test(text), 5_000);
      expect(update).toContain("event: update");

      const listed = await request(session.port, {
        path: "/api/packets",
        headers: { host, cookie: session.cookie },
      });
      expect(listed.status).toBe(200);
      const packets = field(JSON.parse(listed.body), "packets");
      if (!Array.isArray(packets)) throw new Error("expected packets");
      expect(packets.some((packet) => field(packet, "bundleId") === "notes:2026-12-23/second")).toBe(true);

      const external = join(dirname(harnessDir), "external-decisions.md");
      writeFileSync(external, "# External\n", "utf8");
      symlinkSync(external, join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"));
      const corrupted = await sse.readUntil(
        (text) => /event:\s*owner-decision/.test(text),
        5_000,
      );
      expect(corrupted).toContain("event: owner-decision");

      const failed = await request(session.port, {
        path: "/api/packets",
        headers: { host, cookie: session.cookie },
      });
      expect(failed.status).toBe(500);
      const refusal = field(JSON.parse(failed.body), "refusal");
      expect(field(refusal, "status")).toBe(500);
      expect(field(refusal, "code")).toBe("view.internal-error");
      expect(typeof field(refusal, "recovery")).toBe("string");

      rmSync(join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"));
      const recovered = await request(session.port, {
        path: "/api/packets",
        headers: { host, cookie: session.cookie },
      });
      expect(recovered.status).toBe(200);
    } finally {
      sse.close();
    }
  });

  test("maps decision append filesystem failures to structured 500 view.internal-error", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);
    const external = join(dirname(harnessDir), "external-decisions.md");
    writeFileSync(external, "# External\n", "utf8");
    symlinkSync(external, join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"));
    const res = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
    });
    expect(res.status).toBe(500);
    const refusal = field(JSON.parse(res.body), "refusal");
    expect(field(refusal, "status")).toBe(500);
    expect(field(refusal, "code")).toBe("view.internal-error");
    expect(field(refusal, "code")).not.toBe("view.invalid-decision");
    const shell = await request(session.port, {
      path: "/",
      headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
    });
    expect(shell.status).toBe(200);
  });
});

describe("R15: cross-revision re-approval supersedes the prior active receipt", () => {
  test("approves r1+p1, then approves r1+p2 with supersedesDecisionId naming the first record", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, "notes/2026-12-23/demo/goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8")
        .replace("revision: r2", "revision: r1")
        .replace("prototype_revision: p2", "prototype_revision: p1"),
      "utf8",
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p1.html",
      "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n",
    );
    const session = await openSession(harnessDir);
    const first = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
    });
    expect(first.status).toBe(200);
    const firstReceipt = field(JSON.parse(first.body), "receipt");
    expect(field(firstReceipt, "receiptId")).toBe("OD-001");
    const firstId = field(firstReceipt, "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first receipt id");

    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("prototype_revision: p1", "prototype_revision: p2"),
      "utf8",
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p2.html",
      "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n",
    );
    const pendingRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
    });
    expect(pendingRes.status).toBe(200);
    const pending = field(JSON.parse(pendingRes.body), "decisions");
    if (!Array.isArray(pending)) throw new Error("expected decisions");
    expect(
      pending.some(
        (decision) =>
          field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const second = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "approve",
      supersedesDecisionId: firstId,
    });
    expect(second.status).toBe(200);
    const secondBody = JSON.parse(second.body);
    const secondReceipt = field(secondBody, "receipt");
    expect(field(secondReceipt, "targetRevision")).toBe("r1+p2");
    expect(field(secondReceipt, "supersedes")).toBe(firstId);
    expect(field(secondReceipt, "receiptId")).toBe("OD-002");
    const records = field(secondBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
    expect(records.map((record) => field(record, "receiptId"))).toEqual(["OD-001", "OD-002"]);
    const durable = readFileSync(join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"), "utf8");
    expect(durable).toContain('receipt_id: "OD-001"');
    expect(durable).toContain('receipt_id: "OD-002"');
    expect(durable).toContain(`supersedes: ${JSON.stringify(firstId)}`);
  });
});

describe("R18: supersession across an added revision token", () => {
  test("treats r1 as older than r1+p1 when approving after a prototype appears", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, "notes/2026-12-23/demo/goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("revision: r2\nprototype_revision: p2", "revision: r1"),
      "utf8",
    );
    const session = await openSession(harnessDir);
    const first = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });
    expect(first.status).toBe(200);
    const firstReceipt = field(JSON.parse(first.body), "receipt");
    const firstId = field(firstReceipt, "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first receipt id");

    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p1.html",
      "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n",
    );
    const second = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
      supersedesDecisionId: firstId,
    });
    expect(second.status).toBe(200);
    const secondReceipt = field(JSON.parse(second.body), "receipt");
    expect(field(secondReceipt, "targetRevision")).toBe("r1+p1");
    expect(field(secondReceipt, "supersedes")).toBe(firstId);
    expect(field(secondReceipt, "receiptId")).toBe("OD-002");
    const records = field(JSON.parse(second.body), "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
  });
});

describe("R16: decision receipt parity and allDecisions API", () => {
  test("GET /api/decisions returns pending decisions plus allDecisions while receipt ids match durable blocks", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;

    const initialRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    expect(initialRes.status).toBe(200);
    const initialBody = JSON.parse(initialRes.body);
    const initialPending = field(initialBody, "decisions");
    const initialAll = field(initialBody, "allDecisions");
    if (!Array.isArray(initialPending) || !Array.isArray(initialAll)) throw new Error("expected decisions and allDecisions");
    expect(initialAll.map((decision) => field(decision, "decisionKey")).sort()).toEqual(["approve", "timeout-ux"]);
    expect(initialAll.map((decision) => field(decision, "id")).sort()).toEqual(
      initialPending.map((decision) => field(decision, "id")).sort(),
    );

    const approve = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
    });
    expect(approve.status).toBe(200);
    const approveBody = JSON.parse(approve.body);
    const receipt = field(approveBody, "receipt");
    expect(field(receipt, "receiptId")).toBe("OD-001");
    expect(typeof field(receipt, "decisionId")).toBe("string");
    expect(field(receipt, "decisionId")).not.toBe("OD-001");
    const records = field(approveBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(field(records[0], "receiptId")).toBe("OD-001");
    const durable = readFileSync(join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"), "utf8");
    expect(durable).toContain('receipt_id: "OD-001"');

    const afterRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    expect(afterRes.status).toBe(200);
    const afterBody = JSON.parse(afterRes.body);
    const afterPending = field(afterBody, "decisions");
    const afterAll = field(afterBody, "allDecisions");
    if (!Array.isArray(afterPending) || !Array.isArray(afterAll)) throw new Error("expected decisions and allDecisions");
    expect(afterPending.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
    expect(
      afterAll.some(
        (decision) => field(decision, "decisionKey") === "approve" && field(decision, "kind") === "approval",
      ),
    ).toBe(true);
    expect(afterAll.some((decision) => field(decision, "decisionKey") === "timeout-ux")).toBe(true);
  });
});

describe("R17: explicit lock-kind decisions", () => {
  test("lock decisions expose no option cards and accept only lock-direction or request-revision", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/goal-contract.md",
      `---
revision: r1
decisions:
  - key: settlement-lock
    kind: lock
    title: Lock Settlement Direction
    prompt: Confirm the settlement direction lock.
  - key: revision-lock
    type: lock
    title: Request Revision Lock
    prompt: Request a revision instead.
---
# Lock Contract
`,
    );
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const decisionsRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    const decisionsBody = JSON.parse(decisionsRes.body);
    const decisions = field(decisionsBody, "decisions");
    if (!Array.isArray(decisions)) throw new Error("expected decisions");
    const settlement = decisions.find((decision) => field(decision, "decisionKey") === "settlement-lock");
    const revisionLock = decisions.find((decision) => field(decision, "decisionKey") === "revision-lock");
    expect(field(settlement, "kind")).toBe("lock");
    expect(field(settlement, "options")).toEqual([]);
    expect(field(revisionLock, "kind")).toBe("lock");
    expect(field(revisionLock, "options")).toEqual([]);

    const invalid = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "settlement-lock",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    expect(invalid.status).toBe(403);
    expect(field(field(JSON.parse(invalid.body), "refusal"), "code")).toBe("view.invalid-action");

    const lock = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "settlement-lock",
      targetRevision: "r1",
      action: "lock-direction",
    });
    expect(lock.status).toBe(200);
    const lockReceipt = field(JSON.parse(lock.body), "receipt");
    expect(field(lockReceipt, "action")).toBe("lock-direction");
    expect(field(lockReceipt, "receiptId")).toBe("OD-001");

    const requestRevision = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "revision-lock",
      targetRevision: "r1",
      action: "request-revision",
    });
    expect(requestRevision.status).toBe(200);
    expect(field(field(JSON.parse(requestRevision.body), "receipt"), "receiptId")).toBe("OD-002");
  });
});

describe("R19: newer-revision approval requires explicit supersession", () => {
  test("refuses a pending newer-revision POST without supersedesDecisionId, then accepts it with the latest active id", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, "notes/2026-12-23/demo/goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8")
        .replace("revision: r2", "revision: r1")
        .replace("prototype_revision: p2", "prototype_revision: p1"),
      "utf8",
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p1.html",
      "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n",
    );
    const session = await openSession(harnessDir);
    const first = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
    });
    expect(first.status).toBe(200);
    const firstReceipt = field(JSON.parse(first.body), "receipt");
    const firstId = field(firstReceipt, "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first decision id");

    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("prototype_revision: p1", "prototype_revision: p2"),
      "utf8",
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p2.html",
      "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n",
    );
    const logPath = join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    const before = readFileSync(logPath, "utf8");
    const refused = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "approve",
    });
    expect(refused.status).toBe(403);
    expect(field(field(JSON.parse(refused.body), "refusal"), "code")).toBe("view.unknown-supersedes");
    expect(readFileSync(logPath, "utf8")).toBe(before);

    const accepted = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "approve",
      supersedesDecisionId: firstId,
    });
    expect(accepted.status).toBe(200);
    const receipt = field(JSON.parse(accepted.body), "receipt");
    expect(field(receipt, "supersedes")).toBe(firstId);
    expect(field(receipt, "receiptId")).toBe("OD-002");
    expect(readFileSync(logPath, "utf8")).toContain('receipt_id: "OD-002"');
  });
});

describe("R20: per-prototype-directory sandbox capabilities", () => {
  test("gives each nested prototype directory a distinct capability that serves its own file", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p1/index.html",
      "<!doctype html><html><body>prototype-p1</body></html>\n",
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/p2/index.html",
      "<!doctype html><html><body>prototype-p2</body></html>\n",
    );
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const listed = await request(session.port, {
      path: "/api/packets",
      headers: { host, cookie: session.cookie },
    });
    expect(listed.status).toBe(200);
    const packets = field(JSON.parse(listed.body), "packets");
    if (!Array.isArray(packets)) throw new Error("expected packets");
    const packet = packets.find((entry) => field(entry, "bundleId") === "notes:2026-12-23/demo");
    expect(field(packet, "sandboxCapability")).toBeUndefined();
    const files = field(packet, "files");
    if (!Array.isArray(files)) throw new Error("expected files");
    const capabilityFor = (suffix: string): unknown => {
      const file = files.find(
        (entry) => typeof field(entry, "relPath") === "string" && (field(entry, "relPath") as string).endsWith(suffix),
      );
      return field(file, "sandboxCapability");
    };
    const p1Capability = capabilityFor("/prototypes/p1/index.html");
    const p2Capability = capabilityFor("/prototypes/p2/index.html");
    expect(typeof p1Capability).toBe("string");
    expect(typeof p2Capability).toBe("string");
    expect(p1Capability).not.toBe(p2Capability);
    if (typeof p1Capability !== "string" || typeof p2Capability !== "string") {
      throw new Error("expected per-directory sandbox capabilities");
    }

    const p1 = await request(session.port, { path: `/sandbox/${p1Capability}/index.html`, headers: { host } });
    const p2 = await request(session.port, { path: `/sandbox/${p2Capability}/index.html`, headers: { host } });
    expect(p1.status).toBe(200);
    expect(p1.body).toContain("prototype-p1");
    expect(p2.status).toBe(200);
    expect(p2.body).toContain("prototype-p2");
  });
});

describe("R21: prefixed prototype revision reopen and supersede", () => {
  test("infers prefixed prototype revisions, reopens approval after request-changes, and supersedes the prior receipt", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/goal-contract.md",
      `---
revision: r1
---
# Goal Contract
Body stays unchanged.
`,
    );
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/provider-model-picker-p1.html",
      "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n",
    );
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;

    const firstRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    expect(firstRes.status).toBe(200);
    const firstPending = field(JSON.parse(firstRes.body), "decisions");
    if (!Array.isArray(firstPending)) throw new Error("expected decisions");
    expect(
      firstPending.some(
        (decision) =>
          field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p1",
      ),
    ).toBe(true);

    const changes = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "request-changes",
    });
    expect(changes.status).toBe(200);
    const changesReceipt = field(JSON.parse(changes.body), "receipt");
    expect(field(changesReceipt, "action")).toBe("request-changes");
    const priorId = field(changesReceipt, "decisionId");
    if (typeof priorId !== "string") throw new Error("expected prior decision id");

    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n",
    );
    const reopenRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    expect(reopenRes.status).toBe(200);
    const reopenedPending = field(JSON.parse(reopenRes.body), "decisions");
    if (!Array.isArray(reopenedPending)) throw new Error("expected decisions");
    expect(
      reopenedPending.some(
        (decision) =>
          field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const approved = await postDecision(session, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "approve",
      supersedesDecisionId: priorId,
    });
    expect(approved.status).toBe(200);
    const approvedBody = JSON.parse(approved.body);
    const approvedReceipt = field(approvedBody, "receipt");
    expect(field(approvedReceipt, "targetRevision")).toBe("r1+p2");
    expect(field(approvedReceipt, "supersedes")).toBe(priorId);
    const records = field(approvedBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.map((record) => field(record, "action"))).toEqual(["request-changes", "approve"]);
    expect(records.map((record) => field(record, "targetRevision"))).toEqual(["r1+p1", "r1+p2"]);

    const afterRes = await request(session.port, {
      path: "/api/decisions",
      headers: { host, cookie: session.cookie },
    });
    expect(afterRes.status).toBe(200);
    const afterBody = JSON.parse(afterRes.body);
    const afterPending = field(afterBody, "decisions");
    const afterAll = field(afterBody, "allDecisions");
    if (!Array.isArray(afterPending) || !Array.isArray(afterAll)) throw new Error("expected decisions and allDecisions");
    expect(afterPending.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
    expect(
      afterAll.some(
        (decision) =>
          field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const durable = readFileSync(join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"), "utf8");
    expect(durable).toContain(`decision_id: ${JSON.stringify(priorId)}`);
    expect(durable).toContain(`decision_id: ${JSON.stringify(field(approvedReceipt, "decisionId"))}`);
    expect(durable).toContain('target_revision: "r1+p1"');
    expect(durable).toContain('target_revision: "r1+p2"');
    expect(durable).toContain('action: "request-changes"');
    expect(durable).toContain('action: "approve"');
    expect(durable).toContain(`supersedes: ${JSON.stringify(priorId)}`);
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LanguageConfigError, resolveLanguagePreferences } from "@mstar-harness/engine/kernel";
import { appendOwnerDecision, readOwnerDecisions } from "@mstar-harness/engine/view";
import { startView, type RunningView } from "../src/view/server";
import {
  cookieFor,
  field,
  makeHarnessDir,
  openViewSession,
  postDecision,
  request,
  sessionRequest,
  sleep,
  type RawResponse,
  type ViewSession,
  writeFile,
} from "./view.test-support.js";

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

function parseJson(body: string): unknown {
  return JSON.parse(body);
}

function packetsOf(res: RawResponse): unknown[] {
  const packets = field(parseJson(res.body), "packets");
  if (!Array.isArray(packets)) throw new Error("expected packets");
  return packets;
}

function decisionsOf(res: RawResponse): unknown[] {
  const decisions = field(parseJson(res.body), "decisions");
  if (!Array.isArray(decisions)) throw new Error("expected decisions");
  return decisions;
}

function prototypeCapability(packet: unknown, filename = "p2.html"): string {
  const files = field(packet, "files");
  if (!Array.isArray(files)) throw new Error("expected files array");
  const prototype = files.find(
    (file) =>
      field(file, "kind") === "prototype" &&
      typeof field(file, "relPath") === "string" &&
      String(field(file, "relPath")).endsWith(`/${filename}`),
  );
  const capability = field(prototype, "sandboxCapability");
  if (typeof capability !== "string" || capability.length === 0) throw new Error("expected prototype file capability");
  return capability;
}

function makeHarness(options: { inline?: boolean } = {}): string {
  const harnessDir = makeHarnessDir("mstar-view-server-", cleanup);
  writeFile(
    harnessDir,
    "notes/2026-12-23/demo/goal-contract.md",
    `---
revision: r2
confirmation_status: pending-owner-confirmation
prototype_path: prototypes/p2.html
prototype_revision: p2
decisions:
  - key: timeout-ux
    title: Payment Timeout Recovery UX
    prompt: Select how checkout behaves after a payment provider timeout.
    options:
      - id: A
        label: Inline retry banner
        recommended: true
      - id: B
        label: Modal dialog with countdown
        recommended: false
---
# Goal Contract

This body must stay byte-for-byte unchanged after a decision append.
`,
  );
  writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
  if (options.inline === true) {
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/prototypes/inline.html",
      "<!doctype html><html><head><style>body{color:#111}</style></head><body><h1>Inline local</h1><script>document.body.dataset.ready='1';</script></body></html>\n",
    );
  }
  return harnessDir;
}

type Session = ViewSession;

async function openSession(options: { readOnly?: boolean; inline?: boolean; harnessDir?: string } = {}): Promise<Session> {
  const harnessDir = options.harnessDir ?? makeHarness({ ...(options.inline === true ? { inline: true } : {}) });
  const opened = await openViewSession(running, {
    harnessDir,
    port: 0,
    bind: "127.0.0.1",
    lang: "en",
    readOnly: options.readOnly,
  });
  expect(opened.token.length).toBeGreaterThan(16);
  expect([302, 303]).toContain(opened.exchange.status);
  expect(opened.exchange.headers.location).toBe("/");
  const setCookie = opened.exchange.headers["set-cookie"];
  const rawCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(rawCookie).toBeDefined();
  expect(rawCookie).toContain("HttpOnly");
  expect(/SameSite=(Lax|Strict)/i.test(rawCookie ?? "")).toBe(true);
  expect(opened.shell.status).toBe(200);
  expect(opened.shell.headers["content-type"]).toContain("text/html");
  if (opened.csrf === "") throw new Error("missing data-csrf in workbench HTML");
  return { view: opened.view, port: opened.port, cookie: opened.cookie, csrf: opened.csrf, html: opened.html, harnessDir };
}

describe("auth and strict Host", () => {
  test("exchanges ?token= for an HttpOnly/SameSite cookie and refuses missing or invalid auth", async () => {
    const session = await openSession();
    const host = `127.0.0.1:${session.port}`;

    const anonymous = await request(session.port, { path: "/api/packets", headers: { host } });
    expect(anonymous.status).toBe(403);
    expect(field(parseJson(anonymous.body), "refusal") ?? field(parseJson(anonymous.body), "error")).toBeDefined();

    const forged = await request(session.port, {
      path: "/api/packets",
      headers: { host, cookie: "mstar-view-session=forged-token" },
    });
    expect(forged.status).toBe(403);

    const badQueryToken = await request(session.port, {
      path: "/?token=not-the-session-token",
      headers: { host },
    });
    expect(badQueryToken.status).toBe(403);
  });

  test("refuses a disallowed Host header even with a valid session cookie", async () => {
    const session = await openSession();
    const res = await request(session.port, {
      path: "/api/packets",
      headers: { host: `evil.example:${session.port}`, cookie: session.cookie },
    });
    expect(res.status).toBe(403);
  });

  test("injects the CSRF token into the authenticated HTML shell without putting it in cookies", async () => {
    const session = await openSession();
    expect(session.csrf.length).toBeGreaterThan(16);
    expect(session.html).toContain(`data-csrf="${session.csrf}"`);
    expect(session.cookie).not.toContain(session.csrf);
  });

  test("uses listener-specific cookie names so two ports keep independent sessions", async () => {
    const first = await openSession();
    const second = await openSession();
    const firstName = first.cookie.slice(0, first.cookie.indexOf("="));
    const secondName = second.cookie.slice(0, second.cookie.indexOf("="));
    expect(firstName.length).toBeGreaterThan(0);
    expect(secondName.length).toBeGreaterThan(0);
    expect(firstName).not.toBe(secondName);

    for (const session of [first, second]) {
      const res = await sessionRequest(session, { path: "/api/packets" });
      expect(res.status).toBe(200);
    }
    const crossed = await request(second.port, {
      path: "/api/packets",
      headers: { host: `127.0.0.1:${second.port}`, cookie: first.cookie },
    });
    expect(crossed.status).toBe(403);
  });
});

describe("read API", () => {
  test("GET /api/packets returns client-facing packets with root-relative files, pendingCount, and sandboxCapability", async () => {
    const session = await openSession();
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    const body = parseJson(res.body);
    expect(field(body, "scope")).toEqual({ mode: "all" });
    const packets = packetsOf(res);
    expect(packets.length).toBe(1);
    const packet = packets[0];
    expect(field(packet, "root")).toBe("notes");
    expect(field(packet, "bundleId")).toBe("notes:2026-12-23/demo");
    expect(typeof field(packet, "pendingCount")).toBe("number");
    expect(field(packet, "pendingCount")).toBeGreaterThan(0);
    expect(typeof field(packet, "targetRevision")).toBe("string");
    expect(field(packet, "approvedCount")).toBe(0);
    expect(field(packet, "changesRequestedCount")).toBe(0);
    expect(field(packet, "sandboxCapability")).toBeUndefined();
    expect(prototypeCapability(packet).length).toBeGreaterThan(0);

    const files = field(packet, "files");
    expect(Array.isArray(files)).toBe(true);
    if (!Array.isArray(files)) throw new Error("expected files array");
    const relPaths = files.map((file) => field(file, "relPath"));
    expect(relPaths).toContain("2026-12-23/demo/goal-contract.md");
    expect(relPaths).toContain("2026-12-23/demo/prototypes/p2.html");
    expect(relPaths.some((p) => typeof p === "string" && p.endsWith(".json"))).toBe(false);
  });

  test("GET /api/packets maps standalone dated notes to their packet path once", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");
    const session = await openSession({ harnessDir });
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    const standalone = packetsOf(res).find((packet) => field(packet, "bundleId") === "notes:2026-12-23/standalone-note.md");
    if (standalone === undefined) throw new Error("expected standalone packet");
    const files = field(standalone, "files");
    if (!Array.isArray(files)) throw new Error("expected files array");
    expect(files.map((file) => field(file, "relPath"))).toEqual(["2026-12-23/standalone-note.md"]);
    expect(field(standalone, "pendingCount")).toBe(0);
    expect(field(standalone, "approvedCount")).toBe(0);
    expect(field(standalone, "changesRequestedCount")).toBe(0);
  });

  test("GET /api/packets reports approvedCount, changesRequestedCount, and pendingCount accurately", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, "notes/2026-12-23/demo");
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/goal-contract.md",
      `---
revision: r2
confirmation_status: pending-owner-confirmation
prototype_path: prototypes/p2.html
prototype_revision: p2
decisions:
  - key: lock-one
    kind: lock
    title: Lock One
    prompt: Lock direction.
  - key: choice-one
    title: Choice One
    prompt: Pick one.
    options:
      - id: A
        label: Option A
        recommended: true
  - key: choice-two
    title: Choice Two
    prompt: Leave pending.
    options:
      - id: A
        label: Option A
        recommended: true
---
# Goal Contract
`,
    );
    appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "choice-one",
      targetRevision: "r2+p2",
      action: "select",
      selectedOption: "A",
    });
    const firstApproval = appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "request-changes",
    });
    appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "lock-one",
      targetRevision: "r2+p2",
      action: "request-revision",
    });

    const session = await openSession({ harnessDir });
    const res1 = await sessionRequest(session, { path: "/api/packets" });
    expect(res1.status).toBe(200);
    const packets1 = packetsOf(res1);
    if (packets1.length !== 1) throw new Error("expected one packet");
    expect(field(packets1[0], "pendingCount")).toBe(1);
    expect(field(packets1[0], "approvedCount")).toBe(1);
    expect(field(packets1[0], "changesRequestedCount")).toBe(2);

    appendOwnerDecision(bundleDir, {
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
      supersedes: firstApproval.decisionId,
    });
    let packets2: unknown[] | undefined;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const candidate = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
      if (candidate.length === 1 && field(candidate[0], "approvedCount") === 2) {
        packets2 = candidate;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!packets2 || packets2.length !== 1) throw new Error("expected catalog cache to refresh after supersede");
    expect(field(packets2[0], "pendingCount")).toBe(1);
    expect(field(packets2[0], "approvedCount")).toBe(2);
    expect(field(packets2[0], "changesRequestedCount")).toBe(1);
  });

  test("GET /api/decisions excludes iteration and standalone receipt history", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "iterations/iter-1/direction-lock.md", "# Direction Lock\n");
    writeFile(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");
    appendOwnerDecision(join(harnessDir, "iterations/iter-1"), {
      bundleId: "iterations:iter-1",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });
    appendOwnerDecision(join(harnessDir, "notes/2026-12-23"), {
      bundleId: "notes:2026-12-23/standalone-note.md",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });
    const session = await openSession({ harnessDir });
    const res = await sessionRequest(session, { path: "/api/decisions" });
    expect(res.status).toBe(200);
    expect(field(parseJson(res.body), "records")).toEqual([]);
  });

  test("GET /api/decisions returns pending items with stable ids and receipt history", async () => {
    const session = await openSession();
    const first = await sessionRequest(session, { path: "/api/decisions" });
    expect(first.status).toBe(200);
    const body = parseJson(first.body);
    const decisions = decisionsOf(first);
    expect(decisions.length).toBeGreaterThan(0);
    for (const decision of decisions) {
      const id = field(decision, "id");
      expect(typeof id).toBe("string");
      expect((id as string).length).toBeGreaterThan(0);
      expect(typeof field(decision, "bundleId")).toBe("string");
      expect(typeof field(decision, "decisionKey")).toBe("string");
      expect(typeof field(decision, "targetRevision")).toBe("string");
    }
    expect(Array.isArray(field(body, "records"))).toBe(true);
    const allDecisions = field(body, "allDecisions");
    expect(Array.isArray(allDecisions)).toBe(true);
    if (!Array.isArray(allDecisions)) throw new Error("expected allDecisions array");
    expect(allDecisions.map((decision) => field(decision, "id"))).toEqual(
      decisions.map((decision) => field(decision, "id")),
    );

    const second = await sessionRequest(session, { path: "/api/decisions" });
    const decisionsAgain = decisionsOf(second);
    expect(decisionsAgain.map((decision) => field(decision, "id"))).toEqual(
      decisions.map((decision) => field(decision, "id")),
    );
  });

  test("GET /api/document returns { document } for an in-root markdown file and structured 403 refusals", async () => {
    const session = await openSession();
    const ok = await sessionRequest(session, {
      path: "/api/document?root=notes&relPath=2026-12-23%2Fdemo%2Fgoal-contract.md",
    });
    expect(ok.status).toBe(200);
    const document = field(parseJson(ok.body), "document");
    expect(document).toBeTruthy();
    expect(typeof field(document, "html")).toBe("string");
    expect(field(document, "html")).toContain("Goal Contract");

    for (const relPath of [
      "../../../etc/passwd",
      "/etc/passwd",
      "2026-12-23%2Fdemo%2F.env",
      "2026-12-23%2Fdemo%2Fstore.db",
      "2026-12-23%2Fdemo%2Fmanifest.json",
    ]) {
      const refused = await sessionRequest(session, { path: `/api/document?root=notes&relPath=${relPath}` });
      expect(refused.status).toBe(403);
      const refusal = field(parseJson(refused.body), "refusal");
      expect(field(refusal, "status")).toBe(403);
      expect(typeof field(refusal, "code")).toBe("string");
      expect(typeof field(refusal, "recovery")).toBe("string");
    }

    writeFile(session.harnessDir, "notes/2026-12-23/.mstar/plans/secret.md", "# Nested Secret\n");
    for (const relPath of [
      "2026-12-23%2F.mstar%2Fplans%2Fsecret.md",
      "2026-12-23%2F.mstar%2Fplans%2Fmissing.md",
      "2026-12-23%2Fdemo%2F..%2F.mstar%2Fplans%2Fsecret.md",
      "2026-12-23%2F%2Emstar%2Fplans%2Fsecret.md",
    ]) {
      const refused = await sessionRequest(session, { path: `/api/document?root=notes&relPath=${relPath}` });
      expect(refused.status).toBe(403);
      const refusal = field(parseJson(refused.body), "refusal");
      expect(field(refusal, "code")).toBe("view.sensitive-path");
      expect(String(field(refusal, "recovery"))).toContain("packet catalog");
    }
  });
});

describe("catalog refresh and watcher health", () => {
  const quietWatch = () => ({
    on() {
      return this;
    },
    close() {},
  }) as never;

  test("refresh=1 rebuilds the catalog for packets and decisions while a quiet watcher keeps the cache", async () => {
    const harnessDir = makeHarness();
    const opened = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      watch: quietWatch,
    });
    const session = {
      view: opened.view,
      port: opened.port,
      cookie: opened.cookie,
      csrf: opened.csrf,
      html: opened.html,
      harnessDir,
    };
    const initial = await sessionRequest(session, { path: "/api/packets" });
    expect(packetsOf(initial).map((packet) => field(packet, "bundleId"))).toEqual(["notes:2026-12-23/demo"]);

    writeFile(
      harnessDir,
      "notes/2026-12-23/second/goal-contract.md",
      `---
revision: r1
decisions:
  - key: second-choice
    title: Second Choice
    prompt: Pick second.
    options:
      - id: A
        label: Option A
        recommended: true
---
# Second Review
`,
    );
    const cached = await sessionRequest(session, { path: "/api/packets" });
    expect(packetsOf(cached).map((packet) => field(packet, "bundleId"))).toEqual(["notes:2026-12-23/demo"]);
    const cachedDecisions = await sessionRequest(session, { path: "/api/decisions" });
    expect(decisionsOf(cachedDecisions).some((decision) => field(decision, "decisionKey") === "second-choice")).toBe(false);

    const refreshed = await sessionRequest(session, { path: "/api/packets?refresh=1" });
    expect(packetsOf(refreshed).map((packet) => field(packet, "bundleId"))).toContain("notes:2026-12-23/second");
    writeFile(harnessDir, "notes/2026-12-23/third/goal-contract.md", "# Third Review\n");
    const decisions = await sessionRequest(session, { path: "/api/decisions?refresh=1" });
    expect(decisions.status).toBe(200);
    expect(Array.isArray(field(parseJson(decisions.body), "records"))).toBe(true);
  });

  test("refresh=1 rebuilds a locked target read when the bundle changes on disk", async () => {
    const harnessDir = makeHarness();
    const opened = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      watch: quietWatch,
    });
    const session = {
      view: opened.view,
      port: opened.port,
      cookie: opened.cookie,
      csrf: opened.csrf,
      html: opened.html,
      harnessDir,
    };
    const initial = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    expect(initial).toHaveLength(1);
    expect(field(initial[0], "pendingCount")).toBe(2);

    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/goal-contract.md",
      `---
revision: r2
prototype_path: prototypes/p2.html
prototype_revision: p2
decisions:
  - key: timeout-ux
    title: Timeout UX
    prompt: Pick one.
    options:
      - id: A
        label: Option A
        recommended: true
  - key: extra
    title: Extra
    prompt: Pick extra.
    options:
      - id: A
        label: Option A
        recommended: true
---
# Goal Contract
`,
    );
    const cached = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    expect(field(cached[0], "pendingCount")).toBe(2);
    const refreshed = packetsOf(await sessionRequest(session, { path: "/api/packets?refresh=1" }));
    expect(field(refreshed[0], "pendingCount")).toBe(3);
    const decisions = decisionsOf(await sessionRequest(session, { path: "/api/decisions?refresh=1" }));
    expect(decisions.some((decision) => field(decision, "decisionKey") === "extra")).toBe(true);
  });

  test("a watcher that fails to mount bypasses the packet catalog cache", async () => {
    const harnessDir = makeHarness();
    const opened = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      watch: () => {
        throw new Error("watch unavailable");
      },
    });
    const session = {
      view: opened.view,
      port: opened.port,
      cookie: opened.cookie,
      csrf: opened.csrf,
      html: opened.html,
      harnessDir,
    };
    const initial = await sessionRequest(session, { path: "/api/packets" });
    expect(packetsOf(initial).map((packet) => field(packet, "bundleId"))).toEqual(["notes:2026-12-23/demo"]);

    writeFile(harnessDir, "notes/2026-12-23/second/goal-contract.md", "# Second Review\n");
    const next = await sessionRequest(session, { path: "/api/packets" });
    expect(next.status).toBe(200);
    expect(packetsOf(next).map((packet) => field(packet, "bundleId"))).toContain("notes:2026-12-23/second");
  });
});

describe("POST /api/decisions", () => {
  const canonicalBody = {
    bundleId: "notes:2026-12-23/demo",
    decisionKey: "approve",
    targetRevision: "r2+p2",
    action: "approve",
  };

  test("appends the decision only to the selected bundle's owner-decisions.md and never touches store.db", async () => {
    const harnessDir = makeHarness();
    const storePath = writeFile(harnessDir, "store.db", "sentinel-store-bytes");
    const contractPath = join(harnessDir, "notes/2026-12-23/demo/goal-contract.md");
    const contractBefore = readFileSync(contractPath, "utf8");
    const session = await openSession({ harnessDir });

    const res = await postDecision(session, canonicalBody);
    expect(res.status).toBe(200);
    const body = parseJson(res.body);
    const receipt = field(body, "receipt");
    expect(typeof field(receipt, "decisionId")).toBe("string");
    expect(field(receipt, "receiptId")).toBe("OD-001");
    expect(field(receipt, "bundleId")).toBe("notes:2026-12-23/demo");
    expect(field(receipt, "decisionKey")).toBe("approve");
    expect(field(receipt, "action")).toBe("approve");
    expect(Array.isArray(field(body, "records"))).toBe(true);
    const records = field(body, "records");
    if (Array.isArray(records)) {
      expect(records.length).toBeGreaterThan(0);
      expect(field(records[0], "receiptId")).toBe("OD-001");
    }

    const logPath = join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    expect(existsSync(logPath)).toBe(true);
    const durable = readOwnerDecisions(join(harnessDir, "notes/2026-12-23/demo")).records;
    expect(durable).toHaveLength(1);
    expect(durable[0]).toMatchObject({
      receiptId: "OD-001",
      bundleId: "notes:2026-12-23/demo",
      decisionKey: "approve",
      action: "approve",
      decisionId: field(receipt, "decisionId"),
    });

    expect(readFileSync(storePath, "utf8")).toBe("sentinel-store-bytes");
    expect(readFileSync(contractPath, "utf8")).toBe(contractBefore);
    expect(existsSync(join(harnessDir, "iterations/owner-decisions.md"))).toBe(false);
    expect(existsSync(join(harnessDir, "evidence/owner-decisions.md"))).toBe(false);
  });

  test("requires JSON content type, matching CSRF header, exact same-origin Origin, and rejects Origin: null", async () => {
    const session = await openSession();
    const logPath = join(session.harnessDir, "notes/2026-12-23/demo/owner-decisions.md");

    const wrongType = await postDecision(session, canonicalBody, {
      headers: { "content-type": "text/plain" },
    });
    expect(wrongType.status).toBe(403);

    const forgedCsrf = await postDecision(session, canonicalBody, {
      headers: { "x-mstar-view-token": "forged-csrf" },
    });
    expect(forgedCsrf.status).toBe(403);

    const nullOrigin = await postDecision(session, canonicalBody, { headers: { origin: "null" } });
    expect(nullOrigin.status).toBe(403);

    const crossOrigin = await postDecision(session, canonicalBody, {
      headers: { origin: "http://evil.example" },
    });
    expect(crossOrigin.status).toBe(403);

    const missingOrigin = await postDecision(session, canonicalBody, { headers: { origin: "" } });
    expect(missingOrigin.status).toBe(403);

    for (const res of [wrongType, forgedCsrf, nullOrigin, crossOrigin, missingOrigin]) {
      const refusal = field(parseJson(res.body), "refusal");
      expect(field(refusal, "status")).toBe(403);
      expect(typeof field(refusal, "recovery")).toBe("string");
    }
    expect(existsSync(logPath)).toBe(false);
  });

  test("caps request bodies at 16KB", async () => {
    const session = await openSession();
    const oversized = {
      ...canonicalBody,
      note: "x".repeat(17_500),
    };
    const res = await postDecision(session, oversized);
    expect([403, 413]).toContain(res.status);
    const body = parseJson(res.body);
    expect(field(body, "refusal") ?? field(body, "error")).toBeDefined();
    const logPath = join(session.harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    expect(existsSync(logPath)).toBe(false);
  });

  test("closes an oversized streaming POST with 413 without waiting for the client to end the body", async () => {
    const session = await openSession();
    const result = Promise.withResolvers<{ status: number; body: string }>();
    const closed = Promise.withResolvers<void>();
    const req = http.request(
      {
        host: "127.0.0.1",
        port: session.port,
        method: "POST",
        path: "/api/decisions",
        headers: {
          host: `127.0.0.1:${session.port}`,
          cookie: session.cookie,
          "content-type": "application/json",
          "x-mstar-view-token": session.csrf,
          origin: `http://127.0.0.1:${session.port}`,
          "transfer-encoding": "chunked",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          result.resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
        res.on("close", () => closed.resolve());
      },
    );
    req.on("error", () => result.resolve({ status: 0, body: "" }));
    req.write(Buffer.alloc(17_500, "x"));
    try {
      const res = await result.promise;
      expect(res.status).toBe(413);
      const refusal = field(JSON.parse(res.body), "refusal");
      expect(field(refusal, "code")).toBe("view.body-too-large");
      expect(typeof field(refusal, "recovery")).toBe("string");
      await closed.promise;
    } finally {
      req.destroy();
    }
  });

  test("refuses an unknown bundle or stale decision server-side", async () => {
    const session = await openSession();
    const unknownBundle = await postDecision(session, { ...canonicalBody, bundleId: "notes:2026-12-23/missing" });
    expect(unknownBundle.status).toBe(403);

    const staleRevision = await postDecision(session, { ...canonicalBody, targetRevision: "r1+p1" });
    expect(staleRevision.status).toBe(403);

    const logPath = join(session.harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    expect(existsSync(logPath)).toBe(false);
  });

  test("refuses iteration bundles with a structured 403 before reading or writing receipts", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "iterations/iter-1/direction-lock.md", "# Direction Lock\n");
    const session = await openSession({ harnessDir });
    const res = await postDecision(session, {
      bundleId: "iterations:iter-1",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });
    expect(res.status).toBe(403);
    const refusal = field(parseJson(res.body), "refusal");
    expect(field(refusal, "status")).toBe(403);
    expect(field(refusal, "code")).toBe("view.iterations-read-only");
    const recovery = String(field(refusal, "recovery"));
    expect(recovery).toContain("notes");
    expect(recovery).toContain("evidence");
    expect(existsSync(join(harnessDir, "iterations/iter-1/owner-decisions.md"))).toBe(false);
  });

  test("refuses standalone dated notes as browse-only without writing date-directory receipts", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");
    const session = await openSession({ harnessDir });
    const res = await postDecision(session, {
      bundleId: "notes:2026-12-23/standalone-note.md",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
    });
    expect(res.status).toBe(403);
    const refusal = field(parseJson(res.body), "refusal");
    expect(field(refusal, "status")).toBe(403);
    expect(field(refusal, "code")).toBe("view.standalone-browse-only");
    const recovery = String(field(refusal, "recovery"));
    expect(recovery).toContain("bundle");
    expect(recovery).toContain("notes");
    expect(recovery).toContain("evidence");
    expect(existsSync(join(harnessDir, "notes/2026-12-23/owner-decisions.md"))).toBe(false);
  });

  test("returns structured 403 in read-only mode and writes nothing", async () => {
    const session = await openSession({ readOnly: true });
    const res = await postDecision(session, canonicalBody);
    expect(res.status).toBe(403);
    const refusal = field(parseJson(res.body), "refusal");
    expect(field(refusal, "status")).toBe(403);
    expect(typeof field(refusal, "code")).toBe("string");
    expect(typeof field(refusal, "recovery")).toBe("string");
    const logPath = join(session.harnessDir, "notes/2026-12-23/demo/owner-decisions.md");
    expect(existsSync(logPath)).toBe(false);
  });
});

describe("sandbox capability routing", () => {
  test("serves a prototype with hardened CSP and refuses cross-capability escape", async () => {
    const session = await openSession();
    const host = `127.0.0.1:${session.port}`;
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    if (packets.length === 0) throw new Error("expected packets");
    const capability = prototypeCapability(packets[0]);

    const served = await request(session.port, { path: `/sandbox/${capability}/p2.html`, headers: { host } });
    expect(served.status).toBe(200);
    const csp = served.headers["content-security-policy"];
    expect(typeof csp).toBe("string");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("allow-same-origin");
    expect(served.headers["set-cookie"]).toBeUndefined();

    const traversal = await request(session.port, {
      path: `/sandbox/${capability}/..%2F..%2F2026-12-23%2Fdemo%2Fgoal-contract.md`,
      headers: { host },
    });
    expect(traversal.status).toBe(403);

    const unknownCap = await request(session.port, { path: "/sandbox/not-a-real-capability/p2.html", headers: { host } });
    expect(unknownCap.status).toBe(403);

    const crossCap = await request(session.port, { path: `/sandbox/${capability}/../other/p2.html`, headers: { host } });
    expect(crossCap.status).toBe(403);
  });

  test("serves visual-compare report files and their packet-relative assets from the sandbox capability", async () => {
    const harnessDir = makeHarnessDir("mstar-view-server-report-", cleanup);
    writeFile(harnessDir, "evidence/ev-visual/digest.md", "# Digest\n");
    writeFile(
      harnessDir,
      "evidence/ev-visual/visual-compare/index.html",
      '<!doctype html><html><body><img src="../prototype/att-001/captures/p1.png" alt="prototype"></body></html>\n',
    );
    writeFile(
      harnessDir,
      "evidence/ev-visual/cp-2/cp2-a4/visual-compare/index.html",
      '<!doctype html><html><body><img src="../../../prototype/att-001/captures/p1.png" alt="prototype"></body></html>\n',
    );
    writeFile(harnessDir, "evidence/ev-visual/prototype/att-001/captures/p1.png", "fake-png");
    const session = await openSession({ harnessDir });
    const host = `127.0.0.1:${session.port}`;
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    const evidencePacket = packets.find((packet) => field(packet, "bundleId") === "evidence:ev-visual");
    if (!evidencePacket) throw new Error("expected evidence packet");
    const files = field(evidencePacket, "files");
    if (!Array.isArray(files)) throw new Error("expected files array");
    const report = files.find(
      (file) => field(file, "kind") === "report" && field(file, "relPath") === "ev-visual/visual-compare/index.html",
    );
    if (!report) throw new Error("expected visual-compare report file");
    const capability = field(report, "sandboxCapability");
    expect(typeof capability).toBe("string");
    if (typeof capability !== "string") throw new Error("expected report capability");

    const served = await request(session.port, {
      path: `/sandbox/${capability}/visual-compare/index.html`,
      headers: { host },
    });
    expect(served.status).toBe(200);
    expect(served.body).toContain("prototype/att-001/captures/p1.png");

    const nested = await request(session.port, {
      path: `/sandbox/${capability}/cp-2/cp2-a4/visual-compare/index.html`,
      headers: { host },
    });
    expect(nested.status).toBe(200);

    const asset = await request(session.port, {
      path: `/sandbox/${capability}/prototype/att-001/captures/p1.png`,
      headers: { host },
    });
    expect(asset.status).toBe(200);
    expect(asset.headers["content-type"]).toBe("image/png");

    const markdown = await request(session.port, {
      path: `/sandbox/${capability}/digest.md`,
      headers: { host },
    });
    expect(markdown.status).toBe(403);
  });

  test("serves a self-contained inline prototype under the hardened CSP", async () => {
    const session = await openSession({ inline: true });
    const host = `127.0.0.1:${session.port}`;
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    if (packets.length === 0) throw new Error("expected packets");
    const inlineCapability = prototypeCapability(packets[0], "inline.html");
    expect(inlineCapability).toBe(prototypeCapability(packets[0], "p2.html"));
    const served = await request(session.port, { path: `/sandbox/${inlineCapability}/inline.html`, headers: { host } });
    expect(served.status).toBe(200);
    expect(served.body).toContain("Inline local");
    const csp = served.headers["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("allow-same-origin");
  });
});

describe("deeplinks and full-route target isolation", () => {
  test("returns canonical deeplink URL, preserves non-token query params on 302, redirects / to /p/..., and serves workbench shell", async () => {
    const harnessDir = makeHarness();
    const view = await startView({
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes/2026-12-23/demo/prototypes/p2.html",
    });
    running.push(view);
    const host = `127.0.0.1:${view.port}`;
    const parsed = new URL(view.url);
    expect(parsed.pathname).toBe("/p/notes/2026-12-23/demo");
    expect(parsed.searchParams.get("file")).toBe("prototypes/p2.html");
    const token = parsed.searchParams.get("token");
    expect(token && token.length).toBeGreaterThan(16);

    const deeplinkBadToken = await request(view.port, {
      path: "/p/notes/2026-12-23/demo?token=wrong&decision=timeout-ux",
      headers: { host },
    });
    expect(deeplinkBadToken.status).toBe(403);
    expect(field(field(parseJson(deeplinkBadToken.body), "refusal"), "code")).toBe("view.invalid-token");

    const deeplinkExchange = await request(view.port, {
      path: `/p/notes/2026-12-23/demo?token=${encodeURIComponent(token!)}&file=2026-12-23%2Fdemo%2Fgoal-contract.md&decision=timeout-ux&scope=pending`,
      headers: { host },
    });
    expect(deeplinkExchange.status).toBe(302);
    const loc1 = new URL(String(deeplinkExchange.headers.location), `http://${host}`);
    expect(loc1.pathname).toBe("/p/notes/2026-12-23/demo");
    expect(loc1.searchParams.has("token")).toBe(false);
    expect(loc1.searchParams.get("file")).toBe("2026-12-23/demo/goal-contract.md");
    expect(loc1.searchParams.get("decision")).toBe("timeout-ux");
    expect(loc1.searchParams.get("scope")).toBe("pending");
    const cookie = cookieFor(deeplinkExchange.headers["set-cookie"]);

    const shell = await request(view.port, {
      path: "/p/notes/2026-12-23/demo",
      headers: { host, cookie },
    });
    expect(shell.status).toBe(200);
    expect(shell.headers["content-type"]).toContain("text/html");
    expect(String(shell.headers["content-security-policy"])).toContain("default-src 'none'");

    const rootNoAuth = await request(view.port, { path: "/", headers: { host } });
    expect(rootNoAuth.status).toBe(403);

    const rootRedirect = await request(view.port, {
      path: "/?decision=timeout-ux",
      headers: { host, cookie },
    });
    expect(rootRedirect.status).toBe(302);
    const loc2 = new URL(String(rootRedirect.headers.location), `http://${host}`);
    expect(loc2.pathname).toBe("/p/notes/2026-12-23/demo");
    expect(loc2.searchParams.get("file")).toBe("prototypes/p2.html");
    expect(loc2.searchParams.get("decision")).toBe("timeout-ux");

    const rootTokenRedirect = await request(view.port, {
      path: `/?token=${encodeURIComponent(token!)}&decision=approve`,
      headers: { host },
    });
    expect(rootTokenRedirect.status).toBe(302);
    const loc3 = new URL(String(rootTokenRedirect.headers.location), `http://${host}`);
    expect(loc3.pathname).toBe("/p/notes/2026-12-23/demo");
    expect(loc3.searchParams.has("token")).toBe(false);
    expect(loc3.searchParams.get("file")).toBe("prototypes/p2.html");
    expect(loc3.searchParams.get("decision")).toBe("approve");

    const invalidDeeplink = await request(view.port, {
      path: "/p/invalid/2026-12-23/demo",
      headers: { host, cookie },
    });
    expect(invalidDeeplink.status).toBe(403);
    const traversalDeeplink = await request(view.port, {
      path: "/p/notes/2026-12-23/..%2Fother",
      headers: { host, cookie },
    });
    expect(traversalDeeplink.status).toBe(403);
  });

  test("enforces strict target isolation across all 6 routes and reports scope in /api/packets", async () => {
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
---
# Other Packet
`,
    );
    writeFile(harnessDir, "notes/2026-12-23/other/prototypes/other.html", "<!doctype html><html><body>other</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/other/shot.png", "png-other");
    writeFile(harnessDir, "notes/2026-12-23/demo/shot.png", "png-demo");
    appendOwnerDecision(join(harnessDir, "notes/2026-12-23/other"), {
      bundleId: "notes:2026-12-23/other",
      decisionKey: "other-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });

    const full = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    const otherPacket = packetsOf(await sessionRequest(full, { path: "/api/packets" })).find(
      (p) => field(p, "bundleId") === "notes:2026-12-23/other",
    );
    expect(otherPacket).toBeDefined();

    const target = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      file: "goal-contract.md",
    });
    const host = `127.0.0.1:${target.port}`;

    const packetsRes = await sessionRequest(target, { path: "/api/packets" });
    expect(packetsRes.status).toBe(200);
    const packetsBody = parseJson(packetsRes.body);
    expect(field(packetsBody, "scope")).toEqual({
      mode: "target",
      bundleId: "notes:2026-12-23/demo",
      file: "2026-12-23/demo/goal-contract.md",
    });
    const scopedPackets = field(packetsBody, "packets") as unknown[];
    expect(scopedPackets).toHaveLength(1);
    expect(field(scopedPackets[0], "bundleId")).toBe("notes:2026-12-23/demo");

    const decisionsRes = await sessionRequest(target, { path: "/api/decisions" });
    expect(decisionsRes.status).toBe(200);
    const decisionsBody = parseJson(decisionsRes.body);
    for (const key of ["decisions", "allDecisions", "records"] as const) {
      const list = field(decisionsBody, key) as unknown[];
      expect(list.every((entry) => field(entry, "bundleId") === "notes:2026-12-23/demo")).toBe(true);
    }

    const postOther = await postDecision(target, {
      bundleId: "notes:2026-12-23/other",
      decisionKey: "other-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    expect(postOther.status).toBe(403);
    const postRefusal = field(parseJson(postOther.body), "refusal");
    expect(field(postRefusal, "code")).toBe("view.target-out-of-scope");
    expect(String(field(postRefusal, "recovery"))).toContain("--target");

    const ownDoc = await sessionRequest(target, {
      path: "/api/document?root=notes&relPath=2026-12-23%2Fdemo%2Fgoal-contract.md",
    });
    expect(ownDoc.status).toBe(200);

    const otherDoc = await sessionRequest(target, {
      path: "/api/document?root=notes&relPath=2026-12-23%2Fother%2Fgoal-contract.md",
    });
    expect(otherDoc.status).toBe(403);
    const docRefusal = field(parseJson(otherDoc.body), "refusal");
    expect(field(docRefusal, "code")).toBe("view.target-out-of-scope");
    expect(String(field(docRefusal, "recovery"))).toContain("--target");

    const otherRootDoc = await sessionRequest(target, {
      path: "/api/document?root=evidence&relPath=ev-1%2Freport.md",
    });
    expect(otherRootDoc.status).toBe(403);
    expect(field(field(parseJson(otherRootDoc.body), "refusal"), "code")).toBe("view.target-out-of-scope");

    const ownAsset = await sessionRequest(target, { path: "/view/notes/2026-12-23/demo/shot.png" });
    expect(ownAsset.status).toBe(200);

    const otherAsset = await sessionRequest(target, { path: "/view/notes/2026-12-23/other/shot.png" });
    expect(otherAsset.status).toBe(403);
    const assetRefusal = field(parseJson(otherAsset.body), "refusal");
    expect(field(assetRefusal, "code")).toBe("view.target-out-of-scope");
    expect(String(field(assetRefusal, "recovery"))).toContain("--target");

    const ownCap = prototypeCapability(scopedPackets[0]);
    const ownSandbox = await request(target.port, { path: `/sandbox/${ownCap}/p2.html`, headers: { host } });
    expect(ownSandbox.status).toBe(200);

    const otherCapFromFull = prototypeCapability(otherPacket, "other.html");
    const foreignSandbox = await request(target.port, {
      path: `/sandbox/${otherCapFromFull}/other.html`,
      headers: { host },
    });
    expect(foreignSandbox.status).toBe(403);
  });

  test("rejects out-of-scope /p/ deeplinks before issuing cookies, dirty target paths without side channels, duplicate tokens, and control chars", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/other/goal-contract.md", "# Other\n");
    writeFile(harnessDir, "notes/2026-12-23/other/.env", "SECRET=1\n");
    writeFile(harnessDir, "notes/2026-12-23/other/manifest.json", "{\"secret\":true}\n");
    writeFile(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");

    const target = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      file: "prototypes/p2.html",
    });
    const host = `127.0.0.1:${target.port}`;
    const parsed = new URL(target.view.url);
    const token = target.token;

    expect(parsed.searchParams.get("file")).toBe("prototypes/p2.html");

    const otherDeeplink = await request(target.port, {
      path: `/p/notes/2026-12-23/other?token=${encodeURIComponent(token)}`,
      headers: { host },
    });
    expect(otherDeeplink.status).toBe(403);
    expect(field(field(parseJson(otherDeeplink.body), "refusal"), "code")).toBe("view.target-out-of-scope");
    expect(otherDeeplink.headers["set-cookie"]).toBeUndefined();

    const dupTokenRoot = await request(target.port, {
      path: `/?token=${encodeURIComponent(token)}&token=extra`,
      headers: { host },
    });
    expect(dupTokenRoot.status).toBe(403);
    expect(field(field(parseJson(dupTokenRoot.body), "refusal"), "code")).toBe("view.invalid-token");

    const dupTokenDeeplink = await request(target.port, {
      path: `/p/notes/2026-12-23/demo?token=${encodeURIComponent(token)}&token=extra`,
      headers: { host },
    });
    expect(dupTokenDeeplink.status).toBe(403);
    expect(field(field(parseJson(dupTokenDeeplink.body), "refusal"), "code")).toBe("view.invalid-token");

    const ctrlDeeplink = await request(target.port, {
      path: "/p/notes/2026-12-23/demo%0a",
      headers: { host },
    });
    expect(ctrlDeeplink.status).toBe(403);
    expect(field(field(parseJson(ctrlDeeplink.body), "refusal"), "code")).toBe("view.out-of-root");

    for (const badDocQuery of [
      "root=notes&relPath=2026-12-23%2Fdemo%2F..%2Fother%2Fgoal-contract.md",
      "root=notes&relPath=2026-12-23%2Fother%2F.env",
      "root=notes&relPath=2026-12-23%2Fother%2Fmanifest.json",
      "root=notes&relPath=2026-12-23%2Fother%2Fmissing.md",
      "root=unknown&relPath=2026-12-23%2Fdemo%2Fgoal-contract.md",
      "root=notes&relPath=2026-12-23%2Fdemo%5Cgoal-contract.md",
      "root=notes&relPath=2026-12-23%2Fdemo%0a%2Fgoal-contract.md",
    ]) {
      const res = await sessionRequest(target, { path: `/api/document?${badDocQuery}` });
      expect(res.status, badDocQuery).toBe(403);
      expect(field(field(parseJson(res.body), "refusal"), "code"), badDocQuery).toBe("view.target-out-of-scope");
    }

    for (const badAssetPath of [
      "/view/notes/2026-12-23/demo/%2e%2e/other/shot.png",
      "/view/notes/2026-12-23/other/.env",
      "/view/notes/2026-12-23/other/manifest.json",
      "/view/notes/2026-12-23/other/missing.png",
      "/view/unknown/2026-12-23/demo/shot.png",
      "/view/notes/2026-12-23/demo/%ZZ",
      "/view/notes",
    ]) {
      const res = await sessionRequest(target, { path: badAssetPath });
      expect(res.status, badAssetPath).toBe(403);
      expect(field(field(parseJson(res.body), "refusal"), "code"), badAssetPath).toBe("view.target-out-of-scope");
    }

    const standaloneView = await startView({
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: ".mstar/notes/2026-12-23/standalone-note.md",
    });
    running.push(standaloneView);
    const standaloneUrl = new URL(standaloneView.url);
    expect(standaloneUrl.pathname).toBe("/p/notes/2026-12-23/standalone-note.md");
    expect(standaloneUrl.searchParams.get("file")).toBe("standalone-note.md");
  });

  test("does not fall back to fuzzy substring matching when a locked target disappears", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/other/goal-contract.md", "# Contains notes:2026-12-23/demo in title\n");
    const target = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
    });

    rmSync(join(harnessDir, "notes/2026-12-23/demo"), { recursive: true, force: true });
    await sleep(250);

    const packetsRes = await sessionRequest(target, { path: "/api/packets" });
    expect(packetsRes.status).toBe(404);
    expect(field(field(parseJson(packetsRes.body), "refusal"), "code")).toBe("view.target-not-found");

    const decisionsRes = await sessionRequest(target, { path: "/api/decisions" });
    expect(decisionsRes.status).toBe(404);
    expect(field(field(parseJson(decisionsRes.body), "refusal"), "code")).toBe("view.target-not-found");
  });
});

describe("language preference resolution", () => {
  async function exchangeShell(view: RunningView): Promise<string> {
    const parsed = new URL(view.url);
    const host = `127.0.0.1:${view.port}`;
    const exchange = await request(view.port, {
      path: `${parsed.pathname}${parsed.search}`,
      headers: { host },
    });
    expect([302, 303]).toContain(exchange.status);
    const cookie = cookieFor(exchange.headers["set-cookie"]);
    const shell = await request(view.port, { path: "/", headers: { host, cookie } });
    expect(shell.status).toBe(200);
    return shell.body;
  }

  function makeUserHome(processLang?: string): string {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-home-")));
    cleanup.push(home);
    if (processLang !== undefined) {
      writeFile(home, ".mstar/config.ini", `[language]\nprocess=${processLang}\n`);
    }
    return home;
  }

  test("resolves lang=auto from temp global config.ini to zh", async () => {
    const harnessDir = makeHarness();
    const userHome = makeUserHome("zh");
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "auto", userHome, env: {} });
    running.push(view);
    const html = await exchangeShell(view);
    expect(html).toContain('data-ms-lang="zh"');
    expect(html).toContain('lang="zh-CN"');
  });

  test("lets project config.ini override global config.ini for lang=auto", async () => {
    const harnessDir = makeHarness();
    const userHome = makeUserHome("zh");
    writeFile(harnessDir, "config.ini", "[language]\nprocess=en\n");
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "auto", userHome, env: {} });
    running.push(view);
    const html = await exchangeShell(view);
    expect(html).toContain('data-ms-lang="en"');
    expect(html).toContain('lang="en"');
  });

  test("keeps explicit lang authoritative over global config.ini", async () => {
    const harnessDir = makeHarness();
    const zhHome = makeUserHome("zh");
    const enView = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en", userHome: zhHome, env: {} });
    running.push(enView);
    const enHtml = await exchangeShell(enView);
    expect(enHtml).toContain('data-ms-lang="en"');
    expect(enHtml).toContain('lang="en"');

    const enHome = makeUserHome("en");
    const zhView = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "zh", userHome: enHome, env: {} });
    running.push(zhView);
    const zhHtml = await exchangeShell(zhView);
    expect(zhHtml).toContain('data-ms-lang="zh"');
    expect(zhHtml).toContain('lang="zh-CN"');
  });

  test("keeps data-ms-lang=auto when no language config exists", async () => {
    const harnessDir = makeHarness();
    const userHome = makeUserHome();
    const view = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "auto", userHome, env: {} });
    running.push(view);
    const html = await exchangeShell(view);
    expect(html).toContain('data-ms-lang="auto"');
  });

  test("starts with explicit lang=en|zh even when .mstarc has invalid [language], while auto still rejects", async () => {
    const harnessDir = makeHarness();
    const userHome = makeUserHome();
    writeFileSync(join(dirname(harnessDir), ".mstarc"), "[language]\nprocess=invalid\n", "utf8");

    const enView = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en", userHome, env: {} });
    running.push(enView);
    expect(await exchangeShell(enView)).toContain('data-ms-lang="en"');

    const zhView = await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "zh", userHome, env: {} });
    running.push(zhView);
    expect(await exchangeShell(zhView)).toContain('data-ms-lang="zh"');

    await expect(
      startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "auto", userHome, env: {} }),
    ).rejects.toBeInstanceOf(LanguageConfigError);
    expect(() => resolveLanguagePreferences({ harnessDir, userHome, env: {} })).toThrow(LanguageConfigError);
  });
});

describe("shutdown", () => {
  test("close() is idempotent and stops accepting new connections", async () => {
    const session = await openSession();
    await session.view.close();
    await session.view.close();

    let refused = false;
    try {
      await request(session.port, {
        path: "/",
        headers: { host: `127.0.0.1:${session.port}`, cookie: session.cookie },
      });
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });
});

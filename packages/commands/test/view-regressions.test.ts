import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendOwnerDecision, readOwnerDecisions } from "@mstar-harness/engine/view";
import { parseTrustProxy } from "../src/view/security";
import { startView, type RunningView } from "../src/view/server";
import {
  field,
  makeHarnessDir,
  openSse,
  openViewSession,
  postDecision,
  request,
  sessionRequest,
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

const DEMO_DIR = "notes/2026-12-23/demo";
const DEMO = "notes:2026-12-23/demo";

function makeHarness(options: { prototypes?: boolean } = {}): string {
  const harnessDir = makeHarnessDir("mstar-view-regressions-", cleanup);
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

type Session = ViewSession;

async function openSession(
  harnessDir: string,
  options: { lang?: "auto" | "zh" | "en"; target?: string; trustProxy?: string } = {},
): Promise<Session> {
  const parsedTrustProxy = options.trustProxy === undefined ? undefined : parseTrustProxy(options.trustProxy);
  if (parsedTrustProxy !== undefined && !parsedTrustProxy.ok) throw new Error(parsedTrustProxy.message);
  return openViewSession(running, {
    harnessDir,
    port: 0,
    bind: "127.0.0.1",
    lang: options.lang ?? "en",
    ...(options.target !== undefined ? { target: options.target } : {}),
    ...(parsedTrustProxy?.ok === true ? { trustProxy: parsedTrustProxy.value } : {}),
  });
}

function demoDecision(decisionKey: string, action: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { bundleId: DEMO, decisionKey, targetRevision: "r2+p2", action, ...extra };
}

function bodyOf(res: RawResponse): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}

function receiptOf(res: RawResponse): Record<string, unknown> {
  return field(bodyOf(res), "receipt") as Record<string, unknown>;
}

function decide(
  session: Session,
  decisionKey: string,
  action: string,
  extra: Record<string, unknown> = {},
  overrides: { headers?: Record<string, string> } = {},
): Promise<RawResponse> {
  return postDecision(session, demoDecision(decisionKey, action, extra), overrides);
}

function packetsOf(res: RawResponse): unknown[] {
  const packets = field(JSON.parse(res.body), "packets");
  if (!Array.isArray(packets)) throw new Error("expected packets");
  return packets;
}

function decisionsOf(res: RawResponse): unknown[] {
  const decisions = field(JSON.parse(res.body), "decisions");
  if (!Array.isArray(decisions)) throw new Error("expected decisions");
  return decisions;
}

describe("R1: sandbox never serves raw JSON", () => {
  test("refuses lowercase and uppercase .json prototype siblings while serving the prototype", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/data.json", "{\"secret\":true}\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/UPPER.JSON", "{\"secret\":\"upper\"}\n");
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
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
    const bundleDir = join(harnessDir, DEMO_DIR);
    const session = await openSession(harnessDir);
    const approve = await decide(session, "approve", "approve");
    expect(approve.status).toBe(200);
    const approveId = field(receiptOf(approve), "decisionId");
    if (typeof approveId !== "string") throw new Error("expected approve receipt id");
    const before = readOwnerDecisions(bundleDir).records;

    const res = await decide(session, "timeout-ux", "select", { selectedOption: "A", supersedesDecisionId: approveId });
    expect(res.status).toBe(403);
    expect(field(bodyOf(res), "refusal")).toBeDefined();
    expect(readOwnerDecisions(bundleDir).records).toEqual(before);
  });

  test("refuses superseding an inactive historical receipt without changing history", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, DEMO_DIR);
    const first = appendOwnerDecision(bundleDir, {
      bundleId: DEMO,
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
    });
    const second = appendOwnerDecision(bundleDir, {
      bundleId: DEMO,
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
      supersedes: first.decisionId,
    });
    expect(existsSync(join(bundleDir, "owner-decisions.md"))).toBe(true);
    const session = await openSession(harnessDir);
    const before = readOwnerDecisions(bundleDir).records;

    for (const staleId of [first.decisionId, second.decisionId]) {
      const res = await decide(session, "timeout-ux", "select", { selectedOption: "A", supersedesDecisionId: staleId });
      expect(res.status).toBe(403);
      expect(field(bodyOf(res), "refusal")).toBeDefined();
    }
    expect(readOwnerDecisions(bundleDir).records).toEqual(before);
  });
});

describe("R3: server injects requested locale mode", () => {
  test("emits data-ms-lang for en, zh, and auto sessions", async () => {
    const harnessDir = makeHarness();
    for (const mode of ["en", "zh", "auto"] as const) {
      const session = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: mode, userHome: harnessDir });
      expect(session.shell.status).toBe(200);
      expect(session.html).toContain(`data-ms-lang="${mode}"`);
    }
  });
});

describe("R5: packet DTOs omit absolute bundleDir", () => {
  test("GET /api/packets has no bundleDir while root-relative files remain", async () => {
    const session = await openSession(makeHarness());
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    const packet = packetsOf(res)[0];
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
    const bundleDir = join(harnessDir, DEMO_DIR);
    const session = await openSession(harnessDir);
    const approve = await decide(session, "approve", "approve");
    expect(approve.status).toBe(200);
    const approveReceipt = receiptOf(approve);
    expect(field(approveReceipt, "receiptId")).toBe("OD-001");
    const approveId = field(approveReceipt, "decisionId");
    if (typeof approveId !== "string") throw new Error("expected approve receipt id");

    const revise = await decide(session, "approve", "request-changes", { supersedesDecisionId: approveId });
    expect(revise.status).toBe(200);
    const reviseBody = bodyOf(revise);
    const receipt = field(reviseBody, "receipt");
    expect(field(receipt, "action")).toBe("request-changes");
    expect(field(receipt, "supersedes")).toBe(approveId);
    expect(field(receipt, "receiptId")).toBe("OD-002");
    expect(typeof field(receipt, "decisionId")).toBe("string");
    expect(field(receipt, "decisionId")).not.toBe(approveId);
    const durable = readOwnerDecisions(bundleDir).records;
    expect(durable).toHaveLength(2);
    expect(durable[0]).toMatchObject({ receiptId: "OD-001", decisionId: approveId, action: "approve" });
    expect(durable[1]).toMatchObject({ receiptId: "OD-002", action: "request-changes", supersedes: approveId });
    expect(durable.map((record) => record.decisionId)).toEqual([approveId, field(receipt, "decisionId")]);
    const records = field(reviseBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
    expect(records.map((record) => field(record, "receiptId"))).toEqual(["OD-001", "OD-002"]);

    const decisionsRes = await sessionRequest(session, { path: "/api/decisions" });
    const pending = decisionsOf(decisionsRes);
    expect(pending.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
  });

  test("requires the superseded receipt to be the latest active same-key record", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, DEMO_DIR);
    const first = appendOwnerDecision(bundleDir, {
      bundleId: DEMO,
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
    });
    const second = appendOwnerDecision(bundleDir, {
      bundleId: DEMO,
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "approve",
    });
    const session = await openSession(harnessDir);
    const before = readOwnerDecisions(bundleDir).records;

    const supersededEarlier = await decide(session, "approve", "approve", { supersedesDecisionId: first.decisionId });
    expect(supersededEarlier.status).toBe(403);
    expect(field(bodyOf(supersededEarlier), "refusal")).toBeDefined();
    expect(readOwnerDecisions(bundleDir).records).toEqual(before);

    const latest = await decide(session, "approve", "approve", { supersedesDecisionId: second.decisionId });
    expect(latest.status).toBe(200);
    const latestReceipt = receiptOf(latest);
    expect(field(latestReceipt, "supersedes")).toBe(second.decisionId);
    expect(field(latestReceipt, "receiptId")).toBe("OD-003");
  });

  test("refuses superseding a newer active receipt", async () => {
    const harnessDir = makeHarness();
    const bundleDir = join(harnessDir, DEMO_DIR);
    const newer = appendOwnerDecision(bundleDir, {
      bundleId: DEMO,
      decisionKey: "approve",
      targetRevision: "r3+p3",
      action: "approve",
    });
    const session = await openSession(harnessDir);
    const before = readOwnerDecisions(bundleDir).records;

    const res = await decide(session, "approve", "approve", { supersedesDecisionId: newer.decisionId });
    expect(res.status).toBe(403);
    expect(field(bodyOf(res), "refusal")).toBeDefined();
    expect(readOwnerDecisions(bundleDir).records).toEqual(before);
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
    const otherBefore = readOwnerDecisions(otherDir).records;
    const session = await openSession(harnessDir, { target: DEMO });

    const outside = await decide(session, "other-choice", "select", {
      bundleId: "notes:2026-12-23/other",
      targetRevision: "r1",
      selectedOption: "B",
    });
    expect(outside.status).toBe(403);
    const refusal = field(bodyOf(outside), "refusal");
    expect(field(refusal, "code")).toBe("view.target-out-of-scope");
    expect(readOwnerDecisions(otherDir).records).toEqual(otherBefore);

    const inside = await decide(session, "approve", "approve");
    expect(inside.status).toBe(200);
    const body = bodyOf(inside);
    const receipt = field(body, "receipt");
    expect(field(receipt, "bundleId")).toBe(DEMO);
    const records = field(body, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((record) => field(record, "bundleId") === DEMO)).toBe(true);
  });
});

describe("R10: trust-proxy ports and default-port Origin normalization", () => {
  test("refuses loopback self-signed Host and X-Forwarded-Host without a matching allowlist entry", async () => {
    const session = await openSession(makeHarness());
    const forged = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
      headers: {
        host: "evil.example:8443",
        "x-forwarded-host": "evil.example:8443",
        "x-forwarded-proto": "https",
        origin: "https://evil.example:8443",
      },
    });
    expect(forged.status).toBe(403);
    expect(field(field(bodyOf(forged), "refusal"), "code")).toBe("view.host-refused");

    const spoofedOrigin = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
      headers: {
        host: `127.0.0.1:${session.port}`,
        "x-forwarded-host": "review.tailnet.ts.net:8443",
        "x-forwarded-proto": "https",
        origin: "https://review.tailnet.ts.net:8443",
      },
    });
    expect(spoofedOrigin.status).toBe(403);
    expect(field(field(bodyOf(spoofedOrigin), "refusal"), "code")).toBe("view.origin-mismatch");
  });

  test("accepts explicit forwarded ports and a default :443 Origin without a port", async () => {
    const session = await openSession(makeHarness(), { trustProxy: "review.tailnet.ts.net:8443, review.tailnet.ts.net:443" });
    const forwardedPort = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
      headers: {
        host: "review.tailnet.ts.net:8443",
        "x-forwarded-host": "review.tailnet.ts.net:8443",
        "x-forwarded-proto": "https",
        origin: "https://review.tailnet.ts.net:8443",
      },
    });
    expect(forwardedPort.status).toBe(200);

    const defaultPort = await decide(session, "approve", "approve", {}, {
      headers: {
        host: "review.tailnet.ts.net:443",
        "x-forwarded-host": "review.tailnet.ts.net:443",
        "x-forwarded-proto": "https",
        origin: "https://review.tailnet.ts.net",
      },
    });
    expect(defaultPort.status).toBe(200);
  });

  test("forwarded scheme selects between matching http and https entries without a forwarded port", async () => {
    for (const trustProxy of [
      "http://review.example.com,https://review.example.com",
      "https://review.example.com,http://review.example.com",
    ]) {
      const session = await openSession(makeHarness(), { trustProxy });
      const secure = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
        headers: {
          host: `127.0.0.1:${session.port}`,
          "x-forwarded-host": "review.example.com",
          "x-forwarded-proto": "https",
          origin: "https://review.example.com",
        },
      });
      expect(secure.status, trustProxy).toBe(200);
      const insecure = await decide(session, "approve", "approve", {}, {
        headers: {
          host: `127.0.0.1:${session.port}`,
          "x-forwarded-host": "review.example.com",
          "x-forwarded-proto": "http",
          origin: "http://review.example.com",
        },
      });
      expect(insecure.status, trustProxy).toBe(200);
    }
  });

  test("a sole configured scheme stays authoritative over a conflicting forwarded scheme", async () => {
    const session = await openSession(makeHarness(), { trustProxy: "https://review.example.com" });
    const matched = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
      headers: {
        host: `127.0.0.1:${session.port}`,
        "x-forwarded-host": "review.example.com",
        "x-forwarded-proto": "http",
        origin: "https://review.example.com",
      },
    });
    expect(matched.status).toBe(200);
    const mismatched = await decide(session, "approve", "approve", {}, {
      headers: {
        host: `127.0.0.1:${session.port}`,
        "x-forwarded-host": "review.example.com",
        "x-forwarded-proto": "http",
        origin: "http://review.example.com",
      },
    });
    expect(mismatched.status).toBe(403);
    expect(field(field(bodyOf(mismatched), "refusal"), "code")).toBe("view.origin-mismatch");
  });

  test("scheme-specific proxy entries outrank bare hosts regardless of allowlist input order", async () => {
    for (const trustProxy of [
      "review.example.com,https://review.example.com",
      "https://review.example.com,review.example.com",
    ]) {
      const session = await openSession(makeHarness(), { trustProxy });
      const headers = {
        host: `127.0.0.1:${session.port}`,
        "x-forwarded-host": "review.example.com:443",
        "x-forwarded-proto": "http",
      };
      const secureOrigin = await decide(session, "timeout-ux", "select", { selectedOption: "A" }, {
        headers: { ...headers, origin: "https://review.example.com" },
      });
      expect(secureOrigin.status, trustProxy).toBe(200);
      const insecureOrigin = await decide(session, "approve", "approve", {}, {
        headers: { ...headers, origin: "http://review.example.com" },
      });
      expect(insecureOrigin.status, trustProxy).toBe(403);
      expect(field(field(bodyOf(insecureOrigin), "refusal"), "code")).toBe("view.origin-mismatch");
    }
  });
});

describe("R11: manifest-less evidence packets over HTTP", () => {
  test("lists evidence bundles that contain review files without manifest metadata", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "evidence/20261222-review-only/review/qc1.md", "# Review QC\n");
    const session = await openSession(harnessDir);
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    const evidence = packetsOf(res).find((packet) => field(packet, "bundleId") === "evidence:20261222-review-only");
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
      const contractPath = join(harnessDir, DEMO_DIR, "goal-contract.md");
      writeFileSync(
        contractPath,
        readFileSync(contractPath, "utf8").replace("prototype_revision: p2", `prototype_revision: p2\n${line}`),
        "utf8",
      );
      const session = await openSession(harnessDir);
      const res = await sessionRequest(session, { path: "/api/decisions" });
      expect(res.status).toBe(200);
      const decisions = decisionsOf(res);
      expect(decisions.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
      expect(decisions.some((decision) => field(decision, "decisionKey") === "timeout-ux")).toBe(true);
    }
  });
});

describe("R13: sandbox refuses Markdown with a root-level prototype", () => {
  test("serves root-level HTML but refuses Markdown siblings", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/root/goal-contract.md", "---\nrevision: r1\n---\n# Root Prototype\n");
    writeFile(harnessDir, "notes/2026-12-23/root/index.html", "<!doctype html><html><body>root</body></html>\n");
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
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
    const markdown = await request(session.port, { path: `/sandbox/${capability}/goal-contract.md`, headers: { host } });
    expect(markdown.status).toBe(403);
    expect(field(JSON.parse(markdown.body), "refusal")).toBeDefined();
  });
});

describe("R14: packet catalog cache and request error boundary", () => {
  test("rebuilds after an SSE update and returns structured 500 on a catalog read failure", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);
    const sse = await openSse(session.port, session.cookie);
    try {
      writeFile(harnessDir, "notes/2026-12-23/second/goal-contract.md", "# Second Review\n");
      const update = await sse.readUntil((text) => /event:\s*update/.test(text), 5_000);
      expect(update).toContain("event: update");

      const listed = await sessionRequest(session, { path: "/api/packets" });
      expect(listed.status).toBe(200);
      expect(packetsOf(listed).some((packet) => field(packet, "bundleId") === "notes:2026-12-23/second")).toBe(true);

      const external = join(dirname(harnessDir), "external-decisions.md");
      writeFileSync(external, "# External\n", "utf8");
      symlinkSync(external, join(harnessDir, DEMO_DIR, "owner-decisions.md"));
      const corrupted = await sse.readUntil((text) => /event:\s*owner-decision/.test(text), 5_000);
      expect(corrupted).toContain("event: owner-decision");

      const failed = await sessionRequest(session, { path: "/api/packets" });
      expect(failed.status).toBe(500);
      const refusal = field(bodyOf(failed), "refusal");
      expect(field(refusal, "status")).toBe(500);
      expect(field(refusal, "code")).toBe("view.internal-error");
      expect(typeof field(refusal, "recovery")).toBe("string");

      rmSync(join(harnessDir, DEMO_DIR, "owner-decisions.md"));
      const recovered = await sessionRequest(session, { path: "/api/packets" });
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
    symlinkSync(external, join(harnessDir, DEMO_DIR, "owner-decisions.md"));
    const res = await decide(session, "approve", "approve");
    expect(res.status).toBe(500);
    const refusal = field(bodyOf(res), "refusal");
    expect(field(refusal, "status")).toBe(500);
    expect(field(refusal, "code")).toBe("view.internal-error");
    expect(field(refusal, "code")).not.toBe("view.invalid-decision");
    const shell = await sessionRequest(session, { path: "/" });
    expect(shell.status).toBe(200);
  });
});

describe("R15: cross-revision re-approval supersedes the prior active receipt", () => {
  test("approves r1+p1, then approves r1+p2 with supersedesDecisionId naming the first record", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, DEMO_DIR, "goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8")
        .replace("revision: r2", "revision: r1")
        .replace("prototype_revision: p2", "prototype_revision: p1"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p1.html", "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n");
    const session = await openSession(harnessDir);
    const first = await decide(session, "approve", "approve", { targetRevision: "r1+p1" });
    expect(first.status).toBe(200);
    const firstReceipt = receiptOf(first);
    expect(field(firstReceipt, "receiptId")).toBe("OD-001");
    const firstId = field(firstReceipt, "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first receipt id");

    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("prototype_revision: p1", "prototype_revision: p2"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
    const pendingRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(pendingRes.status).toBe(200);
    const pending = decisionsOf(pendingRes);
    expect(
      pending.some(
        (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const second = await decide(session, "approve", "approve", { targetRevision: "r1+p2", supersedesDecisionId: firstId });
    expect(second.status).toBe(200);
    const secondBody = bodyOf(second);
    const secondReceipt = field(secondBody, "receipt");
    expect(field(secondReceipt, "targetRevision")).toBe("r1+p2");
    expect(field(secondReceipt, "supersedes")).toBe(firstId);
    expect(field(secondReceipt, "receiptId")).toBe("OD-002");
    const records = field(secondBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
      expect(records.map((record) => field(record, "receiptId"))).toEqual(["OD-001", "OD-002"]);
      const durable = readOwnerDecisions(join(harnessDir, DEMO_DIR)).records;
      expect(durable[0]).toMatchObject({ receiptId: "OD-001", action: "approve" });
      expect(durable[1]).toMatchObject({ receiptId: "OD-002", supersedes: firstId });
      expect(durable.map((record) => record.receiptId)).toEqual(["OD-001", "OD-002"]);
    });
  });

  test("exposes supersedesDecisionId and priorRevision only when an earlier active receipt exists", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, DEMO_DIR, "goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8")
        .replace("revision: r2", "revision: r1")
        .replace("prototype_revision: p2", "prototype_revision: p1"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p1.html", "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n");
    const session = await openSession(harnessDir);

    const firstPending = decisionsOf(await sessionRequest(session, { path: "/api/decisions?refresh=1" }));
    const initialApprove = firstPending.find(
      (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p1",
    );
    expect(initialApprove).toBeDefined();
    expect(field(initialApprove, "supersedesDecisionId")).toBeUndefined();
    expect(field(initialApprove, "priorRevision")).toBeUndefined();

    const approved = await decide(session, "approve", "approve", { targetRevision: "r1+p1" });
    expect(approved.status).toBe(200);
    const firstId = field(receiptOf(approved), "decisionId");

    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("prototype_revision: p1", "prototype_revision: p2"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
    const nextPending = decisionsOf(await sessionRequest(session, { path: "/api/decisions?refresh=1" }));
    const revised = nextPending.find(
      (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
    );
    expect(field(revised, "supersedesDecisionId")).toBe(firstId);
    expect(field(revised, "priorRevision")).toBe("r1+p1");
  });

describe("R18: supersession across an added revision token", () => {
  test("treats r1 as older than r1+p1 when approving after a prototype appears", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, DEMO_DIR, "goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("revision: r2\nprototype_revision: p2", "revision: r1"),
      "utf8",
    );
    const session = await openSession(harnessDir);
    const first = await decide(session, "approve", "approve", { targetRevision: "r1" });
    expect(first.status).toBe(200);
    const firstId = field(receiptOf(first), "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first receipt id");

    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p1.html", "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n");
    const second = await decide(session, "approve", "approve", { targetRevision: "r1+p1", supersedesDecisionId: firstId });
    expect(second.status).toBe(200);
    const secondReceipt = receiptOf(second);
    expect(field(secondReceipt, "targetRevision")).toBe("r1+p1");
    expect(field(secondReceipt, "supersedes")).toBe(firstId);
    expect(field(secondReceipt, "receiptId")).toBe("OD-002");
    const records = field(bodyOf(second), "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.length).toBe(2);
  });
});

describe("R16: decision receipt parity and allDecisions API", () => {
  test("GET /api/decisions returns pending decisions plus allDecisions while receipt ids match durable blocks", async () => {
    const harnessDir = makeHarness();
    const session = await openSession(harnessDir);

    const initialRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(initialRes.status).toBe(200);
    const initialBody = bodyOf(initialRes);
    const initialPending = decisionsOf(initialRes);
    const initialAll = field(initialBody, "allDecisions");
    if (!Array.isArray(initialAll)) throw new Error("expected allDecisions");
    expect(initialAll.map((decision) => field(decision, "decisionKey")).sort()).toEqual(["approve", "timeout-ux"]);
    expect(initialAll.map((decision) => field(decision, "id")).sort()).toEqual(
      initialPending.map((decision) => field(decision, "id")).sort(),
    );

    const approve = await decide(session, "approve", "approve");
    expect(approve.status).toBe(200);
    const approveBody = bodyOf(approve);
    const receipt = field(approveBody, "receipt");
    expect(field(receipt, "receiptId")).toBe("OD-001");
    expect(typeof field(receipt, "decisionId")).toBe("string");
    expect(field(receipt, "decisionId")).not.toBe("OD-001");
    const records = field(approveBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(field(records[0], "receiptId")).toBe("OD-001");
    const durable = readOwnerDecisions(join(harnessDir, DEMO_DIR)).records;
    expect(durable.map((record) => record.receiptId)).toContain("OD-001");

    const afterRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(afterRes.status).toBe(200);
    const afterBody = bodyOf(afterRes);
    const afterPending = decisionsOf(afterRes);
    const afterAll = field(afterBody, "allDecisions");
    if (!Array.isArray(afterAll)) throw new Error("expected allDecisions");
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
    const decisions = decisionsOf(await sessionRequest(session, { path: "/api/decisions" }));
    const settlement = decisions.find((decision) => field(decision, "decisionKey") === "settlement-lock");
    const revisionLock = decisions.find((decision) => field(decision, "decisionKey") === "revision-lock");
    expect(field(settlement, "kind")).toBe("lock");
    expect(field(settlement, "options")).toEqual([]);
    expect(field(revisionLock, "kind")).toBe("lock");
    expect(field(revisionLock, "options")).toEqual([]);

    const invalid = await decide(session, "settlement-lock", "select", { targetRevision: "r1", selectedOption: "A" });
    expect(invalid.status).toBe(403);
    expect(field(field(bodyOf(invalid), "refusal"), "code")).toBe("view.invalid-action");

    const lock = await decide(session, "settlement-lock", "lock-direction", { targetRevision: "r1" });
    expect(lock.status).toBe(200);
    const lockReceipt = receiptOf(lock);
    expect(field(lockReceipt, "action")).toBe("lock-direction");
    expect(field(lockReceipt, "receiptId")).toBe("OD-001");

    const requestRevision = await decide(session, "revision-lock", "request-revision", { targetRevision: "r1" });
    expect(requestRevision.status).toBe(200);
    expect(field(receiptOf(requestRevision), "receiptId")).toBe("OD-002");
  });
});

describe("R19: newer-revision approval requires explicit supersession", () => {
  test("refuses a pending newer-revision POST without supersedesDecisionId, then accepts it with the latest active id", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    const contractPath = join(harnessDir, DEMO_DIR, "goal-contract.md");
    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8")
        .replace("revision: r2", "revision: r1")
        .replace("prototype_revision: p2", "prototype_revision: p1"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p1.html", "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n");
    const session = await openSession(harnessDir);
    const first = await decide(session, "approve", "approve", { targetRevision: "r1+p1" });
    expect(first.status).toBe(200);
    const firstId = field(receiptOf(first), "decisionId");
    if (typeof firstId !== "string") throw new Error("expected first decision id");

    writeFileSync(
      contractPath,
      readFileSync(contractPath, "utf8").replace("prototype_revision: p1", "prototype_revision: p2"),
      "utf8",
    );
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
    const bundleDir = join(harnessDir, DEMO_DIR);
    const before = readOwnerDecisions(bundleDir).records;
    const refused = await decide(session, "approve", "approve", { targetRevision: "r1+p2" });
    expect(refused.status).toBe(403);
    expect(field(field(bodyOf(refused), "refusal"), "code")).toBe("view.unknown-supersedes");
    expect(String(field(field(bodyOf(refused), "refusal"), "recovery"))).toContain("--supersedes");
    expect(readOwnerDecisions(bundleDir).records).toEqual(before);

    const pendingRes = await sessionRequest(session, { path: "/api/decisions?refresh=1" });
    expect(pendingRes.status).toBe(200);
    const pendingDecision = decisionsOf(pendingRes).find(
      (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
    );
    expect(field(pendingDecision, "supersedesDecisionId")).toBe(firstId);
    expect(field(pendingDecision, "priorRevision")).toBe("r1+p1");
    const allDecision = (field(JSON.parse(pendingRes.body), "allDecisions") as unknown[]).find(
      (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
    );
    expect(field(allDecision, "supersedesDecisionId")).toBe(firstId);
    expect(field(allDecision, "priorRevision")).toBe("r1+p1");

    const accepted = await decide(session, "approve", "approve", { targetRevision: "r1+p2", supersedesDecisionId: firstId });
    expect(accepted.status).toBe(200);
    const receipt = receiptOf(accepted);
    expect(field(receipt, "supersedes")).toBe(firstId);
    expect(field(receipt, "receiptId")).toBe("OD-002");
    expect(readOwnerDecisions(bundleDir).records.map((record) => record.receiptId)).toContain("OD-002");
  });
});

describe("R20: per-prototype-directory sandbox capabilities", () => {
  test("gives each nested prototype directory a distinct capability that serves its own file", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p1/index.html", "<!doctype html><html><body>prototype-p1</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2/index.html", "<!doctype html><html><body>prototype-p2</body></html>\n");
    const session = await openSession(harnessDir);
    const host = `127.0.0.1:${session.port}`;
    const listed = await sessionRequest(session, { path: "/api/packets" });
    expect(listed.status).toBe(200);
    const packet = packetsOf(listed).find((entry) => field(entry, "bundleId") === DEMO);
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
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/provider-model-picker-p1.html", "<!doctype html><html><body><h1>Prototype p1</h1></body></html>\n");
    const session = await openSession(harnessDir);

    const firstRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(firstRes.status).toBe(200);
    const firstPending = decisionsOf(firstRes);
    expect(
      firstPending.some(
        (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p1",
      ),
    ).toBe(true);

    const changes = await decide(session, "approve", "request-changes", { targetRevision: "r1+p1" });
    expect(changes.status).toBe(200);
    const changesReceipt = receiptOf(changes);
    expect(field(changesReceipt, "action")).toBe("request-changes");
    const priorId = field(changesReceipt, "decisionId");
    if (typeof priorId !== "string") throw new Error("expected prior decision id");

    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/provider-model-picker-p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
    const reopenRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(reopenRes.status).toBe(200);
    const reopenedPending = decisionsOf(reopenRes);
    expect(
      reopenedPending.some(
        (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const approved = await decide(session, "approve", "approve", { targetRevision: "r1+p2", supersedesDecisionId: priorId });
    expect(approved.status).toBe(200);
    const approvedBody = bodyOf(approved);
    const approvedReceipt = field(approvedBody, "receipt");
    expect(field(approvedReceipt, "targetRevision")).toBe("r1+p2");
    expect(field(approvedReceipt, "supersedes")).toBe(priorId);
    const records = field(approvedBody, "records");
    if (!Array.isArray(records)) throw new Error("expected records");
    expect(records.map((record) => field(record, "action"))).toEqual(["request-changes", "approve"]);
    expect(records.map((record) => field(record, "targetRevision"))).toEqual(["r1+p1", "r1+p2"]);

    const afterRes = await sessionRequest(session, { path: "/api/decisions" });
    expect(afterRes.status).toBe(200);
    const afterPending = decisionsOf(afterRes);
    const afterAll = field(bodyOf(afterRes), "allDecisions");
    if (!Array.isArray(afterAll)) throw new Error("expected allDecisions");
    expect(afterPending.some((decision) => field(decision, "decisionKey") === "approve")).toBe(false);
    expect(
      afterAll.some(
        (decision) => field(decision, "decisionKey") === "approve" && field(decision, "targetRevision") === "r1+p2",
      ),
    ).toBe(true);

    const durable = readOwnerDecisions(join(harnessDir, DEMO_DIR)).records;
    expect(durable).toHaveLength(2);
    expect(durable.map((record) => record.decisionId)).toEqual([priorId, field(approvedReceipt, "decisionId")]);
    expect(durable.map((record) => record.targetRevision)).toEqual(["r1+p1", "r1+p2"]);
    expect(durable.map((record) => record.action)).toEqual(["request-changes", "approve"]);
    expect(durable[0]).toMatchObject({ decisionId: priorId, targetRevision: "r1+p1", action: "request-changes" });
    expect(durable[1]).toMatchObject({
      decisionId: field(approvedReceipt, "decisionId"),
      targetRevision: "r1+p2",
      action: "approve",
      supersedes: priorId,
    });
  });
});

describe("deeplink ?file= and markdown TOC depths", () => {
  test("preserves ?file= across /p/ deeplink redirect and exposes depth 5/6 headings in markdown TOC for prototype-less packets", async () => {
    const harnessDir = makeHarness({ prototypes: false });
    writeFile(
      harnessDir,
      "notes/2026-12-23/demo/goal-contract.md",
      `# Root Heading

## Section 2

### Section 3

#### Section 4

##### Section 5

###### Section 6
`,
    );
    const session = await openSession(harnessDir);
    const deeplink = await request(session.port, {
      path: `/p/notes/2026-12-23/demo?file=goal-contract.md&token=${encodeURIComponent(session.token)}`,
    });
    expect(deeplink.status).toBe(302);
    expect(deeplink.headers.location).toBe("/p/notes/2026-12-23/demo?file=goal-contract.md");
    expect(deeplink.headers.location).not.toContain("token=");

    const shell = await sessionRequest(session, {
      path: "/p/notes/2026-12-23/demo?file=goal-contract.md",
    });
    expect(shell.status).toBe(200);
    expect(shell.body).toContain('id="pane-markdown"');
    expect(shell.body).toContain('id="doc-toc"');
    expect(shell.body).toContain('data-ms-locked="1"');

    const docRes = await sessionRequest(session, {
      path: "/api/document?root=notes&relPath=2026-12-23%2Fdemo%2Fgoal-contract.md",
    });
    expect(docRes.status).toBe(200);
    const doc = field(bodyOf(docRes), "document");
    const toc = field(doc, "toc");
    if (!Array.isArray(toc)) throw new Error("expected markdown toc array");
    const depths = toc.map((entry) => field(entry, "depth"));
    expect(depths).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

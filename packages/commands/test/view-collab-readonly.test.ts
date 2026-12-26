import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { packArtifactBundle } from "@mstar-harness/engine/artifact";
import { addMilestone, captureIssue } from "@mstar-harness/engine/application/issue";
import {
  initializeCollaborationStore,
  initializeStore,
  readCollaborationAuthority,
  resolveCollaborationLocation,
  writeCollaborationBinding,
  type StoreContext,
} from "@mstar-harness/engine/kernel";
import { type RunningView } from "../src/view/server.js";
import { probeCollaboration, readCollabIssues } from "../src/view/unified.js";
import {
  cookieFor,
  field,
  makeHarnessDir,
  openViewSession,
  sessionRequest,
  writeFile,
  type RawResponse,
} from "./view.test-support.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-collab-")));
const TEST_HOME = join(ROOT, "home");
mkdirSync(TEST_HOME, { recursive: true });
const REAL_HOME = nodeOs.homedir();
let homeSpy: { mockRestore(): void } | undefined;
const cleanup: string[] = [];
const running: RunningView[] = [];
const RECORDED_AT = "2026-10-22T00:00:00.000Z";

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => TEST_HOME);
});

afterEach(async () => {
  for (const view of running.splice(0)) {
    try {
      await view.close();
    } catch {
    }
  }
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function parseJson(body: string): unknown {
  return JSON.parse(body);
}

function refusalOf(res: RawResponse): Record<string, unknown> {
  const refusal = field(parseJson(res.body), "refusal");
  if (refusal === null || typeof refusal !== "object") throw new Error(`expected a refusal body, received: ${res.body}`);
  return refusal as Record<string, unknown>;
}

function makeHarness(): string {
  const harnessDir = makeHarnessDir("mstar-view-collab-harness-", cleanup);
  writeFile(
    harnessDir,
    "notes/2026-12-23/demo/goal-contract.md",
    `---
revision: r1
prototype_path: prototypes/p2.html
prototype_revision: p2
decisions:
  - key: lock-one
    title: Lock One
    prompt: Lock direction.
---
# Goal Contract
`,
  );
  writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n");
  return harnessDir;
}

function expectNoStoreDb(root: string): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    expect(entry.name).not.toBe("store.db");
    if (entry.isDirectory()) expectNoStoreDb(join(root, entry.name));
  }
}

type CollabWorkspace = { dir: string; harnessDir: string; context: StoreContext };

function gitCollabDir(name: string): { dir: string; harnessDir: string } {
  const dir = realpathSync(mkdtempSync(join(ROOT, `ws-${name}-`)));
  cleanup.push(dir);
  const remote = `https://github.com/acme/${name}.git`;
  const git = (args: string[]): void => {
    execFileSync("git", args, { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
  };
  git(["init", "-q"]);
  git(["remote", "add", "origin", remote]);
  git(["config", `url.${dir}.insteadOf`, remote]);
  writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n", "utf8");
  const harnessDir = join(dir, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  for (const root of ["notes", "iterations", "evidence"]) mkdirSync(join(harnessDir, root), { recursive: true });
  return { dir, harnessDir };
}

function activateCollaboration(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const lane = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    lane
      .prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1")
      .run(new Date().toISOString());
    const row = lane.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

async function collabWorkspace(name: string): Promise<CollabWorkspace> {
  const { dir, harnessDir } = gitCollabDir(name);
  const context: StoreContext = { harnessDir };
  const handle = await initializeStore(context);
  handle.close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  activateCollaboration(context);
  return { dir, harnessDir, context };
}

function fixtureIssue(id: string, severity: "critical" | "high" | "nit", title: string) {
  return {
    title,
    severity,
    kind: "bug" as const,
    impact: `Impact for ${id}`,
    acceptance: `Acceptance for ${id}`,
    sourceIdentity: id,
    rootCauseKey: id,
    acceptanceKey: id,
    occurrenceKey: id,
    sourceKind: "test" as const,
    location: "view-collab-readonly.test.ts",
    observedBehavior: title,
    evidence: ["isolated fixture"],
    discoveredAt: RECORDED_AT,
  };
}

async function collabFixture(name: string): Promise<CollabWorkspace> {
  const workspace = await collabWorkspace(name);
  await addMilestone(
    workspace.context,
    { name: "Read boundary", effortSessions: 3, ordinal: 0 },
    {
      operationId: `add-milestone-${name}`,
      expectedStoreRevision: (await readCollaborationAuthority(workspace.context)).revision,
    },
  );
  for (const [id, severity, title] of [
    ["issue-alpha", "high", "Alpha regression"],
    ["issue-beta", "critical", "Beta regression"],
    ["issue-gamma", "nit", "Gamma regression"],
  ] as const) {
    await captureIssue(workspace.context, fixtureIssue(id, severity, title), {
      actor: "pm",
      operationId: `capture-${id}-${name}`,
    });
  }
  return workspace;
}

function makeBundleFixture(): string {
  const root = realpathSync(mkdtempSync(join(ROOT, "bundle-")));
  cleanup.push(root);
  const anchor = join(root, "anchor");
  const evidence = join(root, "ev");
  mkdirSync(anchor, { recursive: true });
  writeFileSync(join(anchor, "goal-contract.md"), "# Goal\nShip the portable bundle.\n", "utf8");
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, "check.txt"), "base evidence\n", "utf8");
  const bundlePath = join(root, "bundle");
  packArtifactBundle({
    out: bundlePath,
    role: "owner-full",
    sources: { anchor, evidence: [evidence] },
    sourceRepo: "acme/demo",
    sourceRef: "abc123",
    now: "2026-12-27T00:00:00.000Z",
  });
  return bundlePath;
}

describe("collaboration routes without a store", () => {
  test("answer available:false with zero errors and create no store files", async () => {
    expect(nodeOs.homedir()).toBe(TEST_HOME);
    expect(REAL_HOME).not.toBe(TEST_HOME);
    const harnessDir = makeHarness();
    const homeBefore = readdirSync(TEST_HOME, { recursive: true }).map(String).sort();
    const session = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });

    const issues = await sessionRequest(session, { path: "/api/issues" });
    expect(issues.status).toBe(200);
    expect(parseJson(issues.body)).toEqual({ available: false, items: [], total: 0 });

    const detail = await sessionRequest(session, { path: "/api/issues/I-000001" });
    expect(detail.status).toBe(200);
    expect(parseJson(detail.body)).toEqual({ available: false });

    const milestones = await sessionRequest(session, { path: "/api/milestones" });
    expect(milestones.status).toBe(200);
    expect(parseJson(milestones.body)).toEqual({ available: false, milestones: [], issues: [], unassignedIssues: 0 });

    for (const body of [issues.body, detail.body, milestones.body]) {
      expect(body).not.toContain(harnessDir);
      expect(body).not.toContain(".db");
      expect(body).not.toMatch(/error/i);
    }
    expect(readdirSync(TEST_HOME, { recursive: true }).map(String).sort()).toEqual(homeBefore);
    expectNoStoreDb(dirname(harnessDir));
  });

  test("refuse non-GET methods on every collaboration route", async () => {
    const harnessDir = makeHarness();
    const session = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const res = await sessionRequest(session, { method, path });
        expect(res.status).toBe(403);
        const refusal = refusalOf(res);
        expect(field(refusal, "code")).toBe("view.method-not-allowed");
        expect(String(field(refusal, "recovery"))).toContain("read-only");
      }
    }
    expectNoStoreDb(dirname(harnessDir));
  });

  test("refuse unknown or invalid query parameters and malformed issue ids with 400 and recovery", async () => {
    const harnessDir = makeHarness();
    const session = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    for (const [path, expectedRecovery] of [
      ["/api/issues?unknown=1", "/api/issues"],
      ["/api/issues?constructor=1", "/api/issues"],
      ["/api/issues?__proto__=1", "/api/issues"],
      ["/api/issues?severity=invented", "/api/issues"],
      ["/api/issues?limit=201", "/api/issues"],
      ["/api/milestones?project=proj-a", "/api/milestones"],
    ] as const) {
      const res = await sessionRequest(session, { path });
      expect(res.status).toBe(400);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.invalid-query");
      expect(String(field(refusal, "reason")).length).toBeGreaterThan(0);
      expect(String(field(refusal, "recovery"))).toContain(expectedRecovery);
    }
    for (const path of ["/api/issues/", "/api/issues/a%2Fb", "/api/issues/a%5Cb"]) {
      const res = await sessionRequest(session, { path });
      expect(res.status).toBe(400);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.invalid-request");
      expect(String(field(refusal, "recovery"))).toContain("/api/issues/<id>");
    }
    expectNoStoreDb(dirname(harnessDir));
  });
});

describe("collaboration routes over a real isolated store", () => {
  test("serve issue filters, paging, issue detail, and milestones", async () => {
    const workspace = await collabFixture("read");
    const session = await openViewSession(running, {
      harnessDir: workspace.harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
    });

    const all = await sessionRequest(session, { path: "/api/issues" });
    expect(all.status).toBe(200);
    const allBody = parseJson(all.body);
    expect(field(allBody, "available")).toBe(true);
    expect(field(allBody, "total")).toBe(3);
    expect(typeof field(allBody, "storeRevision")).toBe("number");
    const items = field(allBody, "items") as unknown[];
    expect(items).toHaveLength(3);
    for (const item of items) expect(field(item, "provider")).toBe("local");

    const high = parseJson((await sessionRequest(session, { path: "/api/issues?severity=high" })).body);
    expect(field(high, "total")).toBe(1);
    const highItems = field(high, "items") as unknown[];
    expect(field(highItems[0], "severity")).toBe("high");
    expect(field(highItems[0], "provider")).toBe("local");

    const open = parseJson((await sessionRequest(session, { path: "/api/issues?disposition=open" })).body);
    expect(field(open, "total")).toBe(3);
    const resolved = parseJson((await sessionRequest(session, { path: "/api/issues?disposition=resolved" })).body);
    expect(field(resolved, "total")).toBe(0);
    expect(field(resolved, "items")).toEqual([]);

    const searched = parseJson((await sessionRequest(session, { path: "/api/issues?q=Alpha" })).body);
    expect(field(searched, "total")).toBe(1);
    const searchedItems = field(searched, "items") as unknown[];
    expect(field(searchedItems[0], "title")).toBe("Alpha regression");

    const page = parseJson((await sessionRequest(session, { path: "/api/issues?limit=1&offset=1" })).body);
    expect(field(page, "total")).toBe(3);
    expect(field(page, "items") as unknown[]).toHaveLength(1);

    const alpha = items.find((item) => field(item, "title") === "Alpha regression");
    if (alpha === undefined) throw new Error("expected the Alpha issue in the list");
    const alphaId = String(field(alpha, "id"));
    const detail = await sessionRequest(session, { path: `/api/issues/${alphaId}` });
    expect(detail.status).toBe(200);
    const detailBody = parseJson(detail.body);
    expect(field(detailBody, "available")).toBe(true);
    const issue = field(detailBody, "issue") as Record<string, unknown>;
    expect(field(issue, "id")).toBe(alphaId);
    expect(field(issue, "title")).toBe("Alpha regression");
    expect(field(issue, "severity")).toBe("high");
    expect(field(issue, "provider")).toBe("local");
    expect(field(alpha, "provider")).toBe(field(issue, "provider"));

    const milestonesRes = await sessionRequest(session, { path: "/api/milestones" });
    expect(milestonesRes.status).toBe(200);
    const milestonesBody = parseJson(milestonesRes.body);
    expect(field(milestonesBody, "available")).toBe(true);
    const milestones = field(milestonesBody, "milestones") as unknown[];
    expect(milestones).toHaveLength(1);
    expect(field(milestones[0], "name")).toBe("Read boundary");
    expect(field(milestones[0], "effortSessions")).toBe(3);
    expect(field(milestonesBody, "issues")).toEqual([]);
    expect(field(milestonesBody, "unassignedIssues")).toBe(3);
  });

  test("enriches list providers with bounded detail reads and per-item unknown fallback", async () => {
    const workspace = await collabFixture("provider-enrich");
    for (let index = 4; index <= 12; index += 1) {
      const id = `issue-extra-${index}`;
      await captureIssue(workspace.context, fixtureIssue(id, "nit", `Extra regression ${index}`), {
        actor: "pm",
        operationId: `capture-${id}-provider-enrich`,
      });
    }
    const probe = await readCollabIssues(workspace.harnessDir, {});
    expect(probe.available).toBe(true);
    if (!probe.available) throw new Error("expected available issues");
    expect(probe.data.items).toHaveLength(12);
    for (const item of probe.data.items) expect(item.provider).toBe("local");
    const betaId = probe.data.items.find((item) => item.title === "Beta regression")?.id;
    if (betaId === undefined) throw new Error("expected the Beta issue in the list");

    let active = 0;
    let maxActive = 0;
    const seen: string[] = [];
    const stub = async (_harnessDir: string, id: string): Promise<unknown> => {
      seen.push(id);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      if (id === betaId) throw new Error("detail read failed");
      return { provider: "local" };
    };

    const result = await readCollabIssues(workspace.harnessDir, {}, stub);
    expect(result.available).toBe(true);
    if (!result.available) throw new Error("expected available issues");
    expect(seen).toHaveLength(12);
    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(8);
    expect(result.data.total).toBe(12);
    expect(typeof result.data.storeRevision).toBe("number");
    const providers = Object.fromEntries(result.data.items.map((item) => [item.id, item.provider]));
    expect(providers[betaId]).toBe("unknown");
    expect(Object.values(providers).filter((provider) => provider === "local")).toHaveLength(11);
  });

  test("degrade to available:false without leaking paths when the store is corrupt", async () => {
    const workspace = await collabWorkspace("corrupt");
    const dbPath = resolveCollaborationLocation({ harnessDir: workspace.harnessDir }).dbPath;
    writeFileSync(dbPath, "not a sqlite database, corrupt bytes only\n", "utf8");
    expect(await probeCollaboration(workspace.harnessDir)).toBe(true);
    const session = await openViewSession(running, {
      harnessDir: workspace.harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
    });

    const issues = await sessionRequest(session, { path: "/api/issues" });
    expect(issues.status).toBe(200);
    expect(parseJson(issues.body)).toEqual({ available: false, items: [], total: 0 });

    const detail = await sessionRequest(session, { path: "/api/issues/I-000001" });
    expect(detail.status).toBe(200);
    expect(parseJson(detail.body)).toEqual({ available: false });

    const milestones = await sessionRequest(session, { path: "/api/milestones" });
    expect(milestones.status).toBe(200);
    expect(parseJson(milestones.body)).toEqual({ available: false, milestones: [], issues: [], unassignedIssues: 0 });

    for (const body of [issues.body, detail.body, milestones.body]) {
      expect(body).not.toContain(workspace.harnessDir);
      expect(body).not.toContain(dbPath);
      expect(body).not.toContain(".db");
      expect(body).not.toContain("SQLite");
    }
  });
});

describe("OD-004 scope enforcement", () => {
  test("--target refuses collaboration routes and disables their capabilities", async () => {
    const session = await openViewSession(running, {
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      file: "goal-contract.md",
    });
    for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
      const res = await sessionRequest(session, { path });
      expect(res.status).toBe(403);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
      const recovery = String(field(refusal, "recovery"));
      expect(recovery).toContain("--target");
      expect(recovery).toContain("--bundle");
    }
    const packets = parseJson((await sessionRequest(session, { path: "/api/packets" })).body);
    const capabilities = field(packets, "capabilities") as Record<string, unknown>;
    expect(field(capabilities, "issues")).toBe(false);
    expect(field(capabilities, "milestones")).toBe(false);
  });

  test("--bundle refuses collaboration routes and disables their capabilities", async () => {
    const bundlePath = makeBundleFixture();
    const session = await openViewSession(running, {
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      bundle: bundlePath,
    });
    for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
      const res = await sessionRequest(session, { path });
      expect(res.status).toBe(403);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
      expect(String(field(refusal, "recovery"))).toContain("--bundle");
    }
    const packets = parseJson((await sessionRequest(session, { path: "/api/packets" })).body);
    const capabilities = field(packets, "capabilities") as Record<string, unknown>;
    expect(field(capabilities, "issues")).toBe(false);
    expect(field(capabilities, "milestones")).toBe(false);
  });

  test("?scope=locked refuses collaboration routes and disables capabilities over a real store", async () => {
    const workspace = await collabFixture("locked-query");
    writeFile(workspace.harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal\n");
    const session = await openViewSession(running, {
      harnessDir: workspace.harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
    });

    const ordinary = parseJson((await sessionRequest(session, { path: "/api/packets" })).body);
    const ordinaryCapabilities = field(ordinary, "capabilities") as Record<string, unknown>;
    expect(field(ordinaryCapabilities, "issues")).toBe(true);
    expect(field(ordinaryCapabilities, "milestones")).toBe(true);
    const ordinaryIssues = await sessionRequest(session, { path: "/api/issues" });
    expect(ordinaryIssues.status).toBe(200);
    expect(field(parseJson(ordinaryIssues.body), "available")).toBe(true);

    const locked = parseJson((await sessionRequest(session, { path: "/api/packets?scope=locked" })).body);
    expect(field(locked, "scope")).toEqual({ mode: "all" });
    const lockedCapabilities = field(locked, "capabilities") as Record<string, unknown>;
    expect(field(lockedCapabilities, "issues")).toBe(false);
    expect(field(lockedCapabilities, "milestones")).toBe(false);

    for (const path of ["/api/issues?scope=locked", "/api/issues/I-000001?scope=locked", "/api/milestones?scope=locked"]) {
      const res = await sessionRequest(session, { path });
      expect(res.status).toBe(403);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
      expect(String(field(refusal, "recovery"))).toContain("--target");
      expect(String(field(refusal, "recovery"))).toContain("--bundle");
    }
  });

  test("locked cookie from /p/ enforces locked scope without query or Referer and root clears it", async () => {
    const workspace = await collabFixture("locked-cookie");
    writeFile(workspace.harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal\n");
    const session = await openViewSession(running, {
      harnessDir: workspace.harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
    });
    const lockedName = `mstar-view-locked-${session.port}`;

    const baseline = parseJson((await sessionRequest(session, { path: "/api/packets" })).body);
    const baselineCapabilities = field(baseline, "capabilities") as Record<string, unknown>;
    expect(field(baselineCapabilities, "issues")).toBe(true);
    expect(field(baselineCapabilities, "milestones")).toBe(true);

    const tokenExchange = await sessionRequest(session, {
      path: `/p/notes/2026-12-23/demo/goal-contract.md?token=${encodeURIComponent(session.token)}`,
    });
    expect(tokenExchange.status).toBe(302);
    const exchangeCookies = String(tokenExchange.headers["set-cookie"]);
    expect(exchangeCookies).toContain(`mstar-view-session-${session.port}=${session.token}`);
    expect(exchangeCookies).toContain(`${lockedName}=1`);

    const deeplink = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo/goal-contract.md" });
    expect(deeplink.status).toBe(200);
    const lockedSetCookie = String(deeplink.headers["set-cookie"]);
    expect(lockedSetCookie).toContain(`${lockedName}=1`);
    expect(lockedSetCookie).toContain("Path=/");
    expect(lockedSetCookie).toContain("HttpOnly");
    expect(lockedSetCookie).toContain("SameSite=Lax");
    const lockedCookie = cookieFor(deeplink.headers["set-cookie"]);
    const lockedCookieHeader = `${session.cookie}; ${lockedCookie}`;

    const packets = parseJson(
      (await sessionRequest(session, { path: "/api/packets", headers: { cookie: lockedCookieHeader } })).body,
    );
    const capabilities = field(packets, "capabilities") as Record<string, unknown>;
    expect(field(capabilities, "issues")).toBe(false);
    expect(field(capabilities, "milestones")).toBe(false);

    for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
      const res = await sessionRequest(session, { path, headers: { cookie: lockedCookieHeader } });
      expect(res.status).toBe(403);
      expect(field(refusalOf(res), "code")).toBe("view.scope-issues-disabled");
    }

    const scopedRoot = await sessionRequest(session, { path: "/?scope=locked" });
    expect(scopedRoot.status).toBe(200);
    expect(String(scopedRoot.headers["set-cookie"])).toContain(`${lockedName}=1`);

    const root = await sessionRequest(session, { path: "/", headers: { cookie: lockedCookieHeader } });
    expect(root.status).toBe(200);
    const clearSetCookie = String(root.headers["set-cookie"]);
    expect(clearSetCookie).toContain(`${lockedName}=;`);
    expect(clearSetCookie).toContain("Max-Age=0");

    const restored = parseJson((await sessionRequest(session, { path: "/api/packets" })).body);
    const restoredCapabilities = field(restored, "capabilities") as Record<string, unknown>;
    expect(field(restoredCapabilities, "issues")).toBe(true);
    expect(field(restoredCapabilities, "milestones")).toBe(true);
    const issues = await sessionRequest(session, { path: "/api/issues" });
    expect(issues.status).toBe(200);
    expect(field(parseJson(issues.body), "available")).toBe(true);
  });

  test("/p/ Referer refuses collaboration routes and disables capabilities over a real store", async () => {
    const workspace = await collabFixture("locked-referer");
    writeFile(workspace.harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal\n");
    const session = await openViewSession(running, {
      harnessDir: workspace.harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
    });
    const referer = `http://127.0.0.1:${session.port}/p/notes/2026-12-23/demo/goal-contract.md`;

    const rootReferer = parseJson(
      (await sessionRequest(session, { path: "/api/packets", headers: { referer: `http://127.0.0.1:${session.port}/` } })).body,
    );
    expect(field(field(rootReferer, "capabilities") as Record<string, unknown>, "issues")).toBe(true);

    const packets = parseJson((await sessionRequest(session, { path: "/api/packets", headers: { referer } })).body);
    expect(field(packets, "scope")).toEqual({ mode: "all" });
    const capabilities = field(packets, "capabilities") as Record<string, unknown>;
    expect(field(capabilities, "issues")).toBe(false);
    expect(field(capabilities, "milestones")).toBe(false);

    for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
      const res = await sessionRequest(session, { path, headers: { referer } });
      expect(res.status).toBe(403);
      const refusal = refusalOf(res);
      expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
      expect(String(field(refusal, "recovery"))).toContain("--target");
      expect(String(field(refusal, "recovery"))).toContain("--bundle");
    }
  });
});

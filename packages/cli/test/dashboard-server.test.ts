/**
 * Dashboard loopback server.
 *
 * Every case drives an actual temporary loopback server (`startDashboard`)
 * over a real temporary `node:sqlite` store: the DTO envelopes, the refusal
 * statuses, the boundary protections (Host/Origin, read-only, traversal,
 * no-CORS headers), lifecycle (port conflict, staged store, shutdown) and the
 * inlined-artifact proof (the built CLI artifact serves its assets from the
 * generated module with no source asset directory in its packaging context).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { addMilestone, captureIssue, closeIssue, listIssues, updateMilestone } from "@mstar-harness/engine/application/issue";
import { createExecutionWorkflow, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { initializeCollaborationStore, initializeStore, openStore, resolveCollaborationLocation, writeCollaborationBinding, type CaptureInput, type StoreContext } from "@mstar-harness/engine/kernel";
import { refreshProjections, withStoreRead } from "@mstar-harness/engine/application";
import { registerProject } from "@mstar-harness/engine/collaboration";
import { startDashboard, type RunningDashboard } from "@mstar-harness/commands/dashboard";
import { dashboardCss, dashboardHtml, dashboardJs } from "../../commands/src/dashboard/assets.generated";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-dashboard-server-"));
const TEST_HOME = join(ROOT, "home");
mkdirSync(TEST_HOME, { recursive: true });
let homeSpy: { mockRestore(): void } | undefined;
const RECORDED_AT = "2026-09-18T02:00:00.000Z";
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => TEST_HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

async function workspace(name: string): Promise<{ dir: string; context: StoreContext }> {
  const dir = mkdtempSync(join(ROOT, name));
  // why: A spawned CLI derives the fixed `<git main worktree>/.mstar` root from its
  // cwd, so the fixture is a genuine checkout rather than a bare directory.
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  spawnSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
  spawnSync("git", ["remote", "add", "origin", `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`], { cwd: dir });
  spawnSync(
    "git",
    ["config", `url.${dir}.insteadOf`, `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`],
    { cwd: dir },
  );
  writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
  mkdirSync(join(dir, ".mstar"), { recursive: true });
  const context: StoreContext = { harnessDir: join(dir, ".mstar") };
  const handle = await initializeStore(context);
  handle.close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  activateCollaboration(context);
  const probe = await openStore(context, "read");
  probe.close();
  return { dir, context };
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

async function seedIssue(context: StoreContext, title: string, severity: CaptureInput["severity"], resolved = false): Promise<void> {
  const captured = await captureIssue(context, {
    projectId: "proj-a", title, severity, kind: "bug",
    impact: "Dashboard consumer observes this issue", acceptance: "Dashboard returns its stored disposition",
    sourceIdentity: title, rootCauseKey: title, acceptanceKey: title, occurrenceKey: title,
    sourceKind: "test", location: "dashboard-server.test.ts", observedBehavior: title,
    evidence: ["isolated fixture"], discoveredAt: RECORDED_AT,
  }, { actor: "project-manager", operationId: `capture-${title}` });
  if (resolved) {
    await closeIssue(context, captured.issueId, "resolved", {
      reason: "Fixture acceptance met", references: ["fixture"], alignmentRef: "QA gate: Approve — fixture",
    }, { actor: "project-manager", operationId: `close-${title}`, expectedRevision: captured.revision });
  }
}

/** A real active workflow, created through the public execution boundary. */
async function declareWorkflow(context: StoreContext, id: string): Promise<void> {
  const authority = await readExecutionAuthority(context);
  await createExecutionWorkflow({
    ...context, caller: { role: "coordinator", sessionId: "dashboard-fixture", workflowId: id },
  }, {
    expected: authority.token, operationId: `create-${id}`,
    entry: { id, type: "plan", started_at: RECORDED_AT, dir: `workflows/${id}` },
    snapshot: {
      schema_version: 1, id, type: "plan", status: "running",
      started_at: RECORDED_AT, updated_at: RECORDED_AT, plans: [],
    },
  });
}

const tokensByPort = new Map<string, string>();

function remember(server: RunningDashboard): RunningDashboard {
  const url = new URL(server.url);
  tokensByPort.set(url.port, url.searchParams.get("token")!);
  return server;
}

/** The shell minus the one attribute the server injects: the browser entry's harness root. */
function withoutHarnessDirectory(body: string): string {
  return body.replace(/<html data-harness-dir="[^"]*" /, "<html ");
}

function raw(

  input: string,
  options: { method?: string; headers?: Record<string, string>; authenticated?: boolean; body?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const url = new URL(input);
  const suppliedToken = url.searchParams.get("token");
  if (suppliedToken !== null) tokensByPort.set(url.port, suppliedToken);
  if (options.authenticated !== false && suppliedToken === null) {
    const token = tokensByPort.get(url.port);
    if (token !== undefined) url.searchParams.set("token", token);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: options.method ?? "GET", headers: options.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
      );
    });
    req.once("error", reject);
    req.end(options.body);
  });
}

async function start(
  dir: string,
  options: { port?: number; project?: string } = {},
): Promise<RunningDashboard> {
  return remember(await startDashboard({ harnessDir: join(dir, ".mstar"), port: options.port, projectId: options.project }));
}
describe("static shell and inlined assets", () => {
  let server: RunningDashboard;
  beforeAll(async () => {
    server = await start((await workspace("static-")).dir);
  });
  afterAll(() => server.close());

  test("GET / serves the D1 shell with the exact CSP and no CORS header", async () => {
    const res = await raw(server.url);
    expect(res.status).toBe(200);
    // The shell is the generated document plus the one attribute the server injects: the
    // harness root the browser entry reads off `<html>`. Everything else must be untouched,
    // which is what this asserts by putting the attribute back before comparing.
    const withDirectory = res.body.replace(/<html data-harness-dir="[^"]*" /, "<html ");
    expect(withDirectory).toBe(dashboardHtml);
    expect(res.body).toMatch(/<html data-harness-dir="[^"]+" /);
    expect(res.headers["set-cookie"]?.[0]).toContain("HttpOnly");
    expect(res.headers["content-security-policy"]).toBe(CSP);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("requests require the per-launch token and the index cookie authorizes API fetches", async () => {
    const url = new URL(server.url);
    const token = url.searchParams.get("token");
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    const apiUrl = new URL("/api/issues", server.url);
    const authorized = new URL(apiUrl);
    authorized.searchParams.set("token", token!);
    expect((await raw(authorized.href, { authenticated: false })).status).toBe(200);
    const unauthenticated = await raw(apiUrl.href, { authenticated: false });
    expect(unauthenticated.status).toBe(403);
    expect(unauthenticated.body).not.toContain("data");
    const wrong = new URL(apiUrl);
    wrong.searchParams.set("token", "wrong-token");
    const refused = await raw(wrong.href, { authenticated: false });
    expect(refused.status).toBe(403);

    const shell = await raw(server.url);
    const cookie = shell.headers["set-cookie"]?.[0]?.split(";")[0];
    expect(cookie).toMatch(/^mstar-dashboard-token-\d+=/);
    const api = await raw(new URL("/api/issues", server.url).href, {
      authenticated: false,
      headers: { cookie: cookie! },
    });
    expect(api.status).toBe(200);
  });
  test("separate dashboard listeners retain their own cookies in one browser jar", async () => {
    const { dir } = await workspace("shared-cookie-");
    const first = await start(dir);
    const second = await start(dir);
    const jar = new Map<string, string>();
    const visit = async (server: RunningDashboard) => {
      const response = await raw(server.url);
      expect(response.status).toBe(200);
      const pair = response.headers["set-cookie"]?.[0]?.split(";")[0];
      expect(pair).toBeDefined();
      const separator = pair!.indexOf("=");
      jar.set(pair!.slice(0, separator), pair!.slice(separator + 1));
    };
    const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    try {
      await visit(first);
      await visit(second);
      for (const server of [first, second]) {
        const response = await raw(new URL("/api/issues", server.url).href, {
          authenticated: false,
          headers: { cookie: cookie() },
        });
        expect(response.status).toBe(200);
      }
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  });

  test("HEAD works for static resources and returns no body", async () => {
    const res = await raw(server.url, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.body).toBe("");
    expect(res.headers["content-type"]).toContain("text/html");
  });

  test("fixed asset routes serve the bundled strings; other paths never touch the filesystem", async () => {
    const js = await raw(new URL("/assets/app.js", server.url).href);
    expect(js.status).toBe(200);
    expect(js.body).toBe(dashboardJs);
    const css = await raw(new URL("/assets/app.css", server.url).href);
    expect(css.status).toBe(200);
    expect(css.body).toBe(dashboardCss);
    for (const pathname of ["/assets/app.mjs", "/assets/../web/shell.html", "/web/shell.html", "/style.css", "/%2e%2e/etc/passwd"]) {
      const res = await raw(new URL(pathname, server.url).href);
      expect(res.status).toBe(404);
    }
  });

  test("POST to a static route is refused", async () => {
    const res = await raw(server.url, { method: "POST" });
    expect(res.status).toBe(405);
    expect(JSON.parse(res.body).error.code).toBe("method-not-allowed");
  });
});

describe("API over a real store", () => {
  let server: RunningDashboard;
  let dir: string;
  let context: StoreContext;
  beforeAll(async () => {
    ({ dir, context } = await workspace("api-"));
    await seedIssue(context, "critical open", "critical");
    await seedIssue(context, "medium open", "medium");
    await seedIssue(context, "resolved", "high", true);
    server = await start(dir);
  });
  afterAll(() => server.close());

  test("GET /api/projects answers the unpaged project list envelope", async () => {
    await registerProject(context, {
      projectId: "proj-dashboard", title: "Dashboard project", relativePath: "proj-dashboard",
    }, { operationId: "register-dashboard-project" });
    const response = await raw(new URL("/api/projects", server.url).href);
    expect(response.status).toBe(200);
    const envelope = JSON.parse(response.body) as {
      data: { items: Array<{ project: { id: string; title: string }; openIssues: number }>; total: number };
      storeRevision: number;
      projection: { freshness: string; diagnostics: unknown[] };
    };
    expect(envelope.data.items).toContainEqual(expect.objectContaining({
      project: expect.objectContaining({ id: "proj-dashboard", title: "Dashboard project" }),
      openIssues: 0,
    }));
    expect(envelope.data.total).toBe(envelope.data.items.length);
    expect(typeof envelope.storeRevision).toBe("number");
    expect(envelope.projection).toEqual(expect.objectContaining({ freshness: expect.any(String), diagnostics: expect.any(Array) }));
  });

  test("GET /api/issues answers the P6 envelope matching the authoritative rows", async () => {
    const before = await listIssues(context, {});
    const res = await raw(new URL("/api/issues", server.url).href);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-security-policy"]).toBe(CSP);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    const envelope = JSON.parse(res.body) as { data: { items: Array<{ id: string }>; total: number }; storeRevision: number; projection: { freshness: string; diagnostics: unknown[] } };
    expect(envelope.data.items.map((row) => row.id)).toEqual(before.items.map((row) => row.id));
    expect(envelope.storeRevision).toBe(before.storeRevision);

    const after = await listIssues(context, {});
    const evidence = (page: Awaited<ReturnType<typeof listIssues>>): string => {
      const copy = JSON.parse(JSON.stringify(page)) as { collaboration?: { asOf?: unknown } };
      if (copy.collaboration !== undefined) delete copy.collaboration.asOf;
      return JSON.stringify(copy);
    };
    expect(evidence(after)).toBe(evidence(before));
  });

  test("GET /api/issues/:id answers the detail DTO; unknown id is a structured 404", async () => {
    const found = await raw(new URL("/api/issues/I-000001", server.url).href);
    expect(found.status).toBe(200);
    expect((JSON.parse(found.body) as { data: { id: string } }).data.id).toBe("I-000001");
    const missing = await raw(new URL("/api/issues/I-999999", server.url).href);
    expect(missing.status).toBe(404);
    expect((JSON.parse(missing.body) as { error: { code: string } }).error.code).toBe("issue.not-found");
  });

  test("the retired binding API is absent while the local store views still answer", async () => {
    // The binding panel's API was removed with the screen it served. A stale client
    // or a bookmark is the same class of input as any unknown path: the route table
    // answers a structured 404, never a view read and never a 500.
    const retired = await raw(new URL("/api/sync-binding", server.url).href);
    expect(retired.status).toBe(404);
    expect((JSON.parse(retired.body) as { error: { code: string } }).error.code).toBe("not-found");
    // The local `store.db` views the dashboard keeps are untouched by that removal.
    for (const pathname of ["/api/overview", "/api/issues", "/api/projects"]) {
      const res = await raw(new URL(pathname, server.url).href);
      expect([pathname, res.status]).toEqual([pathname, 200]);
    }
  });

  test("HEAD to the API is refused without executing a store read", async () => {
    const head = await raw(new URL("/api/issues", server.url).href, { method: "HEAD" });
    expect(head.status).toBe(405);
    // A HEAD response carries no body by spec; the structured method refusal
    // is observable via the same 405 code on a non-HEAD method (tested below).
    expect(head.body).toBe("");
    // Prove the refusal precedes store access: on a server whose store is
    // missing, a GET reaches the store (503) while HEAD never does (405).
    const dir = mkdtempSync(join(ROOT, "no-store-"));
    mkdirSync(join(dir, ".mstar"), { recursive: true });
    const noStore = remember(await startDashboard({ harnessDir: join(dir, ".mstar") }));
    try {
      const get = await raw(new URL("/api/issues", noStore.url).href);
      expect(get.status).toBe(503);
      const headNoStore = await raw(new URL("/api/issues", noStore.url).href, { method: "HEAD" });
      expect(headNoStore.status).toBe(405);
      expect(headNoStore.body).toBe("");
    } finally {
      await noStore.close();
    }
  });

  test("POST to a read route is refused: writes belong to the one milestone route", async () => {
    for (const pathname of ["/api/issues", "/api/workflows"]) {
      const res = await raw(new URL(pathname, server.url).href, { method: "POST", headers: { "content-type": "application/json" } });
      expect(res.status).toBe(405);
      const body = JSON.parse(res.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("method-not-allowed");
      expect(body.error.message).toMatch(/POST \/api\/milestones/);
    }
  });

  test("wrong Host and wrong Origin are refused (no CORS header is ever sent)", async () => {
    const wrongHost = await raw(new URL("/api/issues", server.url).href, { headers: { host: "evil.example" } });
    expect(wrongHost.status).toBe(403);
    expect((JSON.parse(wrongHost.body) as { error: { code: string } }).error.code).toBe("forbidden");
    const rebound = await raw(new URL("/api/issues", server.url).href, { headers: { host: "127.0.0.1:1" } });
    expect(rebound.status).toBe(403);
    const wrongOrigin = await raw(new URL("/api/issues", server.url).href, { headers: { origin: "http://evil.example" } });
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.headers["access-control-allow-origin"]).toBeUndefined();
    const sameOrigin = await raw(new URL("/api/issues", server.url).href, {
      headers: { origin: new URL(server.url).origin },
    });
    expect(sameOrigin.status).toBe(200);
  });

  test("traversal and unknown paths are refused without touching the filesystem", async () => {
    for (const pathname of ["/api/issues/../../etc/passwd", "/api/project", "/api/issues/%2e%2e", "/api/issues/a%2Fb", "/api/roadmap/deep/path", "/api/roadmap"]) {
      const res = await raw(new URL(`http://127.0.0.1:${new URL(server.url).port}${pathname}`));
      expect([400, 404]).toContain(res.status);
      const body = JSON.parse(res.body) as { error: { code: string } };
      expect(["usage", "not-found"]).toContain(body.error.code);
    }
    // Malformed percent-escaping is a usage refusal.
    const malformed = await raw(new URL(`http://127.0.0.1:${new URL(server.url).port}/api/issues/%zz`));
    expect(malformed.status).toBe(400);
    expect((JSON.parse(malformed.body) as { error: { code: string } }).error.code).toBe("usage");
  });

  test("query refusals: unknown enum, excessive search and over-limit pagination", async () => {
    const cases: Array<[string, number, string]> = [
      ["/api/issues?disposition=fixed", 400, "disposition must be one of"],
      ["/api/issues?severity=blocker", 400, "severity must be one of"],
      [`/api/issues?q=${"x".repeat(201)}`, 400, "at most 200 characters"],
      ["/api/issues?limit=201", 400, "limit must be an integer between 1 and 200"],
      ["/api/issues?bogus=1", 400, "not a supported issues query parameter"],
    ];
    for (const [pathname, status, message] of cases) {
      const res = await raw(`http://127.0.0.1:${new URL(server.url).port}${pathname}`);
      expect(res.status).toBe(status);
      expect((JSON.parse(res.body) as { error: { message: string } }).error.message).toContain(message);
    }
  });

  test("a refusal never echoes an authorization credential from the request path", async () => {
    for (const [scheme, secret] of [
      ["Bearer", "sk-live-bearer"],
      ["Basic", "dXNlcjpwYXNz"],
      ["Token", "tok-live-123"],
      ["bearer", "sk-live-mixed-case"],
      ["bAsIc", "dXNlcjpwYXNzMixlZA=="],
      ["toKeN", "tok-live-mixed"],
    ] as const) {
      const id = `x%20Authorization:%20${scheme}%20${secret}`;
      const res = await raw(new URL(`/api/issues/${id}`, server.url).href);
      expect(res.status).toBe(404);
      const body = JSON.parse(res.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("issue.not-found");
      expect(body.error.message).not.toContain(secret);
      expect(body.error.message).toContain("{REDACTED}");
    }
    for (const [scheme, secret] of [
      ["bearer", "sk-live-bare"],
      ["toKeN", "tok-live-bare"],
    ] as const) {
      const id = `x%20refused%20${scheme}%20${secret}`;
      const res = await raw(new URL(`/api/issues/${id}`, server.url).href);
      expect(res.status).toBe(404);
      const body = JSON.parse(res.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("issue.not-found");
      expect(body.error.message).not.toContain(secret);
      expect(body.error.message).toContain("{REDACTED}");
    }
  });

  test("a Digest authorization value is redacted with all its parameters over HTTP", async () => {
    const header = 'x Authorization: Digest username="Mufasa", realm="test", nonce="abc", response="deadbeef"';
    const res = await raw(new URL(`/api/issues/${encodeURIComponent(header)}`, server.url).href);
    expect(res.status).toBe(404);
    const body = JSON.parse(res.body) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("issue.not-found");
    for (const leaked of ["Mufasa", "test", "abc", "deadbeef"]) expect(body.error.message).not.toContain(leaked);
    expect(body.error.message).toContain("{REDACTED}");
  });

  test("execution-only workflow projection stays current when collaboration disappears", async () => {
    const { dir, context } = await workspace("stale-projection-");
    await declareWorkflow(context, "wf-stale-projection");
    const staleServer = await start(dir);
    try {
      const published = await raw(new URL("/api/workflows", staleServer.url).href);
      expect(published.status).toBe(200);
      unlinkSync(resolveCollaborationLocation(context).dbPath);
      const res = await raw(new URL("/api/workflows", staleServer.url).href);
      expect(res.status).toBe(200);
      const envelope = JSON.parse(res.body) as {
        projection: { freshness: string; diagnostics: Array<{ sourceKey: string }> };
        data: { items: Array<{ id: string }> };
      };
      expect(envelope.projection.freshness).toBe("current");
      expect(envelope.projection.diagnostics.map((diagnostic) => diagnostic.sourceKey)).not.toContain("catalog");
      expect(envelope.data.items.map((item) => item.id)).toContain("wf-stale-projection");
    } finally {
      await staleServer.close();
    }
  });
});

describe("dashboard collaboration disclosure", () => {
  test("a missing collaboration authority is a 503, never a 404 or an empty list", async () => {
    const { dir, context } = await workspace("collaboration-missing-");
    unlinkSync(resolveCollaborationLocation(context).dbPath);
    const server = await start(dir);
    try {
      const res = await raw(new URL("/api/issues", server.url).href);
      expect(res.status).toBe(503);
      const body = JSON.parse(res.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("collaboration.not-initialized");
      expect(body.error.message).toContain("mstar store init");
      expect(body.error.message).not.toContain(dir);
      expect(body.error.message).not.toContain(TEST_HOME);
      expect(body.error.message).not.toMatch(/\.db\b/);
    } finally {
      await server.close();
    }
  });

  test("an execution-only list serves its rows without reading collaboration", async () => {
    const { dir, context } = await workspace("collaboration-optional-");
    unlinkSync(resolveCollaborationLocation(context).dbPath);
    const server = await start(dir);
    try {
      const res = await raw(new URL("/api/workflows", server.url).href);
      expect(res.status).toBe(200);
      const envelope = JSON.parse(res.body) as {
        data: { items: unknown[]; total: number };
        storeRevision: number | null;
        collaboration: { completeness: string; code: string } | null;
        execution: unknown;
      };
      expect(Array.isArray(envelope.data.items)).toBe(true);
      expect(envelope.data.total).toBe(envelope.data.items.length);
      expect(envelope.collaboration).toBeNull();
      expect(envelope.storeRevision).toBeNull();
      expect(envelope.execution).not.toBeNull();
    } finally {
      await server.close();
    }
  });
});

describe("dashboard runtime view", () => {
  let server: RunningDashboard;
  beforeAll(async () => {
    const { dir, context } = await workspace("runtime-");
    for (const id of ["wf-runtime-a", "wf-runtime-b", "wf-runtime-c"]) await declareWorkflow(context, id);
    server = await start(dir);
  });
  afterAll(() => server.close());

  test("GET /api/runtime answers one page of the current execution graph", async () => {
    const first = await raw(new URL("/api/runtime?limit=2", server.url).href);
    expect(first.status).toBe(200);
    const firstEnvelope = JSON.parse(first.body) as {
      data: {
        items: Array<{ id: string; type: string; status: string; plans: unknown[] }>;
        total: number;
        terminalUnregistered: unknown[];
        terminalAdoptions: unknown[];
      };
      storeRevision: number | null;
      collaboration: unknown;
      execution: { asOf: string; revision: number };
      projection: { observed: boolean; generation: number | null };
    };
    // see packages/engine/src/domains/workflow/execution-store.ts - The registry order is creation order, so the first page is
    // the first two.
    expect(firstEnvelope.data.items.map((item) => item.id)).toEqual(["wf-runtime-a", "wf-runtime-b"]);
    expect(firstEnvelope.data.total).toBe(3);
    expect(firstEnvelope.data.items[0]).toMatchObject({ type: "plan", status: "running", plans: [] });
    expect(firstEnvelope.data.terminalUnregistered).toEqual([]);
    expect(firstEnvelope.data.terminalAdoptions).toEqual([]);
    // see docs/specs/architecture/store-authority.md - Execution-only: the read names its own observation and observes neither
    // the projection nor the collaboration lane.
    expect(typeof firstEnvelope.execution.asOf).toBe("string");
    expect(typeof firstEnvelope.execution.revision).toBe("number");
    expect(firstEnvelope.projection).toMatchObject({ observed: false, generation: null });
    expect(firstEnvelope.collaboration).toBeNull();
    expect(firstEnvelope.storeRevision).toBeNull();

    const last = await raw(new URL("/api/runtime?limit=2&offset=2", server.url).href);
    expect(last.status).toBe(200);
    const lastEnvelope = JSON.parse(last.body) as { data: { items: Array<{ id: string }>; total: number } };
    expect(lastEnvelope.data.total).toBe(3);
    expect(lastEnvelope.data.items.map((item) => item.id)).toEqual(["wf-runtime-c"]);
  });

  test("a query parameter the runtime view does not define is a usage refusal", async () => {
    // see docs/adr/implemented/feature/2026-10-06-dashboard-projects-view.md - `runtime` takes `limit`/`offset` only: a project
    // selector belongs to the collaboration views, so it is refused by name rather than ignored.
    const res = await raw(new URL("/api/runtime?project=proj-a", server.url).href);
    expect(res.status).toBe(400);
    const body = JSON.parse(res.body) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("usage");
    expect(body.error.message).toContain('"project" is not a supported runtime query parameter');
  });
});

describe("dashboard --project selector", () => {
  test("refuses an id that only an issue names, and accepts a registered project item", async () => {
    const { dir, context } = await workspace("project-selector-catalog-");
    // see packages/cli/test/dashboard-server.test.ts - // note: An issue-only project id is listed by the `projects` view with a synthesized item, but no
    // catalog row backs it.
    await captureIssue(context, {
      projectId: "issue-only-project",
      title: "captured against an unregistered project",
      severity: "low",
      kind: "bug",
      impact: "i",
      acceptance: "a",
      sourceIdentity: "dashboard/selector",
      rootCauseKey: "dashboard.selector",
      acceptanceKey: "dashboard.selector.accepted",
      occurrenceKey: "dashboard-selector-occurrence",
      sourceKind: "review",
      location: "packages/cli/test/dashboard-server.test.ts",
      observedBehavior: "the selector accepted an issue-only id",
      evidence: ["fixture"],
      discoveredAt: RECORDED_AT,
    }, { actor: "project-manager", operationId: "capture-issue-only-project" });
    await expect(start(dir, { project: "issue-only-project" })).rejects.toThrow(/no project row exists/);

    // see packages/cli/test/dashboard-server.test.ts - // invariant: A registered project row is the accepted selector.
    await registerProject(
      context,
      { projectId: "registered-project", title: "Registered", relativePath: "registered-project" },
      { operationId: "dashboard-selector-project" },
    );
    const server = await start(dir, { project: "registered-project" });
    await server.close();
  });
});

describe("the milestone write route", () => {
  /** see packages/cli/test/dashboard-server.test.ts - The store revision the page would have observed from its overview read. */
  async function observedRevision(context: StoreContext, projectId: string): Promise<number> {
    const envelope = await withStoreRead(context, {
      view: "milestones",
      needsProjection: false,
      documents: "not-requested",
      collaboration: { scope: { kind: "milestone", key: projectId }, required: true, projectIds: [projectId] },
      execution: "not-requested",
      run: () => ({ data: null }),
    } as never);
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      return (lane.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
    } finally {
      lane.close();
      void envelope;
    }
  }

  async function post(dir: string, body: Record<string, unknown>) {
    const server = await start(dir);
    try {
      return await raw(new URL("/api/milestones", server.url).href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } finally {
      await server.close();
    }
  }

  test("creates and updates a milestone under the observed revision, refusing a stale one", async () => {
    const { dir, context } = await workspace("milestone-write-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "milestone-write-project" },
    );
    const revision = await observedRevision(context, "proj-a");

    const created = await post(dir, {
      verb: "create",
      projectId: "proj-a",
      input: { name: "First", effortSessions: 3, ordinal: 0 },
      operationId: "op-create",
      expectedStoreRevision: revision,
    });
    expect(created.status).toBe(200);
    const receipt = JSON.parse(created.body) as { data: { milestoneId: string; revision: number; storeRevision: number } };
    expect(receipt.data.revision).toBe(1);
    expect(receipt.data.storeRevision).toBe(revision + 1);

    // see packages/cli/test/dashboard-server.test.ts - // A write that observed the PRE-write revision is refused with the engine's
    // own conflict code — never applied, never silently retried.
    const stale = await post(dir, {
      verb: "update",
      projectId: "proj-a",
      milestoneId: receipt.data.milestoneId,
      patch: { name: "Renamed" },
      operationId: "op-stale",
      expectedStoreRevision: revision,
    });
    // see packages/commands/src/dashboard/server.ts - a CAS conflict is 409, so the caller re-reads and retries.
    expect(stale.status).toBe(409);
    const refusal = JSON.parse(stale.body) as { error: { code: string; message: string } };
    expect(refusal.error.code).toBe("milestone.revision-conflict");

    const updated = await post(dir, {
      verb: "update",
      projectId: "proj-a",
      milestoneId: receipt.data.milestoneId,
      patch: { name: "Renamed" },
      operationId: "op-update",
      expectedStoreRevision: receipt.data.storeRevision,
    });
    expect(updated.status).toBe(200);
    expect((JSON.parse(updated.body) as { data: { revision: number } }).data.revision).toBe(2);
  });

  test("a project-scoped start and a milestone write survive an unreadable corpus", async () => {
    const { dir, context } = await workspace("milestone-write-broken-corpus-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "broken-corpus-project" },
    );
    // see packages/commands/src/dashboard/server.ts - the project check reads no document fact.
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n[config]\nknowledge_dir=docs/knowledge\n");
    symlinkSync(join(dir, "docs"), join(dir, "docs", "knowledge"));
    const revision = await observedRevision(context, "proj-a");

    const server = await start(dir, { project: "proj-a" });
    try {
      const created = await raw(new URL("/api/milestones", server.url).href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          verb: "create",
          projectId: "proj-a",
          input: { name: "Survivor", effortSessions: null, ordinal: 0 },
          operationId: "op-broken-corpus",
          expectedStoreRevision: revision,
        }),
      });
      expect(created.status).toBe(200);
    } finally {
      await server.close();
    }
  });

  test("assigns an issue to a milestone and retires it under the observed revision", async () => {
    const { dir, context } = await workspace("milestone-assign-retire-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "milestone-assign-project" },
    );
    await seedIssue(context, "Assignable offer", "low");
    const projectRevision = await observedRevision(context, "proj-a");

    const created = await post(dir, {
      verb: "create",
      projectId: "proj-a",
      input: { name: "Sprint", effortSessions: null, ordinal: 0 },
      operationId: "op-assign-create",
      expectedStoreRevision: projectRevision,
    });
    expect(created.status).toBe(200);
    const milestone = (JSON.parse(created.body) as { data: { milestoneId: string; storeRevision: number } }).data;

    // see packages/cli/test/dashboard-server.test.ts - // The offer the picker renders is the project's OPEN issue page: the issue and
    // the revision the assignment must hash come from the SAME read the page makes.
    const issues = await listIssues(context, { disposition: "open", projectId: "proj-a", limit: 50, offset: 0 });
    const offered = issues.items.find((item) => item.title === "Assignable offer");
    if (offered === undefined) throw new Error("the seeded issue must be offered");

    const assigned = await post(dir, {
      verb: "assign",
      projectId: "proj-a",
      issueId: offered.id,
      milestoneId: milestone.milestoneId,
      issueRevision: offered.revision,
      operationId: "op-assign",
      expectedStoreRevision: milestone.storeRevision,
    });
    expect(assigned.status).toBe(200);
    const afterAssign = (JSON.parse(assigned.body) as { data: { storeRevision: number } }).data;
    const after = await listIssues(context, { disposition: "open", projectId: "proj-a", limit: 50, offset: 0 });
    const assignedRow = after.items.find((item) => item.id === offered.id);
    expect(assignedRow?.milestoneId).toBe(milestone.milestoneId);
    // see packages/cli/test/dashboard-server.test.ts - // The assignment moved the issue's own revision, so the picker's next observation differs.
    expect(assignedRow?.revision).not.toBe(offered.revision);

    // see packages/cli/test/dashboard-server.test.ts - // Retire (remove) the now non-empty milestone: the engine refuses in place, the
    // route passes the refusal through, and the message names the real cause.
    const retire = await post(dir, {
      verb: "remove",
      projectId: "proj-a",
      milestoneId: milestone.milestoneId,
      operationId: "op-retire",
      expectedStoreRevision: afterAssign.storeRevision,
    });
    expect(retire.status).toBe(500);
    expect((JSON.parse(retire.body) as { error: { code: string } }).error.code).toMatch(/milestone\./);
  });

  test("retires an EMPTY milestone successfully, and the overview read no longer carries it", async () => {
    const { dir, context } = await workspace("milestone-retire-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "milestone-retire-project" },
    );
    const revision = await observedRevision(context, "proj-a");
    const created = await post(dir, {
      verb: "create",
      projectId: "proj-a",
      input: { name: "Empty sprint", effortSessions: null, ordinal: 0 },
      operationId: "op-retire-create",
      expectedStoreRevision: revision,
    });
    const milestone = (JSON.parse(created.body) as { data: { milestoneId: string; storeRevision: number } }).data;
    const server = await start(dir);
    try {
      const before = await raw(new URL("/api/overview?project=proj-a", server.url).href);
      expect(before.status).toBe(200);
      const beforeMilestones = (JSON.parse(before.body) as { data: { milestones: { data: { milestones: Array<{ milestoneId: string }> } } } })
        .data.milestones.data.milestones;
      expect(beforeMilestones.map((row) => row.milestoneId)).toContain(milestone.milestoneId);

      const retired = await post(dir, {
        verb: "remove",
        projectId: "proj-a",
        milestoneId: milestone.milestoneId,
        operationId: "op-retire",
        expectedStoreRevision: milestone.storeRevision,
      });
      expect(retired.status).toBe(200);
      expect((JSON.parse(retired.body) as { data: { changed: boolean } }).data.changed).toBe(true);

      // see packages/cli/test/dashboard-server.test.ts - // The re-read the page performs no longer carries it.
      const after = await raw(new URL("/api/overview?project=proj-a", server.url).href);
      const afterMilestones = (JSON.parse(after.body) as { data: { milestones: { data: { milestones: Array<{ milestoneId: string }> } } } })
        .data.milestones.data.milestones;
      expect(afterMilestones).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  test("the dashboard host's own read/write loop re-reads after a conflict and keeps the typed draft", async () => {
    // see packages/cli/test/dashboard-server.test.ts - // Drives the SHIPPED host pair — `readProjectMilestones` + `writeMilestone` —
    // exactly as `ProjectDetailDestination` does, over the real loopback server:
    // the read that renders the forms supplies the revision, the write carries it,
    // a conflict triggers the host's re-read, and the draft kept outside the read's
    // subtree survives that re-read and lands on the retry.
    const { createMilestoneDraftStore, milestoneDraftTargetKey, readProjectMilestones, writeMilestone } = await import(
      "../web/projects-data.ts"
    );
    const { dir, context } = await workspace("milestone-host-loop-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "milestone-host-project" },
    );
    const server = await start(dir);
    try {
      // see packages/cli/test/dashboard-server.test.ts - // The page's first action is a create; the milestone must exist for the forms.
      const projectRevision = await observedRevision(context, "proj-a");
      const created = await post(dir, {
        verb: "create",
        projectId: "proj-a",
        input: { name: "Original", effortSessions: null, ordinal: 0 },
        operationId: "op-host-create",
        expectedStoreRevision: projectRevision,
      });
      const milestone = (JSON.parse(created.body) as { data: { milestoneId: string } }).data;

      // see packages/cli/test/dashboard-server.test.ts - // The browser's `fetch`, against the real server and its token boundary.
      const token = new URL(server.url).searchParams.get("token")!;
      const origin = `http://127.0.0.1:${new URL(server.url).port}`;
      const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
        const raw = String(input);
        const url = raw.startsWith("/") ? `${origin}${raw}${raw.includes("?") ? "&" : "?"}token=${token}` : raw;
        return fetch(url, init);
      }) as unknown as typeof fetch;

      // see packages/cli/test/dashboard-server.test.ts - // The read that renders the forms: the observed revision rides its envelope.
      const first = await readProjectMilestones(fetchImpl, "proj-a");
      expect(first.status).toBe("ready");
      if (first.status !== "ready") return;

      // see packages/cli/test/dashboard-server.test.ts - // Another writer moves the store between the read and the write.
      await updateMilestone(context, "proj-a", milestone.milestoneId, { name: "Moved elsewhere" }, {
        operationId: "op-host-other",
        expectedStoreRevision: first.storeRevision as number,
      });

      // see packages/cli/test/dashboard-server.test.ts - // The operator's draft lives OUTSIDE the read's subtree — the host's store.
      const drafts = createMilestoneDraftStore();
      const target = milestoneDraftTargetKey("proj-a", milestone.milestoneId);
      drafts.write(target, { name: "Typed in the editor", effort: "4" });

      const stale = await writeMilestone(fetchImpl, {
        verb: "update",
        projectId: "proj-a",
        milestoneId: milestone.milestoneId,
        patch: { name: "Typed in the editor" },
        operationId: "op-host-stale",
        expectedStoreRevision: first.storeRevision as number,
      });
      expect(stale).toMatchObject({ status: "refused", code: "milestone.revision-conflict" });

      // see packages/cli/test/dashboard-server.test.ts - // The host's re-read (the conflict's own follow-up) answers the FRESH revision.
      const second = await readProjectMilestones(fetchImpl, "proj-a");
      expect(second.status).toBe("ready");
      if (second.status !== "ready") return;
      expect(second.storeRevision).not.toBe(first.storeRevision);
      // see packages/cli/test/dashboard-server.test.ts - // ...and the draft the operator typed survived that re-read untouched.
      expect(drafts.read(target)).toMatchObject({ name: "Typed in the editor", effort: "4" });

      // see packages/cli/test/dashboard-server.test.ts - // The retry at the fresh revision carries the draft's text and lands.
      const retried = await writeMilestone(fetchImpl, {
        verb: "update",
        projectId: "proj-a",
        milestoneId: milestone.milestoneId,
        patch: { name: drafts.read(target)!.name },
        operationId: "op-host-retry",
        expectedStoreRevision: second.storeRevision as number,
      });
      expect(retried.status).toBe("ok");
      const settled = await readProjectMilestones(fetchImpl, "proj-a");
      expect(settled.status).toBe("ready");
      if (settled.status !== "ready") return;
      expect(settled.milestones.kind).toBe("populated");
      if (settled.milestones.kind !== "populated") return;
      expect(settled.milestones.value.milestones.map((row) => row.name)).toEqual(["Typed in the editor"]);
    } finally {
      await server.close();
    }
  });

  test("a conflict re-read re-arms the write and the operator's draft survives it", async () => {
    const { dir, context } = await workspace("milestone-conflict-draft-");
    await registerProject(
      context,
      { projectId: "proj-a", title: "Project A", relativePath: "proj-a" },
      { operationId: "milestone-conflict-project" },
    );
    const staleRevision = await observedRevision(context, "proj-a");
    const created = await post(dir, {
      verb: "create",
      projectId: "proj-a",
      input: { name: "Original", effortSessions: null, ordinal: 0 },
      operationId: "op-conflict-create",
      expectedStoreRevision: staleRevision,
    });
    const milestone = (JSON.parse(created.body) as { data: { milestoneId: string; storeRevision: number } }).data;

    // see packages/cli/test/dashboard-server.test.ts - // Another writer moves the store between the page's read and its write.
    await updateMilestone(context, "proj-a", milestone.milestoneId, { name: "Moved by another writer" }, {
      operationId: "op-other-writer",
      expectedStoreRevision: milestone.storeRevision,
    });

    const stale = await post(dir, {
      verb: "update",
      projectId: "proj-a",
      milestoneId: milestone.milestoneId,
      patch: { name: "Typed before the conflict" },
      operationId: "op-conflict",
      expectedStoreRevision: milestone.storeRevision,
    });
    expect(stale.status).toBe(409);
    expect((JSON.parse(stale.body) as { error: { code: string } }).error.code).toBe("milestone.revision-conflict");

    // see packages/cli/test/dashboard-server.test.ts - // The re-read the page performs answers the FRESH revision; the retained draft
    // (what the operator typed) is a pure value the host keeps, so the retry sends
    // exactly it at the new revision and lands.
    const fresh = await observedRevision(context, "proj-a");
    expect(fresh).not.toBe(milestone.storeRevision);
    const retry = await post(dir, {
      verb: "update",
      projectId: "proj-a",
      milestoneId: milestone.milestoneId,
      patch: { name: "Typed before the conflict" },
      operationId: "op-conflict-retry",
      expectedStoreRevision: fresh,
    });
    expect(retry.status).toBe(200);
    const reread = await observedRevision(context, "proj-a");
    expect(reread).toBeGreaterThan(fresh);
  });

  test("the milestone read answers without an execution store", async () => {
    // see packages/engine/src/application/store-read.ts - the milestone body renders with no execution store.
    const { dir, context } = await workspace("milestone-read-no-execution-");
    await registerProject(
      context,
      { projectId: "proj-solo", title: "Solo", relativePath: "proj-solo" },
      { operationId: "milestone-read-solo" },
    );
    const revision = await observedRevision(context, "proj-solo");
    await addMilestone(
      context,
      { projectId: "proj-solo", name: "Ships alone", effortSessions: null, ordinal: 0 },
      { operationId: "solo-milestone", expectedStoreRevision: revision },
    );
    // see packages/engine/src/application/store-read.ts - nothing about the milestone body may depend on the execution authority.
    rmSync(join(dir, ".mstar", "store.db"), { force: true });
    const server = await start(dir);
    try {
      const read = await raw(new URL("/api/milestones?project=proj-solo", server.url).href);
      expect(read.status).toBe(200);
      const body = JSON.parse(read.body) as { data: { milestones: Array<{ name: string }> } };
      expect(body.data.milestones.map((row) => row.name)).toEqual(["Ships alone"]);
    } finally {
      await server.close();
    }
  });

  test("a project selector is checked against its own row, not the whole list", async () => {
    const { dir, context } = await workspace("milestone-selector-scope-");
    await registerProject(
      context,
      { projectId: "proj-wanted", title: "Wanted", relativePath: "proj-wanted" },
      { operationId: "selector-scope-wanted" },
    );
    // see packages/commands/src/dashboard/server.ts - the selector check reads only the requested project's own row.
    const server = await start(dir, { project: "proj-wanted" });
    await server.close();
    // see packages/commands/src/dashboard/server.ts - an id with no project row is still refused.
    await expect(start(dir, { project: "proj-never-registered" })).rejects.toThrow(/no project row exists/);
  });

  test("a slow upload does not hold the queue unrelated reads share", async () => {
    const { dir } = await workspace("milestone-body-deadline-");
    const server = await start(dir);
    const base = new URL(server.url);
    // see packages/commands/src/dashboard/server.ts - the body is read outside the queue, under its own deadline.
    const pending = http.request({
      host: "127.0.0.1",
      port: Number(base.port),
      path: `/api/milestones?token=${base.searchParams.get("token")}`,
      method: "POST",
      headers: { "content-type": "application/json", host: `127.0.0.1:${base.port}` },
    });
    pending.on("error", () => {
      /* see packages/commands/src/dashboard/server.ts - the deadline or the teardown below closes it. */
    });
    pending.write("{");
    try {
      // see packages/commands/src/dashboard/server.ts - an unrelated read answers while that upload is unfinished.
      const read = await Promise.race([
        raw(new URL("/api/projects", server.url).href),
        new Promise<{ status: number }>((resolve) => setTimeout(() => resolve({ status: 0 }), 4_000)),
      ]);
      expect(read.status).toBe(200);
    } finally {
      pending.destroy();
      await server.close();
    }
  });

  test("refuses a body that is not one JSON milestone request", async () => {
    const { dir } = await workspace("milestone-write-bad-body-");
    const notJson = await post(dir, { verb: "nonsense" });
    expect(notJson.status).toBe(400);
    expect((JSON.parse(notJson.body) as { error: { code: string } }).error.code).toBe("usage");
  });

  test("milestone reads answer GET while every API write is refused", async () => {
    const { dir, context } = await workspace("milestone-write-get-");
    await registerProject(
      context,
      { projectId: "proj", title: "Project", relativePath: "proj" },
      { operationId: "milestone-get-project" },
    );
    const server = await start(dir);
    try {
      // see packages/engine/src/application/store-read.ts - GET on the milestone path is the read half and needs no execution store.
      const read = await raw(new URL("/api/milestones?project=proj", server.url).href);
      const body = JSON.parse(read.body) as { data?: { projectId?: string } };
      expect([read.status, body.data?.projectId]).toEqual([200, "proj"]);
      for (const path of ["/api/issues", "/api/projects", "/api/overview"]) {
        const res = await raw(new URL(path, server.url).href, { method: "POST" });
        expect([path, res.status]).toEqual([path, 405]);
      }
    } finally {
      await server.close();
    }
  });
});

describe("the retired roadmap route", () => {
  test("answers an unrouted /api/roadmap with the not-found envelope", async () => {
    const { dir } = await workspace("roadmap-route-retired-");
    const server = await start(dir);
    try {
      const response = await raw(new URL("/api/roadmap?project=any", server.url).href);
      expect(response.status).toBe(404);
      expect((JSON.parse(response.body) as { error: { code: string } }).error.code).toBe("not-found");
    } finally {
      await server.close();
    }
  });
});

describe("workflow detail and the projection generation", () => {
  test("a bookmarked workflow detail answers the published empty generation, never an unavailable record", async () => {
    // ACTIVE disposition: the pre-activation "no published generation"
    // envelope is retired. An ACTIVE authority with no workflows publishes a
    // current empty generation, so a bookmarked id is a structured 404 inside
    // it and the list answers the same fact as an unlisted page.
    const { dir } = await workspace("workflow-unavailable-");
    const server = await start(dir);
    try {
      const res = await raw(new URL("/api/workflows/wf-bookmarked", server.url).href);
      expect(res.status).toBe(404);
      const envelope = JSON.parse(res.body) as { data?: unknown; error?: { code?: string } };
      expect(envelope.data).toBeUndefined();
      expect(envelope.error?.code).toBe("not-found");
      const list = await raw(new URL("/api/workflows", server.url).href);
      expect(list.status).toBe(200);
      expect((JSON.parse(list.body) as { data: { items: unknown[] } }).data.items).toEqual([]);
    } finally {
      await server.close();
    }
  });

  test("a malformed corpus document answers the list routes and fails only the detail it addresses", async () => {
    const { dir, context } = await workspace("corpus-degradation-");
    await declareWorkflow(context, "wf-demo");
    // A malformed knowledge document: no document-backed view addresses that root.
    mkdirSync(join(dir, ".agents", "knowledge"), { recursive: true });
    writeFileSync(join(dir, ".agents", "knowledge", "broken.md"), "---\nsource: {ITERATION_ID}\n---\n");

    const server = await start(dir);
    try {
      for (const route of ["/api/workflows", "/api/iterations", "/api/overview"]) {
        const res = await raw(new URL(route, server.url).href);
        expect({ route, status: res.status }).toEqual({ route, status: 200 });
      }
      const workflows = await raw(new URL("/api/workflows", server.url).href);
      expect((JSON.parse(workflows.body) as { data: { items: Array<{ id: string }> } }).data.items.map((item) => item.id)).toEqual([
        "wf-demo",
      ]);

      // A malformed sibling compass under the root the views do read degrades the list, and only the
      // detail that addresses that document reports the failure.
      mkdirSync(join(dir, ".mstar", "iterations", "iter-broken"), { recursive: true });
      writeFileSync(
        join(dir, ".mstar", "iterations", "iter-broken", "delivery-compass.md"),
        "---\niteration_id: {ITERATION_ID}\nstatus: active\nstart_date: 2026-09-01\n---\n",
      );
      const iterations = await raw(new URL("/api/iterations", server.url).href);
      expect(iterations.status).toBe(200);
      const detail = await raw(new URL("/api/iterations/iter-broken", server.url).href);
      expect(detail.status).toBe(503);
      const refusal = JSON.parse(detail.body) as { error: { code: string; message: string } };
      expect(refusal.error.code).toBe("store.read-corpus-unavailable");
      expect(refusal.error.message).toContain("iter-broken/delivery-compass.md");
    } finally {
      await server.close();
    }
  });

  test("with a published generation an unknown id is still a structured 404", async () => {
    const { dir, context } = await workspace("workflow-published-");
    await declareWorkflow(context, "wf-demo");
    const server = await start(dir);
    try {
      const found = await raw(new URL("/api/workflows/wf-demo", server.url).href);
      expect(found.status).toBe(200);
      expect((JSON.parse(found.body) as { data: { id: string } }).data.id).toBe("wf-demo");
      const missing = await raw(new URL("/api/workflows/wf-absent", server.url).href);
      expect(missing.status).toBe(404);
      const body = JSON.parse(missing.body) as { data?: unknown; error?: { code: string } };
      expect(body.data).toBeUndefined();
      expect(body.error?.code).toBe("not-found");
    } finally {
      await server.close();
    }
  });
});

describe("boundary and lifecycle", () => {

  test("a staged collaboration authority refuses reads with collaboration.not-active (never an empty page)", async () => {
    const { dir, context } = await workspace("staged-");
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      lane.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      lane.close();
    }
    const server = await start(dir);
    try {
      const res = await raw(new URL("/api/issues", server.url).href);
      expect(res.status).toBe(503);
      const body = JSON.parse(res.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("collaboration.not-active");
      expect(body.error.message).not.toContain(dir);
      expect(body.error.message).not.toContain(TEST_HOME);
      expect(body.error.message).not.toMatch(/\.db\b/);
    } finally {
      await server.close();
    }
  });

  test("a missing execution store refuses workflow reads with store.not-initialized", async () => {
    const { dir } = await workspace("missing-");
    for (const name of ["store.db", "store.db-wal", "store.db-shm"]) {
      rmSync(join(dir, ".mstar", name), { force: true });
    }
    const server = await start(dir);
    try {
      const res = await raw(new URL("/api/workflows", server.url).href);
      expect(res.status).toBe(503);
      const body = JSON.parse(res.body) as { error: { code: string } };
      expect(body.error.code).toBe("store.not-initialized");
    } finally {
      await server.close();
    }
  });

  test("an unknown project fails before the server starts", async () => {
    const { dir } = await workspace("project-");
    await expect(startDashboard({ harnessDir: join(dir, ".mstar"), projectId: "no-such-project" })).rejects.toThrow(/Unknown project/);
  });

  test("without --project the served URL carries no selector", async () => {
    const { dir } = await workspace("unscoped-");
    const server = await start(dir);
    try {
      expect(new URL(server.url).searchParams.get("project")).toBeNull();
      expect(new URL(server.url).searchParams.get("token")).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await server.close();
    }
  });

  test("a known project starts, seeds the served URL and scopes the issue list", async () => {
    const { context } = await workspace("scoped-");
    await registerProject(context, {
      projectId: "proj-a", title: "Project A", relativePath: "proj-a",
    }, { operationId: "register-scoped-project" });
    await seedIssue(context, "scoped", "high");
    const server = remember(await startDashboard({ harnessDir: context.harnessDir, projectId: "proj-a" }));
    try {
      // The selector travels in the served URL: the shell parses
      // `location.search` as its initial Issues filter, and `--open` opens
      // exactly this URL, so the seeded filter is the one the browser applies.
      expect(new URL(server.url).searchParams.get("project")).toBe("proj-a");
      const shell = await raw(server.url);
      expect(shell.status).toBe(200);
      expect(withoutHarnessDirectory(shell.body)).toBe(dashboardHtml);
      const res = await raw(new URL("/api/issues?project=proj-a", server.url).href);
      expect(res.status).toBe(200);
      expect((JSON.parse(res.body) as { data: { total: number } }).data.total).toBe(1);
    } finally {
      await server.close();
    }
  });

  test("a port conflict refuses with an actionable message and leaves the other server running", async () => {
    const { dir } = await workspace("conflict-");
    const first = remember(await startDashboard({ harnessDir: join(dir, ".mstar"), port: 0 }));
    try {
      const usedPort = new URL(first.url).port;
      await expect(startDashboard({ harnessDir: join(dir, ".mstar"), port: Number(usedPort) })).rejects.toThrow(/already in use/);
      const stillUp = await raw(new URL("/api/issues", first.url).href);
      expect(stillUp.status).toBe(200); // the empty store answers: the socket is alive
      expect((JSON.parse(stillUp.body) as { data: { total: number } }).data.total).toBe(0);
    } finally {
      await first.close();
    }
  });

  test("close() is idempotent and the socket stops accepting", async () => {
    const { dir } = await workspace("close-");
    const server = remember(await startDashboard({ harnessDir: join(dir, ".mstar") }));
    const url = server.url;
    await server.close();
    await expect(server.close()).resolves.toBeUndefined();
    await expect(raw(new URL("/api/issues", url).href)).rejects.toThrow();
  });

  test("out-of-range ports refuse before listening", async () => {
    for (const port of [-1, 65536, 1.5]) {
      await expect(startDashboard({ harnessDir: ROOT, port })).rejects.toThrow(/--port/);
    }
  });
});

describe("inlined-artifact serving (built CLI, no source asset directory)", () => {
  test(
    "the built CLI artifact serves the bundled assets from a temp packaging context without any asset directory",
    async () => {
      // Build once, then copy ONLY the bundle into a packaging context that has
      // no web/ sources and no assets directory.
      const cliDir = join(import.meta.dir, "..");
      const build = spawnSync("bun", ["run", "build"], { cwd: cliDir, encoding: "utf8" });
      expect(build.status).toBe(0);
      const bundle = join(cliDir, "dist", "mstar-harness.js");
      expect(existsSync(bundle)).toBe(true);
      const packaging = mkdtempSync(join(ROOT, "packaging-"));
      const packaged = join(packaging, "mstar-harness.js");
      const { copyFileSync } = await import("node:fs");
      copyFileSync(bundle, packaged);

      // A real workspace for the CLI process to serve.
      const { dir, context } = await workspace("artifact-");
      await seedIssue(context, "artifact", "high");

      const child = spawn("bun", [packaged, "dashboard", "--port", "0"], {
        cwd: dir,
        env: { ...process.env, HOME: TEST_HOME },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const url = await new Promise<string>((resolve, reject) => {
        let buffer = "";
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => {
          const text = chunk.toString("utf8");
          buffer += text;
          output += text;
          let newline = buffer.indexOf("\n");
          while (newline >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
            try {
              const envelope = JSON.parse(line) as { command?: string; status?: string; message?: string; data?: { url?: string } };
              if (envelope.command !== "dashboard") continue;
              if (envelope.status !== "ok") {
                reject(new Error(`dashboard failed: ${envelope.message ?? "unknown command failure"}`));
                return;
              }
              if (typeof envelope.data?.url === "string") {
                resolve(envelope.data.url);
                return;
              }
            } catch {
              // Ignore non-envelope output; early exit below reports the captured stream.
            }
          }
        });
        child.once("exit", (code) => {
          reject(new Error(`dashboard exited early (${code}); output:\n${output}`));
        });
      });
      expect(new URL(url).searchParams.get("token")).toMatch(/^[0-9a-f-]{36}$/);

      // This test just ran `bun run build`, which regenerates the inlined assets
      // module. Comparing against the module this file imported at load time would
      // compare the *previous* build's bytes with the new build's server — the
      // mismatch that made the first run after any source change fail with no
      // assertion naming the cause. Read the generated module as it is now.
      const generated = (await import(
        new URL("../../commands/src/dashboard/assets.generated.ts", import.meta.url).href
      )) as typeof import("../../commands/src/dashboard/assets.generated");

      try {
        const shell = await raw(url);
        expect(shell.status).toBe(200);
        expect(withoutHarnessDirectory(shell.body)).toBe(generated.dashboardHtml);
        const js = await raw(new URL("/assets/app.js", url).href);
        expect(js.status).toBe(200);
        expect(js.body).toBe(generated.dashboardJs);
        const css = await raw(new URL("/assets/app.css", url).href);
        expect(css.status).toBe(200);
        expect(css.body).toBe(generated.dashboardCss);
        const issues = await raw(new URL("/api/issues", url).href);
        expect(issues.status).toBe(200);
        expect((JSON.parse(issues.body) as { data: { total: number } }).data.total).toBe(1);
      } finally {
        child.kill("SIGTERM");
        const exited = await new Promise<string | null>((resolve) => {
          const timer = setTimeout(() => resolve("timeout"), 10_000);
          child.once("exit", (code) => {
            clearTimeout(timer);
            resolve(code === null ? "signal" : String(code));
          });
        });
        // SIGTERM closes the server once and the CLI exits with the signal's own
        // status (128+15), never the start receipt's 0.
        expect(exited).toBe("143");
        await expect(raw(url)).rejects.toThrow();
        rmSync(packaging, { recursive: true, force: true });
      }
    },
    { timeout: 120_000 },
  );
});
describe("hostile invocation-cwd dotenv", () => {
  test("the built dashboard CLI ignores projection test controls from cwd .env", async () => {
    const { dir, context } = await workspace("hostile-dotenv-");
    const workflowId = "wf-hostile-dotenv";
    const planId = "plan-hostile-dotenv";
    const authority = await readExecutionAuthority(context);
    await createExecutionWorkflow({
      ...context, caller: { role: "coordinator", sessionId: "dashboard-hostile-dotenv", workflowId },
    }, {
      expected: authority.token, operationId: "create-hostile-dotenv-workflow",
      entry: { id: workflowId, type: "plan", started_at: RECORDED_AT, dir: `workflows/${workflowId}` },
      snapshot: {
        schema_version: 1, id: workflowId, type: "plan", status: "running",
        started_at: RECORDED_AT, updated_at: RECORDED_AT,
        plans: [{ id: planId, title: "Hostile dotenv plan", file: `${planId}.md`, status: "Todo" }],
      },
    });
    const initial = await refreshProjections(context);
    const beforeHandle = await openStore(context, "read");
    let before: { revision: number; generation: number; planRows: Record<string, unknown>[] };
    try {
      before = {
        revision: (beforeHandle.db.prepare("select revision from store_meta where id = 1").get() as { revision: number }).revision,
        generation: (beforeHandle.db.prepare("select generation from projection_meta where id = 1").get() as { generation: number }).generation,
        planRows: beforeHandle.db.prepare("select * from projection_plans order by plan_id").all() as Record<string, unknown>[],
      };
    } finally { beforeHandle.close(); }
    expect(initial.generation).toBe(before.generation);
    expect(before.planRows.map((row) => row.plan_id)).toEqual([planId]);

    const churn = JSON.stringify({ kind: "update-row", workflowId, planId });
    // why: The hostile `.env` sits in the fixture checkout's own root: the fixed
    // root comes from `<dir>/.mstar` via Git, and a retired `MSTAR_HARNESS_DIR`
    // pin (here a decoy root with no store) must not redirect it.
    const decoy = join(ROOT, "hostile-decoy-root");
    mkdirSync(join(decoy, ".mstar"), { recursive: true });
    writeFileSync(join(dir, ".env"), [
      "MSTAR_STORE_TEST_RUNNER=1",
      `MSTAR_PROJECTION_DB_CHURN='${churn}'`,
      "MSTAR_PROJECTION_TEST_AUTHORITY_READ_ERROR=induced",
      `MSTAR_HARNESS_DIR=${join(decoy, ".mstar")}`,
      "",
    ].join("\n"));
    const env = { ...process.env, HOME: TEST_HOME };
    for (const key of ["MSTAR_STORE_TEST_RUNNER", "MSTAR_PROJECTION_DB_CHURN", "MSTAR_PROJECTION_TEST_AUTHORITY_READ_ERROR", "MSTAR_HARNESS_DIR"]) delete env[key];

    const cliDir = join(import.meta.dir, "..");
    const bundle = join(cliDir, "dist", "mstar-harness.js");
    expect(existsSync(bundle)).toBe(true);
    // why: The child runs from the fixture checkout, so the only root it can serve
    // is `<dir>/.mstar`; the decoy pin in the cwd `.env` must be ignored.
    const child = spawn("bun", [bundle, "dashboard", "--port", "0"], {
      cwd: dir, env, stdio: ["ignore", "pipe", "pipe"],
    });
    let dashboardUrl: string | undefined;
    try {
      dashboardUrl = await new Promise<string>((resolve, reject) => {
        let buffer = "";
        let output = "";
        const timer = setTimeout(() => reject(new Error(`dashboard startup timed out; output: ${output}`)), 10_000);
        child.stdout.on("data", (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          let newline = buffer.indexOf("\n");
          while (newline >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
            try {
              const envelope = JSON.parse(line) as { command?: string; status?: string; data?: { url?: string }; message?: string };
              if (envelope.command !== "dashboard") continue;
              if (envelope.status !== "ok" || typeof envelope.data?.url !== "string") {
                clearTimeout(timer);
                reject(new Error(`dashboard failed: ${envelope.message ?? "no URL returned"}`));
                return;
              }
              clearTimeout(timer);
              resolve(envelope.data.url);
              return;
            } catch {
              output += `${line}\n`;
            }
          }
        });
        child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
        child.once("error", (error) => { clearTimeout(timer); reject(error); });
        child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`dashboard exited early (${code}); output: ${output}`)); });
      });
      const apiUrl = new URL("/api/workflows", dashboardUrl);
      apiUrl.searchParams.set("token", new URL(dashboardUrl).searchParams.get("token")!);
      // Bound the real HTTP request independently of the process startup and shutdown bounds.
      const response = await fetch(apiUrl, { signal: AbortSignal.timeout(10_000) });
      expect(response.status).toBe(200);
      const envelope = await response.json() as { projection: { freshness: string; generation: number }; data: { items: Array<{ id: string }> } };
      expect(envelope.projection.freshness).toBe("current");
      expect(envelope.projection.generation).toBe(before.generation);
      expect(envelope.data.items.map((item) => item.id)).toEqual([workflowId]);
    } finally {
      child.kill("SIGTERM");
      const exit = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => resolve("timeout"), 10_000);
        child.once("exit", (code) => { clearTimeout(timer); resolve(code === null ? "signal" : String(code)); });
      });
      if (exit === "timeout") child.kill("SIGKILL");
    }

    const afterHandle = await openStore(context, "read");
    try {
      const after = {
        revision: (afterHandle.db.prepare("select revision from store_meta where id = 1").get() as { revision: number }).revision,
        generation: (afterHandle.db.prepare("select generation from projection_meta where id = 1").get() as { generation: number }).generation,
        planRows: afterHandle.db.prepare("select * from projection_plans order by plan_id").all() as Record<string, unknown>[],
      };
      expect(after).toEqual(before);
    } finally { afterHandle.close(); }
  }, { timeout: 60_000 });
});

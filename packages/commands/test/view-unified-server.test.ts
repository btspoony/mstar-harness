import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  ARTIFACT_MANIFEST_FILE,
  packArtifactBundle,
  unpackArtifactBundle,
  type ArtifactManifest,
  type ArtifactSection,
} from "@mstar-harness/engine/artifact";
import { resolveCollaborationLocation } from "@mstar-harness/engine/kernel";
import { executeCommand } from "../src/definitions.js";
import type { CommandEffects, InvocationContext } from "../src/types.js";
import { parseTrustProxy } from "../src/view/security.js";
import { startView, type RunningView, type StartViewOptions } from "../src/view/server.js";
import { isSameSiteFrameAncestor, openArtifactBundle, parseFrameAncestors, probeCollaboration } from "../src/view/unified.js";
import {
  cookieFor,
  field,
  makeHarnessDir,
  openViewSession,
  postDecision,
  request,
  sessionRequest,
  writeFile,
  type RawResponse,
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

function makeHarness(): string {
  const harnessDir = makeHarnessDir("mstar-view-unified-", cleanup);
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

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, ...rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
}

function expectNoStoreDb(root: string): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    expect(entry.name).not.toBe("store.db");
    if (entry.isDirectory()) expectNoStoreDb(join(root, entry.name));
  }
}

async function withPrivateTmp<T>(run: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-private-tmp-")));
  cleanup.push(dir);
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  try {
    return await run(dir);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
}

function invocationContext(effects: CommandEffects): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects,
  };
}

type BundleFixture = {
  root: string;
  bundlePath: string;
  manifest: ArtifactManifest;
};

function makeBundleFixture(role: "owner-full" | "blind-verifier" = "owner-full"): BundleFixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-unified-bundle-")));
  cleanup.push(root);
  const anchor = join(root, "anchor");
  const evidence = join(root, "ev");
  writeTree(anchor, {
    "goal-contract.md": "# Goal\nShip the portable bundle.\n",
    "screenshot.png": "png-bundle",
    "prototypes/p.html": "<!doctype html><html><body>proto</body></html>\n",
  });
  writeTree(evidence, { "base/check.txt": "base evidence\n" });
  const decisionsDir = join(root, "decisions");
  mkdirSync(decisionsDir, { recursive: true });
  const decisionsPath = join(decisionsDir, "owner-decisions.md");
  writeFileSync(decisionsPath, "# Decisions\nOD-004\n", "utf8");
  const tamperDir = join(root, "tamperLock");
  mkdirSync(tamperDir, { recursive: true });
  const tamperPath = join(tamperDir, "locked-paths.json");
  writeFileSync(tamperPath, JSON.stringify({ locked: ["a"] }), "utf8");
  const bundlePath = join(root, "bundle");
  const result = packArtifactBundle({
    out: bundlePath,
    role,
    sources: { anchor, evidence: [evidence], decisions: [decisionsPath], tamperLock: [tamperPath] },
    sourceRepo: "acme/demo",
    sourceRef: "abc123",
    now: "2026-12-27T00:00:00.000Z",
  });
  return { root, bundlePath, manifest: result.manifest };
}

function contaminateBundle(bundleDir: string, relPath: string, content: string, section: ArtifactSection): void {
  const target = join(bundleDir, ...relPath.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
  const manifestPath = join(bundleDir, ARTIFACT_MANIFEST_FILE);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ArtifactManifest;
  const bytes = Buffer.from(content, "utf8");
  const entries = [
    ...manifest.entries,
    { path: relPath, section, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const sections = { ...manifest.sections, [section]: [...manifest.sections[section], relPath].sort() };
  writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, entries, sections }, null, 2)}\n`, "utf8");
}

async function startViewError(options: StartViewOptions): Promise<Error & Record<string, unknown>> {
  let started: RunningView | undefined;
  try {
    started = await startView(options);
  } catch (error) {
    if (error instanceof Error) return error as Error & Record<string, unknown>;
    throw error;
  }
  running.push(started);
  throw new Error("expected startView to refuse");
}

function refusalError(run: () => unknown): Error & Record<string, unknown> {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error as Error & Record<string, unknown>;
    throw error;
  }
  throw new Error("expected the operation to refuse");
}

function makeProbeWorkspace(): { harnessDir: string; homeDir: string; dbPath: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-probe-")));
  cleanup.push(dir);
  const remote = "https://github.com/acme/view-probe.git";
  const git = (args: string[]): void => {
    execFileSync("git", args, { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
  };
  git(["init", "-q"]);
  git(["remote", "add", "origin", remote]);
  git(["config", `url.${dir}.insteadOf`, remote]);
  writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n", "utf8");
  const harnessDir = join(dir, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const homeDir = join(dir, "home");
  mkdirSync(homeDir, { recursive: true });
  const dbPath = resolveCollaborationLocation({ harnessDir }, { userHome: homeDir }).dbPath;
  return { harnessDir, homeDir, dbPath };
}

function writeWalShapedDb(dbPath: string): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  const bytes = Buffer.alloc(4096);
  bytes.write("SQLite format 3\u0000", 0, "latin1");
  bytes[18] = 2;
  bytes[19] = 2;
  writeFileSync(dbPath, bytes);
}

describe("same-site frame-ancestors matching", () => {
  test("accepts exact host and loopback aliases, rejects sibling subdomains and scheme changes", () => {
    expect(isSameSiteFrameAncestor("127.0.0.1", "http://127.0.0.1:3000")).toBe(true);
    expect(isSameSiteFrameAncestor("127.0.0.1", "http://localhost:3000")).toBe(true);
    expect(isSameSiteFrameAncestor("app.example.com", "http://app.example.com:8080")).toBe(true);
    expect(isSameSiteFrameAncestor("app.example.com", "http://other.example.com")).toBe(false);
    expect(isSameSiteFrameAncestor("127.0.0.1", "https://127.0.0.1:3000")).toBe(false);
  });
});

describe("frame-ancestors parsing", () => {
  test("accepts 'self' and explicit http(s) origins, deduping while preserving order", () => {
    expect(parseFrameAncestors("'self'")).toEqual({ ok: true, value: "'self'" });
    expect(parseFrameAncestors("self")).toEqual({ ok: true, value: "'self'" });
    const parsed = parseFrameAncestors(
      "https://app.example.com, 'self', self, https://app.example.com, http://127.0.0.1:4310, http://localhost:3000",
    );
    expect(parsed).toEqual({
      ok: true,
      value: "https://app.example.com 'self' http://127.0.0.1:4310 http://localhost:3000",
    });
  });

  test("refuses wildcard, CSP keywords, empty entries, and malformed origins with recovery", () => {
    for (const raw of [
      "",
      "*",
      "'none'",
      "'unsafe-inline'",
      "https://app.example.com/path",
      "https://app.example.com?x=1",
      "https://*.example.com",
      "ftp://example.com",
      "https://app.example.com:70000",
      "not-a-url",
      "SELF",
      "https://app.example.com,",
      ",https://app.example.com",
      "https://app.example.com,,https://other.example.com",
    ]) {
      const parsed = parseFrameAncestors(raw);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) throw new Error(`expected ${JSON.stringify(raw)} to be refused`);
      expect(parsed.message.length).toBeGreaterThan(0);
      expect(parsed.recovery).toContain("mstar view serve");
      expect(parsed.recovery).toContain("--frame-ancestors");
    }
  });
});

describe("embed shell and frame-ancestors CSP", () => {
  test("defaults to frame-ancestors 'none' without embed attributes when neither is configured", async () => {
    const session = await openViewSession(running, { harnessDir: makeHarness(), port: 0, bind: "127.0.0.1", lang: "en" });
    const csp = String(session.shell.headers["content-security-policy"]);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(session.html).not.toContain("data-ms-embed");
    expect(session.html).not.toContain("data-ms-locked");
  });

  test("embed alone defaults frame-ancestors to 'self' and injects embed and locked attributes", async () => {
    const session = await openViewSession(running, {
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "sidebar",
    });
    const rootCsp = String(session.shell.headers["content-security-policy"]);
    expect(rootCsp).toContain("frame-ancestors 'self'");
    expect(rootCsp).not.toContain("frame-ancestors 'none'");
    expect(session.html).toContain('data-ms-embed="sidebar"');
    expect(session.html).not.toContain("data-ms-locked");

    const deeplink = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo" });
    expect(deeplink.status).toBe(200);
    expect(String(deeplink.headers["content-security-policy"])).toContain("frame-ancestors 'self'");
    expect(deeplink.body).toContain('data-ms-embed="sidebar"');
    expect(deeplink.body).toContain('data-ms-locked="1"');

    const fullRoot = await sessionRequest(session, { path: "/?full=1" });
    expect(fullRoot.status).toBe(200);
    expect(fullRoot.body).not.toContain("data-ms-embed");
    expect(fullRoot.body).not.toContain("data-ms-locked");

    const fullDeeplink = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo?full=1" });
    expect(fullDeeplink.status).toBe(200);
    expect(fullDeeplink.body).not.toContain("data-ms-embed");
    expect(fullDeeplink.body).toContain('data-ms-locked="1"');
  });

  test("explicit same-site frame-ancestors allowlist applies to outer HTML and sandbox while assets keep their CSP", async () => {
    const session = await openViewSession(running, {
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      frameAncestors: ["http://127.0.0.1:3000", "'self'"],
    });
    const expected = "frame-ancestors http://127.0.0.1:3000 'self'";
    expect(String(session.shell.headers["content-security-policy"])).toContain(expected);
    expect(session.html).toContain('data-ms-embed="panel"');

    const deeplink = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo" });
    expect(String(deeplink.headers["content-security-policy"])).toContain(expected);

    for (const assetPath of ["/assets/app.js", "/assets/styles.css"]) {
      const asset = await sessionRequest(session, { path: assetPath });
      expect(asset.status).toBe(200);
      const assetCsp = String(asset.headers["content-security-policy"]);
      expect(assetCsp).toContain("frame-ancestors 'none'");
      expect(assetCsp).not.toContain("http://127.0.0.1:3000");
    }

    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    if (packets.length === 0) throw new Error("expected packets");
    const capability = prototypeCapability(packets[0]);
    const sandbox = await request(session.port, {
      path: `/sandbox/${capability}/p2.html`,
      headers: { host: `127.0.0.1:${session.port}` },
    });
    expect(sandbox.status).toBe(200);
    const sandboxCsp = String(sandbox.headers["content-security-policy"]);
    expect(sandboxCsp).toContain("sandbox allow-scripts");
    expect(sandboxCsp).toContain(expected);
    expect(sandboxCsp).not.toContain("frame-ancestors 'none'");
  });

  test("trust-proxy validates explicit frame-ancestors against the configured public origin", async () => {
    const trusted = parseTrustProxy("https://review.example.com");
    expect(trusted.ok).toBe(true);
    if (!trusted.ok) return;
    const view = await startView({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      trustProxy: trusted.value,
      frameAncestors: ["https://review.example.com"],
    });
    running.push(view);
    const parsed = new URL(view.url);
    const host = `127.0.0.1:${view.port}`;
    const exchange = await request(view.port, {
      path: `${parsed.pathname}${parsed.search}`,
      headers: { host },
    });
    const cookie = cookieFor(exchange.headers["set-cookie"]);
    const shell = await request(view.port, {
      path: exchange.headers.location ?? "/",
      headers: { host, cookie, "x-forwarded-host": "review.example.com", "x-forwarded-proto": "https" },
    });
    expect(shell.status).toBe(200);
    expect(String(shell.headers["content-security-policy"])).toContain("frame-ancestors https://review.example.com");

    const crossSite = await startViewError({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      trustProxy: trusted.value,
      frameAncestors: ["https://other.example.com"],
    });
    expect(field(crossSite, "code")).toBe("command.invalid-input");
  });

  test("frame-ancestors startup validation accepts the bound host or a configured trusted proxy origin", async () => {
    const trusted = parseTrustProxy("https://review.example.com");
    expect(trusted.ok).toBe(true);
    if (!trusted.ok) return;
    const boundHost = await startView({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      trustProxy: trusted.value,
      frameAncestors: ["http://127.0.0.1:3000"],
    });
    running.push(boundHost);
    expect(boundHost.url.startsWith("http://127.0.0.1:")).toBe(true);

    const refused = await startViewError({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      trustProxy: trusted.value,
      frameAncestors: ["https://untrusted.example.com"],
    });
    expect(field(refused, "code")).toBe("command.invalid-input");
    expect(field(refused, "recovery")).toEqual(expect.stringContaining("same-site"));

    const noProxy = await startViewError({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      frameAncestors: ["https://review.example.com"],
    });
    expect(field(noProxy, "code")).toBe("command.invalid-input");
  });

  test("refuses cross-site frame-ancestors origins with same-site recovery", async () => {
    const error = await startViewError({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      frameAncestors: ["https://host.example"],
    });
    expect(field(error, "code")).toBe("command.invalid-input");
    expect(error.message).toContain("cross-site");
    const recovery = String(field(error, "recovery"));
    expect(recovery).toContain("same-site");
    expect(recovery).toContain("SameSite=Lax");
    expect(recovery).toContain("--frame-ancestors");
  });

  test("302 token exchange preserves the full query parameter", async () => {
    const view = await startView({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "sidebar",
      target: "notes:2026-12-23/demo",
    });
    running.push(view);
    const parsed = new URL(view.url);
    const token = parsed.searchParams.get("token") ?? "";
    const host = `127.0.0.1:${view.port}`;
    const exchange = await request(view.port, {
      path: `${parsed.pathname}?token=${encodeURIComponent(token)}&full=1`,
      headers: { host },
    });
    expect(exchange.status).toBe(302);
    const location = new URL(String(exchange.headers.location), `http://${host}`);
    expect(location.searchParams.get("full")).toBe("1");
    const cookie = cookieFor(exchange.headers["set-cookie"]);
    const shell = await request(view.port, { path: `${location.pathname}${location.search}`, headers: { host, cookie } });
    expect(shell.status).toBe(200);
    expect(shell.body).not.toContain("data-ms-embed");
    expect(shell.body).toContain('data-ms-locked="1"');
  });

  test("view serve --frame-ancestors self starts and emits quoted 'self' in the outer CSP", async () => {
    const harnessDir = makeHarness();
    const effects = {
      async startView(request: StartViewOptions) {
        const view = await startView(request);
        running.push(view);
        return view;
      },
    } as unknown as CommandEffects;
    const envelope = await executeCommand(
      "view.serve",
      { harness: harnessDir, port: 0, bind: "127.0.0.1", lang: "en", frameAncestors: "self" },
      invocationContext(effects),
    );
    expect(envelope.status).toBe("ok");
    const url = new URL(String(field(field(envelope, "data"), "url")));
    const port = Number(url.port);
    const host = `127.0.0.1:${port}`;
    const exchange = await request(port, { path: `${url.pathname}${url.search}`, headers: { host } });
    const cookie = cookieFor(exchange.headers["set-cookie"]);
    const shell = await request(port, { path: exchange.headers.location ?? "/", headers: { host, cookie } });
    expect(shell.status).toBe(200);
    const csp = String(shell.headers["content-security-policy"]);
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("frame-ancestors self");
  });

  test("startView refuses malformed frame-ancestors before listening", async () => {
    const error = await startViewError({
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      frameAncestors: ["*"],
    });
    expect(field(error, "code")).toBe("command.invalid-input");
    expect(error.message.length).toBeGreaterThan(0);
    expect(String(field(error, "recovery"))).toContain("--frame-ancestors");
  });
});

describe("bundle scope conflicts", () => {
  test("startView refuses --bundle combined with --target or --file before listening", async () => {
    const fixture = makeBundleFixture();
    const harnessDir = makeHarness();
    await withPrivateTmp(async (privateTmp) => {
      for (const extra of [{ target: "notes:2026-12-23/demo" }, { file: "goal-contract.md" }]) {
        const error = await startViewError({
          harnessDir,
          port: 0,
          bind: "127.0.0.1",
          lang: "en",
          bundle: fixture.bundlePath,
          ...extra,
        });
        expect(field(error, "code")).toBe("command.invalid-input");
        expect(error.message).toContain("--bundle");
        expect(error.message).toContain("--target");
        const recovery = String(field(error, "recovery"));
        expect(recovery).toContain("--bundle");
        expect(recovery).toContain("--target");
        expect(recovery).toContain("not both");
      }
      expect(readdirSync(privateTmp)).toEqual([]);
    });
  });

  test("view serve command refuses --bundle combined with --target or --file", async () => {
    const effects = {
      async startView() {
        throw new Error("must not start");
      },
    } as unknown as CommandEffects;
    const context = invocationContext(effects);
    for (const extra of [{ target: "notes:2026-12-23/demo" }, { file: "goal-contract.md" }]) {
      const envelope = await executeCommand("view.serve", { bundle: "/tmp/example-bundle", lang: "en", ...extra }, context);
      expect(envelope.status).toBe("usage");
      expect(envelope.code).toBe("command.invalid-input");
      expect(String(field(envelope, "message"))).toContain("--bundle");
      const recovery = String(field(envelope, "recovery"));
      expect(recovery).toContain("--bundle");
      expect(recovery).toContain("--target");
      expect(recovery).toContain("not both");
    }
  });
});

describe("artifact bundle mode", () => {
  test("starts a bundle listener without an explicit harness directory", async () => {
    const fixture = makeBundleFixture();
    await withPrivateTmp(async (privateTmp) => {
      const session = await openViewSession(running, {
        port: 0,
        bind: "127.0.0.1",
        lang: "en",
        bundle: fixture.bundlePath,
      });
      const packetsRes = await sessionRequest(session, { path: "/api/packets" });
      expect(packetsRes.status).toBe(200);
      const packetsBody = parseJson(packetsRes.body);
      expect(field(packetsBody, "readOnly")).toBe(true);
      expect(field(field(packetsBody, "scope") as Record<string, unknown>, "mode")).toBe("bundle");
      expect(readdirSync(privateTmp)).toHaveLength(1);
    });
  });

  test("serves a verified bundle read-only, exposes its manifest, and removes the temp unpack dir on close", async () => {
    const fixture = makeBundleFixture();
    const harnessDir = makeHarness();
    await withPrivateTmp(async (privateTmp) => {
      const session = await openViewSession(running, {
        harnessDir,
        port: 0,
        bind: "127.0.0.1",
        lang: "en",
        bundle: fixture.bundlePath,
      });
      expect(readdirSync(privateTmp)).toHaveLength(1);

      const manifestRes = await sessionRequest(session, { path: "/api/bundle" });
      expect(manifestRes.status).toBe(200);
      const manifest = parseJson(manifestRes.body);
      expect(manifest).toEqual(fixture.manifest);

      const anonymous = await request(session.port, {
        path: "/api/bundle",
        headers: { host: `127.0.0.1:${session.port}` },
      });
      expect(anonymous.status).toBe(403);

      const packetsRes = await sessionRequest(session, { path: "/api/packets" });
      expect(packetsRes.status).toBe(200);
      const packetsBody = parseJson(packetsRes.body);
      expect(field(packetsBody, "readOnly")).toBe(true);
      const scope = field(packetsBody, "scope") as Record<string, unknown>;
      expect(scope).toEqual({ mode: "bundle", bundleName: basename(fixture.bundlePath) });
      expect(String(field(scope, "bundleName"))).not.toContain(fixture.root);
      expect(field(packetsBody, "capabilities")).toEqual({ collaboration: false, issues: false, milestones: false });
      const packets = packetsOf(packetsRes);
      expect(packets).toHaveLength(1);
      expect(field(packets[0], "root")).toBe("evidence");
      expect(String(field(packets[0], "bundleId"))).toContain(fixture.manifest.bundleId);

      const post = await postDecision(session, {
        bundleId: field(packets[0], "bundleId"),
        decisionKey: "lock-one",
        targetRevision: "r1",
        action: "approve",
      });
      expect(post.status).toBe(403);
      const postRefusal = field(parseJson(post.body), "refusal");
      expect(field(postRefusal, "code")).toBe("view.read-only");
      expect(existsSync(join(harnessDir, "notes/2026-12-23/demo/owner-decisions.md"))).toBe(false);

      await session.view.close();
      await session.view.close();
      expect(readdirSync(privateTmp)).toEqual([]);
    });
    expectNoStoreDb(harnessDir);
    expectNoStoreDb(fixture.root);
  });

  test("serves bundle documents and image assets from canonicalized temporary roots", async () => {
    const fixture = makeBundleFixture();
    const harnessDir = makeHarness();
    const session = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      bundle: fixture.bundlePath,
    });
    const packets = packetsOf(await sessionRequest(session, { path: "/api/packets" }));
    const bundleRel = String(field(packets[0], "relPath"));
    expect(bundleRel.length).toBeGreaterThan(0);

    const docRes = await sessionRequest(session, {
      path: `/api/document?root=evidence&relPath=${encodeURIComponent(`${bundleRel}/anchor/goal-contract.md`)}`,
    });
    expect(docRes.status).toBe(200);
    expect(field(parseJson(docRes.body), "document")).toBeDefined();
    expect(docRes.body).toContain("Ship the portable bundle.");

    const imageRes = await sessionRequest(session, {
      path: `/view/evidence/${encodeURIComponent(bundleRel)}/anchor/screenshot.png`,
    });
    expect(imageRes.status).toBe(200);
    expect(imageRes.body).toBe("png-bundle");

    expectNoStoreDb(harnessDir);
  });

  test("returns 404 view.not-found for /api/bundle outside bundle mode", async () => {
    const session = await openViewSession(running, { harnessDir: makeHarness(), port: 0, bind: "127.0.0.1", lang: "en" });
    const res = await sessionRequest(session, { path: "/api/bundle" });
    expect(res.status).toBe(404);
    const refusal = field(parseJson(res.body), "refusal");
    expect(field(refusal, "code")).toBe("view.not-found");
    expect(String(field(refusal, "recovery")).length).toBeGreaterThan(0);
  });

  test("openArtifactBundle unpacks into temporary roots and cleanup is idempotent", () => {
    const fixture = makeBundleFixture();
    const opened = openArtifactBundle(fixture.bundlePath);
    const tempRoot = dirname(opened.roots.evidence);
    expect(existsSync(opened.roots.evidence)).toBe(true);
    expect(existsSync(join(opened.roots.notes))).toBe(true);
    expect(existsSync(join(opened.roots.iterations))).toBe(true);
    expect(opened.manifest).toEqual(fixture.manifest);
    opened.cleanup();
    opened.cleanup();
    expect(existsSync(opened.roots.evidence)).toBe(false);
    expect(existsSync(tempRoot)).toBe(false);
  });

  test("refuses and cleans up when the unpacked manifest differs from the verified manifest", () => {
    const fixture = makeBundleFixture();
    let tempRoot = "";
    const error = refusalError(() =>
      openArtifactBundle(fixture.bundlePath, {
        unpack(bundlePath, outDir) {
          const result = unpackArtifactBundle(bundlePath, outDir);
          tempRoot = dirname(dirname(result.root));
          const manifest = JSON.parse(readFileSync(result.manifestPath, "utf8")) as ArtifactManifest;
          const role = manifest.role === "owner-full" ? "blind-verifier" : "owner-full";
          writeFileSync(result.manifestPath, `${JSON.stringify({ ...manifest, role }, null, 2)}\n`, "utf8");
          return result;
        },
      }),
    );
    expect(field(error, "code")).toBe("view.bundle-refused");
    expect(field(error, "causeCode")).toBe("manifest-mismatch");
    expect(String(field(error, "recovery"))).toContain("mstar artifact verify");
    expect(error.message).not.toContain(fixture.root);
    expect(tempRoot.length).toBeGreaterThan(0);
    expect(existsSync(tempRoot)).toBe(false);
  });

  test("refuses and cleans up when unpacked manifest metadata differs from the verified manifest", () => {
    const mutations: Array<{ fieldName: "createdAt" | "sourceRepo" | "sourceRef"; value: string }> = [
      { fieldName: "createdAt", value: "2026-12-28T00:00:00.000Z" },
      { fieldName: "sourceRepo", value: "other/repo" },
      { fieldName: "sourceRef", value: "deadbeef" },
    ];
    for (const { fieldName, value } of mutations) {
      const fixture = makeBundleFixture();
      let tempRoot = "";
      const error = refusalError(() =>
        openArtifactBundle(fixture.bundlePath, {
          unpack(bundlePath, outDir) {
            const result = unpackArtifactBundle(bundlePath, outDir);
            tempRoot = dirname(dirname(result.root));
            const manifest = JSON.parse(readFileSync(result.manifestPath, "utf8")) as ArtifactManifest;
            expect(manifest[fieldName]).not.toBe(value);
            writeFileSync(result.manifestPath, `${JSON.stringify({ ...manifest, [fieldName]: value }, null, 2)}\n`, "utf8");
            return result;
          },
        }),
      );
      expect(field(error, "code")).toBe("view.bundle-refused");
      expect(field(error, "causeCode")).toBe("manifest-mismatch");
      expect(String(field(error, "recovery"))).toContain("mstar artifact verify");
      expect(error.message).not.toContain(fixture.root);
      expect(tempRoot.length).toBeGreaterThan(0);
      expect(existsSync(tempRoot)).toBe(false);
    }
  });

  test("preserves the normalized refusal when refusal-path cleanup also fails", () => {
    const fixture = makeBundleFixture();
    let tempRoot = "";
    const error = refusalError(() =>
      openArtifactBundle(fixture.bundlePath, {
        unpack(_bundlePath, outDir) {
          tempRoot = dirname(dirname(outDir));
          throw Object.assign(new Error(`EACCES: permission denied, mkdir '${outDir}'`), { code: "EACCES" });
        },
        removeDir() {
          throw Object.assign(new Error("EACCES: permission denied, rm"), { code: "EACCES" });
        },
      }),
    );
    try {
      expect(field(error, "code")).toBe("view.bundle-refused");
      expect(field(error, "causeCode")).toBe("unpack-failed");
      expect(String(field(error, "recovery"))).toContain("mstar artifact verify");
      expect(error.message).not.toContain(fixture.root);
      expect(error.message).not.toContain(tempRoot);
    } finally {
      if (tempRoot.length > 0) rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("wraps a cleanup-only failure in a safe bundle refusal", () => {
    const fixture = makeBundleFixture();
    const opened = openArtifactBundle(fixture.bundlePath, {
      removeDir() {
        throw Object.assign(new Error("EACCES: permission denied, rm"), { code: "EACCES" });
      },
    });
    const tempRoot = dirname(opened.roots.evidence);
    try {
      const error = refusalError(() => opened.cleanup());
      expect(field(error, "code")).toBe("view.bundle-refused");
      expect(field(error, "causeCode")).toBe("cleanup-failed");
      expect(String(field(error, "recovery")).length).toBeGreaterThan(0);
      expect(error.message).not.toContain(tempRoot);
      expect(error.message).not.toContain(fixture.root);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("normalizes non-artifact unpack failures with a safe message and cleanup", () => {
    const fixture = makeBundleFixture();
    let tempRoot = "";
    const error = refusalError(() =>
      openArtifactBundle(fixture.bundlePath, {
        unpack(_bundlePath, outDir) {
          tempRoot = dirname(dirname(outDir));
          throw Object.assign(new Error(`EACCES: permission denied, mkdir '${outDir}'`), { code: "EACCES" });
        },
      }),
    );
    expect(field(error, "code")).toBe("view.bundle-refused");
    expect(field(error, "causeCode")).toBe("unpack-failed");
    expect(String(field(error, "recovery"))).toContain("mstar artifact verify");
    expect(error.message).not.toContain(fixture.root);
    expect(error.message).not.toContain(tempRoot);
    expect(tempRoot.length).toBeGreaterThan(0);
    expect(existsSync(tempRoot)).toBe(false);
  });

  test("normalizes temporary directory creation failures into a bundle refusal", () => {
    const fixture = makeBundleFixture();
    const blockedTmp = join(fixture.root, "tmp-is-a-file");
    writeFileSync(blockedTmp, "not a directory\n", "utf8");
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = blockedTmp;
    try {
      const error = refusalError(() => openArtifactBundle(fixture.bundlePath));
      expect(field(error, "code")).toBe("view.bundle-refused");
      expect(field(error, "causeCode")).toBe("unpack-failed");
      expect(String(field(error, "recovery"))).toContain("mstar artifact verify");
      expect(error.message).not.toContain(blockedTmp);
      expect(error.message).not.toContain(fixture.root);
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  });

  test("refuses tampered, unlisted, symlinked, path-escaping, and blind-contaminated bundles with exact causes", async () => {
    const harnessDir = makeHarness();
    const variants: Array<{
      name: string;
      role?: "blind-verifier";
      expectedCause: string;
      prepare: (fixture: BundleFixture) => void;
    }> = [
      {
        name: "tampered",
        expectedCause: "artifact.hash-mismatch",
        prepare: (fixture) => {
          const target = join(fixture.bundlePath, "anchor", "goal-contract.md");
          const bytes = Buffer.from(readFileSync(target));
          bytes[0] = bytes[0] === 0x23 ? 0x24 : 0x23;
          writeFileSync(target, bytes);
        },
      },
      {
        name: "unlisted",
        expectedCause: "artifact.unlisted-file",
        prepare: (fixture) => {
          writeFileSync(join(fixture.bundlePath, "anchor", "extra.md"), "# Extra\n", "utf8");
        },
      },
      {
        name: "symlink",
        expectedCause: "artifact.symlink-refused",
        prepare: (fixture) => {
          const decoy = join(fixture.root, "decoy.md");
          writeFileSync(decoy, "# Decoy\n", "utf8");
          const target = join(fixture.bundlePath, "anchor", "goal-contract.md");
          unlinkSync(target);
          symlinkSync(decoy, target);
        },
      },
      {
        name: "path-escape",
        expectedCause: "artifact.path-escape",
        prepare: (fixture) => {
          const manifestPath = join(fixture.bundlePath, ARTIFACT_MANIFEST_FILE);
          const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ArtifactManifest;
          const entries = [
            ...manifest.entries,
            { path: "../escape.md", section: "anchor", size: 0, sha256: "0".repeat(64) },
          ];
          writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, entries }, null, 2)}\n`, "utf8");
        },
      },
      {
        name: "blind-contaminated",
        role: "blind-verifier",
        expectedCause: "artifact.blind-contaminated",
        prepare: (fixture) => {
          contaminateBundle(fixture.bundlePath, "anchor/src/a.ts", "export const answer = 42;\n", "anchor");
        },
      },
    ];
    const prepared = variants.map((variant) => {
      const fixture = makeBundleFixture(variant.role ?? "owner-full");
      variant.prepare(fixture);
      return { variant, fixture };
    });
    await withPrivateTmp(async (privateTmp) => {
      for (const { variant, fixture } of prepared) {
        const error = await startViewError({
          harnessDir,
          port: 0,
          bind: "127.0.0.1",
          lang: "en",
          bundle: fixture.bundlePath,
        });
        expect(field(error, "code")).toBe("view.bundle-refused");
        expect(field(error, "causeCode")).toBe(variant.expectedCause);
        expect(error.message.length).toBeGreaterThan(0);
        const recovery = String(field(error, "recovery"));
        expect(recovery.length).toBeGreaterThan(0);
        expect(recovery).toContain("mstar artifact verify");
        expect(readdirSync(privateTmp)).toEqual([]);
      }
    });
    expectNoStoreDb(harnessDir);
  });

  test("view serve publishes the cause-specific bundle recovery at top level", async () => {
    const harnessDir = makeHarness();
    const effects = {
      async startView() {
        throw Object.assign(new Error("bundle contains a symlink: anchor/link.md"), {
          code: "view.bundle-refused",
          causeCode: "artifact.symlink-refused",
          details: { causeCode: "artifact.symlink-refused" },
          recovery:
            "Replace the symlink with a regular file or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.",
        });
      },
    } as unknown as CommandEffects;
    const envelope = await executeCommand(
      "view.serve",
      { harness: harnessDir, bundle: "/tmp/example-bundle", lang: "en" },
      invocationContext(effects),
    );
    expect(envelope.code).toBe("view.bundle-refused");
    expect(String(field(envelope, "recovery"))).toContain("Replace the symlink");
  });
});

describe("capabilities metadata", () => {
  test("reports collaboration unavailable without creating store.db and disables issues and milestones", async () => {
    const harnessDir = makeHarness();
    expect(await probeCollaboration(harnessDir)).toBe(false);
    expectNoStoreDb(harnessDir);

    const session = await openViewSession(running, { harnessDir, port: 0, bind: "127.0.0.1", lang: "en" });
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    const body = parseJson(res.body);
    expect(field(body, "scope")).toEqual({ mode: "all" });
    expect(field(body, "capabilities")).toEqual({ collaboration: false, issues: false, milestones: false });
    expectNoStoreDb(harnessDir);
  });

  test("probeCollaboration reports an existing WAL-shaped database without creating sidecars", async () => {
    const workspace = makeProbeWorkspace();
    writeWalShapedDb(workspace.dbPath);
    const homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => workspace.homeDir);
    try {
      expect(await probeCollaboration(workspace.harnessDir)).toBe(true);
      expect(readdirSync(dirname(workspace.dbPath))).toEqual(["collaboration.db"]);

      const session = await openViewSession(running, {
        harnessDir: workspace.harnessDir,
        port: 0,
        bind: "127.0.0.1",
        lang: "en",
      });
      const res = await sessionRequest(session, { path: "/api/packets" });
      expect(res.status).toBe(200);
      expect(field(parseJson(res.body), "capabilities")).toEqual({ collaboration: true, issues: true, milestones: true });
      expect(readdirSync(dirname(workspace.dbPath))).toEqual(["collaboration.db"]);
    } finally {
      homeSpy.mockRestore();
    }
  });

  test("probeCollaboration degrades to unavailable for missing or empty databases without creating files", async () => {
    const workspace = makeProbeWorkspace();
    const homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => workspace.homeDir);
    try {
      expect(await probeCollaboration(workspace.harnessDir)).toBe(false);
      expect(existsSync(workspace.dbPath)).toBe(false);
      mkdirSync(dirname(workspace.dbPath), { recursive: true });
      writeFileSync(workspace.dbPath, "");
      expect(await probeCollaboration(workspace.harnessDir)).toBe(false);
      expect(readdirSync(dirname(workspace.dbPath))).toEqual(["collaboration.db"]);
    } finally {
      homeSpy.mockRestore();
    }
  });

  test("disables issues and milestones under --target while keeping target scope metadata", async () => {
    const harnessDir = makeHarness();
    const session = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      file: "goal-contract.md",
    });
    const res = await sessionRequest(session, { path: "/api/packets" });
    expect(res.status).toBe(200);
    const body = parseJson(res.body);
    expect(field(body, "scope")).toEqual({
      mode: "target",
      bundleId: "notes:2026-12-23/demo",
      file: "2026-12-23/demo/goal-contract.md",
    });
    const capabilities = field(body, "capabilities") as Record<string, unknown>;
    expect(field(capabilities, "issues")).toBe(false);
    expect(field(capabilities, "milestones")).toBe(false);
    expect(field(capabilities, "collaboration")).toBe(false);
    expectNoStoreDb(harnessDir);
  });
});

describe("target deeplink member files", () => {
  test("serves a member file path under --target and still refuses a foreign packet deeplink", async () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/other/goal-contract.md", "# Other Packet\n");
    const session = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      target: "notes:2026-12-23/demo",
      file: "goal-contract.md",
    });

    const member = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo/goal-contract.md" });
    expect(member.status).toBe(200);
    expect(member.body).toContain('data-ms-locked="1"');

    const foreign = await sessionRequest(session, { path: "/p/notes/2026-12-23/other" });
    expect(foreign.status).toBe(403);
    expect(field(field(parseJson(foreign.body), "refusal"), "code")).toBe("view.target-out-of-scope");
  });
});

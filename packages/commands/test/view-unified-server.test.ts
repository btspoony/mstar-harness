import { afterEach, describe, expect, test } from "bun:test";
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ARTIFACT_MANIFEST_FILE,
  packArtifactBundle,
  type ArtifactManifest,
  type ArtifactSection,
} from "@mstar-harness/engine/artifact";
import { startView, type RunningView, type StartViewOptions } from "../src/view/server.js";
import { openArtifactBundle, parseFrameAncestors, probeCollaboration } from "../src/view/unified.js";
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

function bundleTempDirs(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith("mstar-view-bundle-"));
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

describe("frame-ancestors parsing", () => {
  test("accepts 'self' and explicit http(s) origins, deduping while preserving order", () => {
    expect(parseFrameAncestors("'self'")).toEqual({ ok: true, value: "'self'" });
    const parsed = parseFrameAncestors(
      "https://app.example.com, 'self', https://app.example.com, http://127.0.0.1:4310, http://localhost:3000",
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

  test("explicit frame-ancestors allowlist applies only to outer HTML while assets and sandbox keep their CSP", async () => {
    const session = await openViewSession(running, {
      harnessDir: makeHarness(),
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      embed: "panel",
      frameAncestors: ["https://host.example", "'self'"],
    });
    const expected = "frame-ancestors https://host.example 'self'";
    expect(String(session.shell.headers["content-security-policy"])).toContain(expected);
    expect(session.html).toContain('data-ms-embed="panel"');

    const deeplink = await sessionRequest(session, { path: "/p/notes/2026-12-23/demo" });
    expect(String(deeplink.headers["content-security-policy"])).toContain(expected);

    for (const assetPath of ["/assets/app.js", "/assets/styles.css"]) {
      const asset = await sessionRequest(session, { path: assetPath });
      expect(asset.status).toBe(200);
      const assetCsp = String(asset.headers["content-security-policy"]);
      expect(assetCsp).toContain("frame-ancestors 'none'");
      expect(assetCsp).not.toContain("https://host.example");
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
    expect(sandboxCsp).toContain("frame-ancestors 'self'");
    expect(sandboxCsp).not.toContain("https://host.example");
    expect(sandboxCsp).not.toContain("frame-ancestors 'none'");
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

describe("artifact bundle mode", () => {
  test("serves a verified bundle read-only, exposes its manifest, and removes the temp unpack dir on close", async () => {
    const fixture = makeBundleFixture();
    const harnessDir = makeHarness();
    const before = new Set(bundleTempDirs());
    const session = await openViewSession(running, {
      harnessDir,
      port: 0,
      bind: "127.0.0.1",
      lang: "en",
      bundle: fixture.bundlePath,
    });
    const created = bundleTempDirs().filter((name) => !before.has(name));
    expect(created.length).toBe(1);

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
    expect(field(packetsBody, "scope")).toEqual({ mode: "bundle" });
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
    for (const name of created) expect(existsSync(join(tmpdir(), name))).toBe(false);
    expectNoStoreDb(harnessDir);
    expectNoStoreDb(fixture.root);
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
    expect(existsSync(opened.roots.evidence)).toBe(true);
    expect(existsSync(join(opened.roots.notes))).toBe(true);
    expect(existsSync(join(opened.roots.iterations))).toBe(true);
    expect(opened.manifest).toEqual(fixture.manifest);
    opened.cleanup();
    opened.cleanup();
    expect(existsSync(opened.roots.evidence)).toBe(false);
  });

  test("refuses tampered, unlisted, symlinked, and blind-contaminated bundles fail-closed", async () => {
    const harnessDir = makeHarness();
    const variants: Array<{ name: string; role?: "blind-verifier"; prepare: (fixture: BundleFixture) => void }> = [
      {
        name: "tampered",
        prepare: (fixture) => {
          writeFileSync(join(fixture.bundlePath, "anchor", "goal-contract.md"), "# Goal\nTampered content.\n", "utf8");
        },
      },
      {
        name: "unlisted",
        prepare: (fixture) => {
          writeFileSync(join(fixture.bundlePath, "anchor", "extra.md"), "# Extra\n", "utf8");
        },
      },
      {
        name: "symlink",
        prepare: (fixture) => {
          symlinkSync(join(fixture.bundlePath, "anchor", "goal-contract.md"), join(fixture.bundlePath, "anchor", "link.md"));
        },
      },
      {
        name: "blind-contaminated",
        role: "blind-verifier",
        prepare: (fixture) => {
          contaminateBundle(fixture.bundlePath, "anchor/src/a.ts", "export const answer = 42;\n", "anchor");
        },
      },
    ];
    for (const variant of variants) {
      const fixture = makeBundleFixture(variant.role ?? "owner-full");
      variant.prepare(fixture);
      const before = new Set(bundleTempDirs());
      const error = await startViewError({
        harnessDir,
        port: 0,
        bind: "127.0.0.1",
        lang: "en",
        bundle: fixture.bundlePath,
      });
      expect(field(error, "code")).toBe("view.bundle-refused");
      expect(error.message.length).toBeGreaterThan(0);
      expect(String(field(error, "causeCode")).length).toBeGreaterThan(0);
      const recovery = String(field(error, "recovery"));
      expect(recovery.length).toBeGreaterThan(0);
      expect(recovery).toContain("mstar artifact verify");
      const leaked = bundleTempDirs().filter((name) => !before.has(name));
      expect(leaked).toEqual([]);
    }
    expectNoStoreDb(harnessDir);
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

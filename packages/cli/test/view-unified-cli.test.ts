import { afterEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { packArtifactBundle, type ArtifactManifest } from "@mstar-harness/engine/artifact";
import { cliEnv } from "./harness";

type PipedChild = ChildProcessByStdio<null, Readable, Readable>;

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_BUNDLE = join(REPO_ROOT, "packages/cli/dist/mstar-harness.js");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Sandbox = Readonly<{ base: string; harness: string; home: string; tmp: string }>;

function createSandbox(prefix: string): Sandbox {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(base);
  const harness = join(base, ".mstar");
  for (const dir of ["notes", "iterations", "evidence"]) mkdirSync(join(harness, dir), { recursive: true });
  const home = join(base, "home");
  const tmp = join(base, "tmp");
  mkdirSync(home, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  return { base, harness, home, tmp };
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

function makeHarness(sandbox: Sandbox): string {
  writeTree(sandbox.harness, {
    "notes/2026-12-23/demo/goal-contract.md": [
      "---",
      "revision: r1",
      "prototype_path: prototypes/p2.html",
      "prototype_revision: p2",
      "decisions:",
      "  - key: lock-one",
      "    title: Lock One",
      "    prompt: Lock direction.",
      "---",
      "# Goal Contract",
      "",
    ].join("\n"),
    "notes/2026-12-23/demo/prototypes/p2.html": "<!doctype html><html><body><h1>Prototype p2</h1></body></html>\n",
  });
  return sandbox.harness;
}

type BundleFixture = Readonly<{ root: string; bundlePath: string; manifest: ArtifactManifest }>;

function makeBundleFixture(sandbox: Sandbox, role: "owner-full" | "blind-verifier"): BundleFixture {
  const root = mkdtempSync(join(sandbox.base, `bundle-src-${role}-`));
  const anchor = join(root, "anchor");
  const evidence = join(root, "evidence");
  writeTree(anchor, {
    "goal-contract.md": "# Goal\nShip the portable bundle.\n",
    "screenshot.png": "png-bundle",
    "prototypes/p.html": "<!doctype html><html><body>proto</body></html>\n",
    "src/helper.ts": "export const helper = 1;\n",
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

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
}

function prototypeCapability(packet: unknown): string {
  const files = field(packet, "files");
  if (!Array.isArray(files)) throw new Error("expected packet files");
  for (const file of files) {
    if (
      field(file, "kind") === "prototype" &&
      typeof field(file, "relPath") === "string" &&
      String(field(file, "relPath")).endsWith("/p2.html")
    ) {
      const capability = field(file, "sandboxCapability");
      if (typeof capability === "string" && capability.length > 0) return capability;
    }
  }
  throw new Error("expected prototype sandbox capability");
}

function findStoreDb(root: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const abs = join(root, entry.name);
    if (entry.name === "store.db") found.push(abs);
    if (entry.isDirectory()) found.push(...findStoreDb(abs));
  }
  return found;
}

function bundleTempDirs(sandbox: Sandbox): string[] {
  return readdirSync(sandbox.tmp).filter((name) => name.startsWith("mstar-view-bundle-"));
}

function deeplinkPath(root: string, relPath: string): string {
  return `/p/${root}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

function viewServeArgs(sandbox: Sandbox, extra: readonly string[]): string[] {
  return [CLI_BUNDLE, "view", "serve", "--harness", sandbox.harness, "--bind", "127.0.0.1", "--port", "0", "--lang", "en", ...extra];
}

function childEnv(sandbox: Sandbox): Record<string, string> {
  return cliEnv({ HOME: sandbox.home, USERPROFILE: sandbox.home, TMPDIR: sandbox.tmp });
}

function runViewServeSync(sandbox: Sandbox, extra: readonly string[]): { exitCode: number; stdout: string; stderr: string } {
  const proc = spawnSync(NODE_BIN, viewServeArgs(sandbox, extra), {
    cwd: sandbox.base,
    env: childEnv(sandbox),
    encoding: "utf8",
    timeout: 20_000,
  });
  return { exitCode: proc.status ?? 1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

type Envelope = {
  command?: string;
  status?: string;
  code?: string;
  exitCode?: number;
  message?: string;
  recovery?: string;
  details?: { recovery?: string; causeCode?: string };
  data?: { url?: string };
};

function parseEnvelope(stdout: string): Envelope {
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const value = JSON.parse(trimmed) as Envelope;
      if (value.command === "view.serve") return value;
    } catch {
    }
  }
  throw new Error(`no view.serve envelope in stdout: ${stdout}`);
}

function recoveryOf(envelope: Envelope): string {
  return String(envelope.recovery ?? envelope.details?.recovery ?? "");
}

function viewServeUrl(child: PipedChild): Promise<string> {
  return new Promise((resolveUrl, reject) => {
    let buffer = "";
    let output = "";
    let settled = false;
    const timer = setTimeout(() => finish(new Error(`view serve startup timed out; output: ${output}`)), 10_000);
    const finish = (error: Error | null, url?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolveUrl(url!);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        try {
          const envelope = JSON.parse(line) as Envelope;
          if (envelope.command !== "view.serve") continue;
          if (envelope.status !== "ok" || typeof envelope.data?.url !== "string") {
            finish(new Error(`view serve failed: ${envelope.message ?? "no URL returned"}`));
            return;
          }
          finish(null, envelope.data.url);
          return;
        } catch {
          output += `${line}\n`;
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.once("error", (error) => finish(error));
    child.once("exit", (code) => finish(new Error(`view serve exited early (${code}); output: ${output}`)));
  });
}

function waitForExit(child: PipedChild): Promise<string> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode === null ? "signal" : String(child.exitCode));
  }
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => resolveExit("timeout"), 10_000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code === null ? "signal" : String(code));
    });
  });
}

type ViewSession = Readonly<{ child: PipedChild; port: number; cookie: string; csrf: string; shell: string; shellCsp: string }>;

async function openSession(child: PipedChild, launchUrl: string): Promise<ViewSession> {
  const parsed = new URL(launchUrl);
  const origin = `http://127.0.0.1:${parsed.port}`;
  const exchange = await fetch(`${origin}${parsed.pathname}${parsed.search}`, { redirect: "manual" });
  const setCookie = exchange.headers.get("set-cookie");
  if (!setCookie) throw new Error(`token exchange returned ${exchange.status} without a session cookie`);
  const cookie = setCookie.split(";")[0] ?? "";
  const shellRes = await fetch(`${origin}${exchange.headers.get("location") ?? "/"}`, { headers: { cookie } });
  const shell = await shellRes.text();
  const csrf = /data-csrf="([^"]+)"/.exec(shell)?.[1] ?? "";
  return {
    child,
    port: Number(parsed.port),
    cookie,
    csrf,
    shell,
    shellCsp: shellRes.headers.get("content-security-policy") ?? "",
  };
}

async function startSession(sandbox: Sandbox, extra: readonly string[]): Promise<ViewSession> {
  const child = spawn(NODE_BIN, viewServeArgs(sandbox, extra), {
    cwd: sandbox.base,
    env: childEnv(sandbox),
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const url = await viewServeUrl(child);
    return await openSession(child, url);
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    throw error;
  }
}

async function stopSession(session: ViewSession): Promise<string> {
  const { child } = session;
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGINT");
  return waitForExit(child);
}

async function ensureStopped(session: ViewSession): Promise<void> {
  const { child } = session;
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGINT");
  const code = await waitForExit(child);
  if (code === "timeout" && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

async function sessionRequest(session: ViewSession, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("cookie", session.cookie);
  return fetch(`http://127.0.0.1:${session.port}${path}`, { ...init, headers, redirect: "manual" });
}

describe("view serve embed and frame-ancestors", () => {
  test(
    "applies an explicit frame-ancestors allowlist to outer HTML while assets and sandbox keep their CSP",
    { timeout: 30_000 },
    async () => {
      expect(existsSync(CLI_BUNDLE)).toBe(true);
      const sandbox = createSandbox("mstar-view-unified-cli-");
      makeHarness(sandbox);
      const session = await startSession(sandbox, ["--embed=sidebar", "--frame-ancestors", "http://127.0.0.1:3000,'self'"]);
      try {
        const expected = "frame-ancestors http://127.0.0.1:3000 'self'";
        expect(session.shell).toContain('data-ms-embed="sidebar"');
        expect(session.shell).not.toContain("data-ms-locked");
        expect(session.shellCsp).toContain(expected);

        const fullRes = await sessionRequest(session, "/?full=1");
        expect(fullRes.status).toBe(200);
        expect(await fullRes.text()).not.toContain("data-ms-embed");

        const deeplinkRes = await sessionRequest(session, "/p/notes/2026-12-23/demo");
        expect(deeplinkRes.status).toBe(200);
        expect(deeplinkRes.headers.get("content-security-policy") ?? "").toContain(expected);
        const deeplinkHtml = await deeplinkRes.text();
        expect(deeplinkHtml).toContain('data-ms-embed="sidebar"');
        expect(deeplinkHtml).toContain('data-ms-locked="1"');

        const appRes = await sessionRequest(session, "/assets/app.js");
        expect(appRes.status).toBe(200);
        const appCsp = appRes.headers.get("content-security-policy") ?? "";
        expect(appCsp).toContain("frame-ancestors 'none'");
        expect(appCsp).not.toContain("http://127.0.0.1:3000");

        const packetsRes = await sessionRequest(session, "/api/packets");
        expect(packetsRes.status).toBe(200);
        const packetsBody = (await packetsRes.json()) as { packets?: unknown[] };
        const capability = prototypeCapability(packetsBody.packets?.[0]);
        const sandboxRes = await fetch(`http://127.0.0.1:${session.port}/sandbox/${capability}/p2.html`);
        expect(sandboxRes.status).toBe(200);
        const sandboxCsp = sandboxRes.headers.get("content-security-policy") ?? "";
        expect(sandboxCsp).toContain("sandbox allow-scripts");
        expect(sandboxCsp).toContain(expected);
        expect(sandboxCsp).not.toContain("frame-ancestors 'none'");

        const issuesRes = await sessionRequest(session, "/api/issues");
        expect(issuesRes.status).toBe(200);
        expect(await issuesRes.json()).toEqual({ available: false, items: [], total: 0 });
        const issueDetailRes = await sessionRequest(session, "/api/issues/I-000001");
        expect(issueDetailRes.status).toBe(200);
        expect(await issueDetailRes.json()).toEqual({ available: false });
        const milestonesRes = await sessionRequest(session, "/api/milestones");
        expect(milestonesRes.status).toBe(200);
        expect(await milestonesRes.json()).toEqual({ available: false, milestones: [], issues: [], unassignedIssues: 0 });

        expect(findStoreDb(sandbox.base)).toEqual([]);
        expect(await stopSession(session)).toBe("130");
      } finally {
        await ensureStopped(session);
      }
      expect(findStoreDb(sandbox.base)).toEqual([]);
    },
  );

  test(
    "defaults frame-ancestors to 'self' with --embed and renders sidebar and panel embed chrome",
    { timeout: 30_000 },
    async () => {
      const sandbox = createSandbox("mstar-view-unified-cli-");
      makeHarness(sandbox);
      for (const embed of ["sidebar", "panel"] as const) {
        const session = await startSession(sandbox, [`--embed=${embed}`]);
        try {
          expect(session.shell).toContain(`data-ms-embed="${embed}"`);
          expect(session.shellCsp).toContain("frame-ancestors 'self'");
          expect(session.shellCsp).not.toContain("frame-ancestors 'none'");
          expect(await stopSession(session)).toBe("130");
        } finally {
          await ensureStopped(session);
        }
      }
    },
  );

  test("refuses wildcard and malformed frame-ancestors with an actionable recovery", { timeout: 30_000 }, () => {
    const sandbox = createSandbox("mstar-view-unified-cli-");
    makeHarness(sandbox);
    for (const value of ["*", "http://host.example/path"]) {
      const result = runViewServeSync(sandbox, ["--frame-ancestors", value]);
      expect(result.exitCode).not.toBe(0);
      const envelope = parseEnvelope(result.stdout);
      expect(envelope.status).toBe("usage");
      expect(envelope.code).toBe("command.invalid-input");
      expect(String(envelope.message ?? "")).toContain("frame-ancestors");
      expect(recoveryOf(envelope)).toContain("--frame-ancestors");
    }
    expect(findStoreDb(sandbox.base)).toEqual([]);
  });
});

describe("view serve artifact bundle mode", () => {
  test(
    "serves a portable bundle without --harness from a clean directory",
    { timeout: 30_000 },
    async () => {
      const sandbox = createSandbox("mstar-view-unified-cli-");
      const fixture = makeBundleFixture(sandbox, "owner-full");
      const child = spawn(
        NODE_BIN,
        [CLI_BUNDLE, "view", "serve", "--bind", "127.0.0.1", "--port", "0", "--lang", "en", "--bundle", fixture.bundlePath],
        { cwd: sandbox.base, env: childEnv(sandbox), stdio: ["ignore", "pipe", "pipe"] },
      );
      let session: ViewSession | undefined;
      try {
        const url = await viewServeUrl(child);
        session = await openSession(child, url);
        const packetsRes = await sessionRequest(session, "/api/packets");
        expect(packetsRes.status).toBe(200);
        const packetsBody = (await packetsRes.json()) as { readOnly?: boolean; scope?: { mode?: string } };
        expect(packetsBody.readOnly).toBe(true);
        expect(packetsBody.scope?.mode).toBe("bundle");
        const manifestRes = await sessionRequest(session, "/api/bundle");
        expect(manifestRes.status).toBe(200);
        expect(bundleTempDirs(sandbox)).toHaveLength(1);
        expect(await stopSession(session)).toBe("130");
      } finally {
        if (session) await ensureStopped(session);
        else if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
      expect(bundleTempDirs(sandbox)).toEqual([]);
    },
  );

  test(
    "serves owner-full and blind-verifier bundles read-only, exposes the manifest, and cleans its temp dir on close",
    { timeout: 45_000 },
    async () => {
      const sandbox = createSandbox("mstar-view-unified-cli-");
      makeHarness(sandbox);
      for (const role of ["owner-full", "blind-verifier"] as const) {
        const fixture = makeBundleFixture(sandbox, role);
        const session = await startSession(sandbox, ["--bundle", fixture.bundlePath]);
        try {
          expect(bundleTempDirs(sandbox)).toHaveLength(1);

          const manifestRes = await sessionRequest(session, "/api/bundle");
          expect(manifestRes.status).toBe(200);
          const manifest = (await manifestRes.json()) as Record<string, unknown>;
          expect(manifest).toEqual(fixture.manifest);
          expect(typeof manifest.schemaVersion).toBe("string");
          expect(String(manifest.schemaVersion).length).toBeGreaterThan(0);
          expect(manifest.bundleId).toBe(fixture.manifest.bundleId);
          expect(manifest.role).toBe(role);
          expect(manifest.redacted).toBe(true);
          expect(typeof manifest.sections).toBe("object");
          expect(Array.isArray(manifest.entries)).toBe(true);
          expect(Array.isArray(manifest.strippedEntries)).toBe(true);
          if (role === "blind-verifier") {
            const stripped = manifest.strippedEntries as Array<{ path: string; reason: string }>;
            expect(stripped.some((entry) => entry.path.endsWith("src/helper.ts") && entry.reason.length > 0)).toBe(true);
          } else {
            expect((manifest.strippedEntries as unknown[]).length).toBe(0);
          }

          const packetsRes = await sessionRequest(session, "/api/packets");
          expect(packetsRes.status).toBe(200);
          const packetsBody = (await packetsRes.json()) as {
            readOnly?: boolean;
            scope?: { mode?: string; bundleName?: string };
            capabilities?: { collaboration?: boolean; issues?: boolean; milestones?: boolean };
            packets?: Array<{ root?: string; relPath?: string; bundleId?: string }>;
          };
          expect(packetsBody.readOnly).toBe(true);
          expect(packetsBody.scope).toEqual({ mode: "bundle", bundleName: basename(fixture.bundlePath) });
          expect(String(packetsBody.scope?.bundleName)).not.toContain(fixture.root);
          expect(packetsBody.capabilities).toEqual({ collaboration: false, issues: false, milestones: false });
          const packet = packetsBody.packets?.[0];
          if (!packet || typeof packet.relPath !== "string" || typeof packet.root !== "string") {
            throw new Error("expected a bundle packet");
          }
          expect(String(packet.bundleId)).toContain(fixture.manifest.bundleId);

          for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
            const res = await sessionRequest(session, path);
            expect(res.status).toBe(403);
            const refusal = field(await res.json(), "refusal");
            expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
            expect(String(field(refusal, "recovery") ?? "").length).toBeGreaterThan(0);
          }

          const postIssues = await sessionRequest(session, "/api/issues", { method: "POST" });
          expect(postIssues.status).toBe(403);
          expect(field(field(await postIssues.json(), "refusal"), "code")).toBe("view.method-not-allowed");

          const postDecision = await sessionRequest(session, "/api/decisions", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-mstar-view-token": session.csrf,
              origin: `http://127.0.0.1:${session.port}`,
            },
            body: JSON.stringify({
              bundleId: packet.bundleId,
              decisionKey: "lock-one",
              targetRevision: "r1",
              action: "approve",
            }),
          });
          expect(postDecision.status).toBe(403);
          expect(field(field(await postDecision.json(), "refusal"), "code")).toBe("view.read-only");

          const docRes = await sessionRequest(
            session,
            `/api/document?root=evidence&relPath=${encodeURIComponent(`${packet.relPath}/anchor/goal-contract.md`)}`,
          );
          expect(docRes.status).toBe(200);
          expect(await docRes.text()).toContain("Ship the portable bundle.");

          const memberRes = await sessionRequest(session, deeplinkPath(packet.root, `${packet.relPath}/anchor/goal-contract.md`));
          expect(memberRes.status).toBe(200);
          expect(await memberRes.text()).toContain('data-ms-locked="1"');

          expect(findStoreDb(sandbox.base)).toEqual([]);
          expect(await stopSession(session)).toBe("130");
          expect(bundleTempDirs(sandbox)).toEqual([]);
        } finally {
          await ensureStopped(session);
        }
      }
      expect(findStoreDb(sandbox.base)).toEqual([]);
    },
  );

  test("refuses tampered and unlisted bundles fail-closed with recovery", { timeout: 30_000 }, () => {
    const sandbox = createSandbox("mstar-view-unified-cli-");
    makeHarness(sandbox);

    const tampered = makeBundleFixture(sandbox, "owner-full");
    const target = join(tampered.bundlePath, "anchor", "goal-contract.md");
    const bytes = Buffer.from(readFileSync(target));
    bytes[0] = bytes[0] === 0x23 ? 0x24 : 0x23;
    writeFileSync(target, bytes);

    const unlisted = makeBundleFixture(sandbox, "owner-full");
    writeFileSync(join(unlisted.bundlePath, "anchor", "extra.md"), "# Extra\n", "utf8");

    const variants = [
      { bundlePath: tampered.bundlePath, causeCode: "artifact.hash-mismatch" },
      { bundlePath: unlisted.bundlePath, causeCode: "artifact.unlisted-file" },
    ];
    for (const variant of variants) {
      const result = runViewServeSync(sandbox, ["--bundle", variant.bundlePath]);
      expect(result.exitCode).toBe(1);
      const envelope = parseEnvelope(result.stdout);
      expect(envelope.status).toBe("refused");
      expect(envelope.code).toBe("view.bundle-refused");
      expect(String(envelope.message ?? "").length).toBeGreaterThan(0);
      expect(recoveryOf(envelope)).toContain("mstar artifact verify");
      expect(envelope.details?.causeCode).toBe(variant.causeCode);
      expect(bundleTempDirs(sandbox)).toEqual([]);
    }
    expect(findStoreDb(sandbox.base)).toEqual([]);
  });
});

describe("view serve target scope", () => {
  test(
    "disables collaboration capabilities and refuses collaboration routes without creating store.db",
    { timeout: 30_000 },
    async () => {
      const sandbox = createSandbox("mstar-view-unified-cli-");
      makeHarness(sandbox);
      const session = await startSession(sandbox, ["--target", "notes:2026-12-23/demo", "--file", "goal-contract.md"]);
      try {
        expect(session.shell).toContain('data-ms-locked="1"');
        const packetsRes = await sessionRequest(session, "/api/packets");
        expect(packetsRes.status).toBe(200);
        const packetsBody = (await packetsRes.json()) as {
          scope?: { mode?: string; bundleId?: string };
          capabilities?: { collaboration?: boolean; issues?: boolean; milestones?: boolean };
        };
        expect(packetsBody.scope?.mode).toBe("target");
        expect(packetsBody.scope?.bundleId).toBe("notes:2026-12-23/demo");
        expect(packetsBody.capabilities).toEqual({ collaboration: false, issues: false, milestones: false });

        for (const path of ["/api/issues", "/api/issues/I-000001", "/api/milestones"]) {
          const res = await sessionRequest(session, path);
          expect(res.status).toBe(403);
          const refusal = field(await res.json(), "refusal");
          expect(field(refusal, "code")).toBe("view.scope-issues-disabled");
          expect(String(field(refusal, "recovery") ?? "").length).toBeGreaterThan(0);
        }

        const memberRes = await sessionRequest(session, "/p/notes/2026-12-23/demo/goal-contract.md");
        expect(memberRes.status).toBe(200);
        expect(await memberRes.text()).toContain('data-ms-locked="1"');

        expect(findStoreDb(sandbox.base)).toEqual([]);
        expect(await stopSession(session)).toBe("130");
      } finally {
        await ensureStopped(session);
      }
      expect(findStoreDb(sandbox.base)).toEqual([]);
    },
  );
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createSession,
  isAllowedHost,
  isAllowedOrigin,
  matchTrustedProxy,
  parseTrustProxy,
  resolveSandboxPath,
  resolveViewDocumentRequest,
  trustedProxyOrigins,
  trustProxyKey,
  verifyCsrf,
  type SecurityRoots,
} from "../src/view/security";

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHarness(): { harnessDir: string; roots: SecurityRoots } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-security-")));
  cleanup.push(base);
  const harnessDir = join(base, ".mstar");
  mkdirSync(join(harnessDir, "notes"), { recursive: true });
  mkdirSync(join(harnessDir, "iterations"), { recursive: true });
  mkdirSync(join(harnessDir, "evidence"), { recursive: true });
  return {
    harnessDir,
    roots: {
      notes: realpathSync(join(harnessDir, "notes")),
      iterations: realpathSync(join(harnessDir, "iterations")),
      evidence: realpathSync(join(harnessDir, "evidence")),
    },
  };
}

function writeFile(harnessDir: string, relPath: string, content: string): string {
  const abs = join(harnessDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

type RefusalShape = { status: number; code: string; reason: string; recovery: string };

function isRefusalShape(value: unknown): value is RefusalShape {
  if (value === null || typeof value !== "object") return false;
  if (!("status" in value && "code" in value && "reason" in value && "recovery" in value)) return false;
  return (
    typeof value.status === "number" &&
    typeof value.code === "string" &&
    typeof value.reason === "string" &&
    typeof value.recovery === "string"
  );
}

function refusalOf(result: unknown): RefusalShape {
  expect(result).toBeTruthy();
  if (result === null || typeof result !== "object") throw new Error("expected a refusal object");
  const candidate = "refusal" in result ? result.refusal : result;
  if (!isRefusalShape(candidate)) throw new Error("expected a structured refusal");
  expect(candidate.status).toBe(403);
  expect(candidate.code.length).toBeGreaterThan(0);
  expect(candidate.reason.length).toBeGreaterThan(0);
  expect(candidate.recovery.length).toBeGreaterThan(0);
  return candidate;
}

describe("session auth and Host/Origin guards", () => {
  test("a session carries a high-entropy token and a separate CSRF token, and CSRF matches exactly", () => {
    const session = createSession();
    expect(session.token.length).toBeGreaterThanOrEqual(32);
    expect(session.csrf.length).toBeGreaterThanOrEqual(32);
    expect(session.token).not.toBe(session.csrf);

    expect(verifyCsrf(session, session.csrf)).toBe(true);
    expect(verifyCsrf(session, "forged-csrf")).toBe(false);
    expect(verifyCsrf(session, "")).toBe(false);
    expect(verifyCsrf(session, session.token)).toBe(false);
  });

  test("strict Host check accepts the configured host:port, loopback aliases on a loopback bind, and rejects rebinding hosts", () => {
    const allowed = { host: "127.0.0.1", port: 4321, trustedProxies: [] };
    expect(isAllowedHost(allowed, "127.0.0.1:4321")).toBe(true);
    expect(isAllowedHost(allowed, "evil.example:4321")).toBe(false);
    expect(isAllowedHost(allowed, "127.0.0.1:9999")).toBe(false);
    expect(isAllowedHost(allowed, "localhost:4321")).toBe(true);
    expect(isAllowedHost(allowed, "localhost:9999")).toBe(false);
    expect(isAllowedHost(allowed, "[::1]:4321")).toBe(true);
    expect(isAllowedHost(allowed, "[::1]:9999")).toBe(false);
    expect(isAllowedHost(allowed, "")).toBe(false);
    expect(isAllowedHost({ ...allowed, host: "100.101.102.103" }, "100.101.102.103:4321")).toBe(true);
    expect(isAllowedHost({ host: "100.101.102.103", port: 4321, trustedProxies: [] }, "127.0.0.1:4321")).toBe(false);
    expect(isAllowedHost({ host: "100.101.102.103", port: 4321, trustedProxies: [] }, "localhost:4321")).toBe(false);
  });

  test("accepts compressed and expanded IPv6 loopback Host spellings while keeping the port check", () => {
    const allowed = { host: "::1", port: 4321, trustedProxies: [] };
    for (const host of [
      "[::1]:4321",
      "[0:0:0:0:0:0:0:1]:4321",
      "[0000:0000:0000:0000:0000:0000:0000:0001]:4321",
    ]) {
      expect(isAllowedHost(allowed, host), host).toBe(true);
    }
    expect(isAllowedHost(allowed, "[::1]:9999")).toBe(false);
    expect(isAllowedHost(allowed, "[0:0:0:0:0:0:0:1]:9999")).toBe(false);
    expect(isAllowedHost({ ...allowed, host: "0:0:0:0:0:0:0:1" }, "[::1]:4321")).toBe(true);

    const mapped = { host: "::ffff:127.0.0.1", port: 4321, trustedProxies: [] };
    expect(isAllowedHost(mapped, "[::ffff:7f00:1]:4321")).toBe(true);
    expect(isAllowedHost(mapped, "[::ffff:7f00:1]:9999")).toBe(false);
  });

  test("trust-proxy accepts only startup-configured proxy hosts and never derives them from request headers", () => {
    const parsed = parseTrustProxy("review.tailnet.ts.net:8443, https://review.example.com");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const proxied = { host: "127.0.0.1", port: 4321, trustedProxies: parsed.value };
    expect(isAllowedHost(proxied, "review.tailnet.ts.net:8443")).toBe(true);
    expect(isAllowedHost(proxied, "review.tailnet.ts.net:9999")).toBe(false);
    expect(isAllowedHost(proxied, "review.tailnet.ts.net")).toBe(false);
    expect(isAllowedHost(proxied, "review.example.com")).toBe(true);
    expect(isAllowedHost(proxied, "review.example.com:443")).toBe(true);
    expect(isAllowedHost(proxied, "review.example.com:8443")).toBe(false);
    expect(isAllowedHost(proxied, "evil.example")).toBe(false);
    expect(isAllowedHost({ ...proxied, trustedProxies: [] }, "review.tailnet.ts.net:8443")).toBe(false);
    expect(isAllowedHost({ ...proxied, trustedProxies: [] }, "review.example.com")).toBe(false);

    const matched = matchTrustedProxy(parsed.value, "review.example.com:443");
    expect(matched?.entry).toEqual({ host: "review.example.com", port: 443, scheme: "https" });
    expect(matchTrustedProxy(parsed.value, "review.example.com")).not.toBeNull();
    expect(matchTrustedProxy(parsed.value, "review.example.com:8443")).toBeNull();
    expect(matchTrustedProxy(parsed.value, "evil.example:8443")).toBeNull();
    expect(matchTrustedProxy(parsed.value, "review.tailnet.ts.net:8443")).not.toBeNull();
    expect(matchTrustedProxy(parsed.value, "review.tailnet.ts.net:444")).toBeNull();
    expect(trustedProxyOrigins(parsed.value)).toContain("https://review.example.com");
    expect(trustedProxyOrigins(parsed.value)).toContain("http://review.tailnet.ts.net:8443");
    expect(trustedProxyOrigins(parsed.value)).toContain("https://review.tailnet.ts.net:8443");
  });

  test("parseTrustProxy accepts bare host[:port] and http(s) origins, normalizes defaults, and rejects invalid entries", () => {
    expect(parseTrustProxy("")).toEqual({ ok: true, value: [] });
    expect(parseTrustProxy("   ")).toEqual({ ok: true, value: [] });
    const bare = parseTrustProxy(" review.example.com , [::1]:8443, http://review.example.com ");
    expect(bare.ok).toBe(true);
    if (bare.ok) {
      expect(bare.value).toEqual([
        { host: "review.example.com", port: 80, scheme: "http" },
        { host: "0:0:0:0:0:0:0:1", port: 8443, scheme: null },
        { host: "review.example.com", port: null, scheme: null },
      ]);
      expect(trustProxyKey(bare.value)).toEqual([
        "[0:0:0:0:0:0:0:1]:8443",
        "http://review.example.com:80",
        "review.example.com",
      ]);
    }
    const forwardOrder = parseTrustProxy("b.example,a.example");
    const reverseOrder = parseTrustProxy("a.example,b.example");
    expect(forwardOrder.ok && reverseOrder.ok).toBe(true);
    if (forwardOrder.ok && reverseOrder.ok) {
      expect(trustProxyKey(forwardOrder.value)).toEqual(trustProxyKey(reverseOrder.value));
    }
    const bareFirst = parseTrustProxy("review.example.com,https://review.example.com");
    const schemeFirst = parseTrustProxy("https://review.example.com,review.example.com");
    expect(bareFirst.ok && schemeFirst.ok).toBe(true);
    if (bareFirst.ok && schemeFirst.ok) {
      expect(trustProxyKey(bareFirst.value)).toEqual(trustProxyKey(schemeFirst.value));
      expect(bareFirst.value).toEqual(schemeFirst.value);
      for (const host of ["review.example.com", "review.example.com:443"]) {
        const a = matchTrustedProxy(bareFirst.value, host);
        const b = matchTrustedProxy(schemeFirst.value, host);
        expect(a?.entry, host).toEqual({ host: "review.example.com", port: 443, scheme: "https" });
        expect(b?.entry, host).toEqual(a?.entry);
      }
    }
    for (const invalid of [
      ",",
      "a.example,",
      "*,a.example",
      "review.example.com/path",
      "https://review.example.com/path",
      "review.example.com?x=1",
      "review.example.com#frag",
      "https://user:pass@review.example.com",
      "ftp://review.example.com",
      "review.example.com:0",
      "review.example.com:70000",
      "review.example.com:abc",
    ]) {
      const refused = parseTrustProxy(invalid);
      expect(refused.ok, invalid).toBe(false);
      if (!refused.ok) {
        expect(refused.message.length).toBeGreaterThan(0);
        expect(refused.recovery).toContain("--trust-proxy");
      }
    }
  });

  test("forwarded scheme picks between matching http and https entries while a sole entry stays authoritative", () => {
    for (const allowlist of [
      "http://review.example.com,https://review.example.com",
      "https://review.example.com,http://review.example.com",
    ]) {
      const parsed = parseTrustProxy(allowlist);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(matchTrustedProxy(parsed.value, "review.example.com", "https")?.entry, allowlist).toEqual({
        host: "review.example.com",
        port: 443,
        scheme: "https",
      });
      expect(matchTrustedProxy(parsed.value, "review.example.com", "http")?.entry, allowlist).toEqual({
        host: "review.example.com",
        port: 80,
        scheme: "http",
      });
      expect(matchTrustedProxy(parsed.value, "review.example.com")?.entry, allowlist).toEqual({
        host: "review.example.com",
        port: 80,
        scheme: "http",
      });
    }
    const httpsOnly = parseTrustProxy("https://review.example.com");
    const httpOnly = parseTrustProxy("http://review.example.com");
    expect(httpsOnly.ok && httpOnly.ok).toBe(true);
    if (httpsOnly.ok && httpOnly.ok) {
      expect(matchTrustedProxy(httpsOnly.value, "review.example.com", "http")?.entry).toEqual({
        host: "review.example.com",
        port: 443,
        scheme: "https",
      });
      expect(matchTrustedProxy(httpOnly.value, "review.example.com", "https")?.entry).toEqual({
        host: "review.example.com",
        port: 80,
        scheme: "http",
      });
    }
  });

  test("Origin must exactly match the same origin, and Origin: null is refused", () => {
    const origin = "http://127.0.0.1:4321";
    expect(isAllowedOrigin(origin, origin)).toBe(true);
    expect(isAllowedOrigin(origin, undefined)).toBe(false);
    expect(isAllowedOrigin(origin, "null")).toBe(false);
    expect(isAllowedOrigin(origin, "http://evil.example")).toBe(false);
    expect(isAllowedOrigin(origin, "https://127.0.0.1:4321")).toBe(false);
    expect(isAllowedOrigin(origin, "http://127.0.0.1:9999")).toBe(false);
  });
});

describe("canonical three-root jail", () => {
  test("serves an in-root markdown document through the document request resolver", () => {
    const { harnessDir, roots } = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal Contract\n");
    const resolved = resolveViewDocumentRequest(roots, { root: "notes", relPath: "2026-12-23/demo/goal-contract.md" });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("expected resolution");
    expect(resolved.root).toBe("notes");
    expect(resolved.relPath).toBe("2026-12-23/demo/goal-contract.md");
  });

  test("refuses traversal and absolute paths with structured 403", () => {
    const { roots } = makeHarness();
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "../../../etc/passwd" }));
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "/etc/passwd" }));
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "..\\..\\secret.md" }));
    refusalOf(resolveViewDocumentRequest(roots, { root: "../plans" as never, relPath: "plan.md" }));
  });

  test("refuses a symlink that escapes the root", () => {
    const { harnessDir, roots } = makeHarness();
    const outside = join(dirname(harnessDir), "outside-secret.md");
    writeFileSync(outside, "# SECRET\n", "utf8");
    const linkPath = join(roots.notes, "escape.md");
    symlinkSync(outside, linkPath);
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "escape.md" }));
  });

  test("refuses sensitive files and raw JSON with structured 403", () => {
    const { harnessDir, roots } = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/.env", "SECRET=1\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/store.db", "binary");
    writeFile(harnessDir, "notes/2026-12-23/demo/manifest.json", "{\"x\":1}");
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "2026-12-23/demo/.env" }));
    refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "2026-12-23/demo/store.db" }));
    const rawJson = refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath: "2026-12-23/demo/manifest.json" }));
    expect(rawJson.code).toBe("view.raw-json");
  });

  test("refuses nested .mstar Markdown paths, missing paths, traversal, and symlinks into nested .mstar", () => {
    const { harnessDir, roots } = makeHarness();
    const nestedSecret = writeFile(harnessDir, "notes/2026-12-23/.mstar/plans/secret.md", "# Nested Secret\n");
    symlinkSync(nestedSecret, join(roots.notes, "nested-link.md"));

    for (const relPath of [
      "2026-12-23/.mstar/plans/secret.md",
      "2026-12-23/.mstar/plans/does-not-exist.md",
      "2026-12-23/demo/../.mstar/plans/secret.md",
      "2026-12-23\\.mstar\\plans\\secret.md",
      "nested-link.md",
    ]) {
      const refusal = refusalOf(resolveViewDocumentRequest(roots, { root: "notes", relPath }));
      expect(refusal.code).toBe("view.sensitive-path");
      expect(refusal.reason).toContain(".mstar");
      expect(refusal.recovery).toContain("packet catalog");
    }

    writeFile(harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Normal Harness Path\n");
    const ok = resolveViewDocumentRequest(roots, { root: "notes", relPath: "2026-12-23/demo/goal-contract.md" });
    expect(ok.ok).toBe(true);
  });

  test("sandbox capability resolves only within its own prototype directory", () => {
    const { harnessDir, roots } = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body>p2</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/app.js", "console.log('ok');\n");
    writeFile(harnessDir, "notes/2026-12-23/other/prototypes/p2.html", "<!doctype html><html><body>other</body></html>\n");

    const caps = [
      { capability: "cap-notes-demo", root: "notes" as const, packetRelPath: "2026-12-23/demo", prototypeDir: "prototypes" },
      { capability: "cap-notes-other", root: "notes" as const, packetRelPath: "2026-12-23/other", prototypeDir: "prototypes" },
    ];
    const sandbox = { roots, capabilities: caps };

    const own = resolveSandboxPath(sandbox, "cap-notes-demo", "p2.html");
    expect(own.ok).toBe(true);
    if (own.ok) expect(own.relPath).toBe("2026-12-23/demo/prototypes/p2.html");

    const sibling = resolveSandboxPath(sandbox, "cap-notes-demo", "app.js");
    expect(sibling.ok).toBe(true);

    refusalOf(resolveSandboxPath(sandbox, "cap-notes-demo", "../other/prototypes/p2.html"));
    refusalOf(resolveSandboxPath(sandbox, "unknown-cap", "p2.html"));
    refusalOf(resolveSandboxPath(sandbox, "cap-notes-demo", "/etc/passwd"));
    refusalOf(resolveSandboxPath(sandbox, "cap-notes-demo", "..%2Fother%2Fprototypes%2Fp2.html"));

    const targetScope = { root: "notes" as const, relPath: "2026-12-23/demo" };
    const scopedOwn = resolveSandboxPath(sandbox, "cap-notes-demo", "p2.html", targetScope);
    expect(scopedOwn.ok).toBe(true);
    const scopedForeign = refusalOf(resolveSandboxPath(sandbox, "cap-notes-other", "p2.html", targetScope));
    expect(scopedForeign.code).toBe("view.target-out-of-scope");
    expect(scopedForeign.recovery).toContain("--target");
    const scopedUnknown = refusalOf(resolveSandboxPath(sandbox, "unknown-cap", "p2.html", targetScope));
    expect(scopedUnknown.code).toBe("view.out-of-root");
  });

  test("refuses Markdown and credential files from the sandbox even at bundle root", () => {
    const { harnessDir, roots } = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/demo/index.html", "<!doctype html><html><body>root</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/goal-contract.md", "# Goal Contract\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/p2.html", "<!doctype html><html><body>p2</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/README.md", "# Notes\n");
    writeFile(harnessDir, "notes/2026-12-23/demo/prototypes/id_ed25519", "secret\n");

    const caps = [
      { capability: "cap-root", root: "notes" as const, packetRelPath: "2026-12-23/demo", prototypeDir: "." },
      { capability: "cap-prototypes", root: "notes" as const, packetRelPath: "2026-12-23/demo", prototypeDir: "prototypes" },
    ];
    const sandbox = { roots, capabilities: caps };

    const html = resolveSandboxPath(sandbox, "cap-root", "index.html");
    expect(html.ok).toBe(true);
    refusalOf(resolveSandboxPath(sandbox, "cap-root", "goal-contract.md"));
    refusalOf(resolveSandboxPath(sandbox, "cap-prototypes", "README.md"));
    refusalOf(resolveSandboxPath(sandbox, "cap-prototypes", "id_ed25519"));
    writeFile(harnessDir, "notes/2026-12-23/demo/.mstar/secret.html", "<!doctype html><html><body>secret</body></html>\n");
    refusalOf(resolveSandboxPath(sandbox, "cap-root", ".mstar/secret.html"));
    refusalOf(resolveSandboxPath(sandbox, "cap-root", ".MSTAR/secret.html"));
  });
});

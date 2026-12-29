import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { buildPacketCatalog, createPacketCatalogCache, selectViewTarget } from "../src/view/decisions.js";
import { startView } from "../src/view/server.js";

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeFile(harnessDir: string, relPath: string, content: string): void {
  const abs = join(harnessDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function makeHarness(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-target-")));
  cleanup.push(base);
  const harnessDir = join(base, ".mstar");
  mkdirSync(join(harnessDir, "notes"), { recursive: true });
  mkdirSync(join(harnessDir, "iterations"), { recursive: true });
  mkdirSync(join(harnessDir, "evidence"), { recursive: true });

  writeFile(harnessDir, "notes/2026-12-23/alpha/goal-contract.md", `---
revision: r1
decisions:
  - key: alpha-choice
    title: Alpha Choice
    prompt: Pick alpha.
    options:
      - id: A
        label: Option A
        recommended: true
      - id: B
        label: Option B
        recommended: false
---
# Deciding Shared Review
`);
  writeFile(harnessDir, "notes/2026-12-23/beta/goal-contract.md", `---
revision: r1
decisions:
  - key: beta-choice
    title: Beta Choice
    prompt: Pick beta.
    options:
      - id: A
        label: Option A
        recommended: true
      - id: B
        label: Option B
        recommended: false
---
# Shared Review Plan
`);
  writeFile(harnessDir, "iterations/iter-1/direction-lock.md", "# Unrelated Direction\n");
  return harnessDir;
}

function catalogFor(harnessDir: string) {
  return buildPacketCatalog(resolveViewRoots(harnessDir), "synthetic-target-secret");
}

function structuredError(error: unknown): Record<string, unknown> {
  if (error === null || typeof error !== "object") throw new Error("expected a structured target refusal error");
  return error as Record<string, unknown>;
}

describe("view target selector filtering", () => {
  test("client view files pass through mtimeMs from the packet index", () => {
    const harnessDir = makeHarness();
    const contractPath = join(harnessDir, "notes/2026-12-23/alpha/goal-contract.md");
    const catalog = catalogFor(harnessDir);
    const packet = catalog.packets.find((entry) => entry.bundleId === "notes:2026-12-23/alpha");
    expect(packet).toBeDefined();
    const contractFile = packet?.files.find((file) => file.relPath === "2026-12-23/alpha/goal-contract.md");
    expect(contractFile).toBeDefined();
    expect(contractFile?.mtimeMs).toBe(statSync(contractPath).mtimeMs);
  });
  test("an absent target keeps every packet and decision", () => {
    const catalog = catalogFor(makeHarness());
    const selected = selectViewTarget(catalog, undefined);
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error("expected full catalog selection");
    expect(selected.packets.map((packet) => packet.bundleId)).toEqual(catalog.packets.map((packet) => packet.bundleId));
    expect(selected.decisions.map((decision) => decision.id)).toEqual(catalog.decisions.map((decision) => decision.id));
    expect(selected.allDecisions.map((decision) => decision.id)).toEqual(
      catalog.allDecisions.map((decision) => decision.id),
    );
  });

  test("an exact bundle id or relPath selects one packet and only its decisions", () => {
    const catalog = catalogFor(makeHarness());
    for (const target of ["notes:2026-12-23/alpha", "2026-12-23/alpha"]) {
      const selected = selectViewTarget(catalog, target);
      expect(selected.ok).toBe(true);
      if (!selected.ok) throw new Error(`expected exact target selection for ${target}`);
      expect(selected.packets.map((packet) => packet.bundleId)).toEqual(["notes:2026-12-23/alpha"]);
      expect(selected.decisions.length).toBeGreaterThan(0);
      expect(selected.decisions.every((decision) => decision.bundleId === "notes:2026-12-23/alpha")).toBe(true);
      expect(selected.allDecisions.length).toBeGreaterThan(0);
      expect(selected.allDecisions.every((decision) => decision.bundleId === "notes:2026-12-23/alpha")).toBe(true);
    }

    const iterations = selectViewTarget(catalog, "iter-1");
    expect(iterations.ok).toBe(true);
    if (!iterations.ok) throw new Error("expected exact relPath selection for the iteration packet");
    expect(iterations.packets.map((packet) => packet.bundleId)).toEqual(["iterations:iter-1"]);
    expect(iterations.decisions).toEqual([]);
    expect(iterations.allDecisions).toEqual([]);
  });

  test("a unique title substring selects the one matching packet and its decisions", () => {
    const catalog = catalogFor(makeHarness());
    const selected = selectViewTarget(catalog, "Deciding");
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error("expected unique title substring selection");
    expect(selected.packets.map((packet) => packet.title)).toEqual(["Deciding Shared Review"]);
    expect(selected.packets.map((packet) => packet.bundleId)).toEqual(["notes:2026-12-23/alpha"]);
    expect(selected.decisions.length).toBeGreaterThan(0);
    expect(selected.decisions.every((decision) => decision.bundleId === "notes:2026-12-23/alpha")).toBe(true);
    expect(selected.allDecisions.length).toBeGreaterThan(0);
    expect(selected.allDecisions.every((decision) => decision.bundleId === "notes:2026-12-23/alpha")).toBe(true);
  });

  test("supports direct file paths for --target across absolute, .mstar, notes, and evidence roots", () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/alpha/prototypes/p2.html", "<!doctype html><html><body>p2</body></html>\n");
    writeFile(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");
    writeFile(harnessDir, "evidence/ev-alpha/steering/SM-001.md", "# Steering Memo\n");
    const roots = resolveViewRoots(harnessDir);
    const catalog = buildPacketCatalog(roots, "synthetic-target-secret");

    const cases = [
      {
        target: join(harnessDir, "notes/2026-12-23/alpha/prototypes/p2.html"),
        bundleId: "notes:2026-12-23/alpha",
        initialFile: "2026-12-23/alpha/prototypes/p2.html",
      },
      {
        target: ".mstar/notes/2026-12-23/alpha/prototypes/p2.html",
        bundleId: "notes:2026-12-23/alpha",
        initialFile: "2026-12-23/alpha/prototypes/p2.html",
      },
      {
        target: "notes/2026-12-23/alpha/goal-contract.md",
        bundleId: "notes:2026-12-23/alpha",
        initialFile: "2026-12-23/alpha/goal-contract.md",
      },
      {
        target: "evidence/ev-alpha/steering/SM-001.md",
        bundleId: "evidence:ev-alpha",
        initialFile: "ev-alpha/steering/SM-001.md",
      },
      {
        target: ".mstar/notes/2026-12-23/standalone-note.md",
        bundleId: "notes:2026-12-23/standalone-note.md",
        initialFile: "2026-12-23/standalone-note.md",
      },
      {
        target: ".mstar/notes/2026-12-23/alpha",
        bundleId: "notes:2026-12-23/alpha",
        initialFile: undefined,
      },
    ];

    for (const entry of cases) {
      const selected = selectViewTarget(catalog, entry.target, { roots });
      expect(selected.ok, entry.target).toBe(true);
      if (!selected.ok) continue;
      expect(selected.packets.map((packet) => packet.bundleId)).toEqual([entry.bundleId]);
      expect(selected.initialFile).toBe(entry.initialFile);
    }
  });

  test("--file visual-compare/index.html and nested cp visual-compare resolve as report initial files", () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "evidence/ev-visual/digest.md", "# Digest\n");
    writeFile(harnessDir, "evidence/ev-visual/visual-compare/index.html", "<!doctype html><html><body>compare</body></html>\n");
    writeFile(harnessDir, "evidence/ev-visual/cp-2/cp2-a4/visual-compare/index.html", "<!doctype html><html><body>cp compare</body></html>\n");
    writeFile(harnessDir, "evidence/ev-visual/prototypes/p1.html", "<!doctype html><html><body>p1</body></html>\n");
    const roots = resolveViewRoots(harnessDir);
    const catalog = buildPacketCatalog(roots, "synthetic-target-secret");

    for (const file of ["visual-compare/index.html", "cp-2/cp2-a4/visual-compare/index.html"]) {
      const selected = selectViewTarget(catalog, "evidence:ev-visual", { roots, file });
      expect(selected.ok).toBe(true);
      if (!selected.ok) throw new Error(`expected visual-compare ${file} to resolve`);
      expect(selected.initialFile).toBe(`ev-visual/${file}`);
      const packet = selected.packets[0]!;
      const report = packet.files.find((entry) => entry.relPath === `ev-visual/${file}`);
      expect(report?.kind).toBe("report");
      expect(typeof report?.sandboxCapability).toBe("string");
      const prototypeFiles = packet.files.filter((entry) => entry.kind === "prototype");
      expect(prototypeFiles.map((entry) => entry.relPath)).toEqual(["ev-visual/prototypes/p1.html"]);
    }
  });

  test("explicit --file overrides derived target file and normalizes packet-relative or root-relative paths", () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/alpha/prototypes/p2.html", "<!doctype html><html><body>p2</body></html>\n");
    const roots = resolveViewRoots(harnessDir);
    const catalog = buildPacketCatalog(roots, "synthetic-target-secret");

    const overridden = selectViewTarget(catalog, ".mstar/notes/2026-12-23/alpha/prototypes/p2.html", {
      roots,
      file: "goal-contract.md",
    });
    expect(overridden.ok).toBe(true);
    if (!overridden.ok) throw new Error("expected explicit --file override");
    expect(overridden.initialFile).toBe("2026-12-23/alpha/goal-contract.md");

    const rootRelative = selectViewTarget(catalog, "notes:2026-12-23/alpha", {
      roots,
      file: "2026-12-23/alpha/prototypes/p2.html",
    });
    expect(rootRelative.ok).toBe(true);
    if (!rootRelative.ok) throw new Error("expected root-relative --file normalization");
    expect(rootRelative.initialFile).toBe("2026-12-23/alpha/prototypes/p2.html");
  });

  test("missing, invalid, json, traversal, and targetless --file return 404 view.file-not-found with recovery", () => {
    const harnessDir = makeHarness();
    writeFile(harnessDir, "notes/2026-12-23/alpha/manifest.json", '{"ok":true}\n');
    const roots = resolveViewRoots(harnessDir);
    const catalog = buildPacketCatalog(roots, "synthetic-target-secret");

    const targetless = selectViewTarget(catalog, undefined, { roots, file: "goal-contract.md" });
    expect(targetless.ok).toBe(false);
    if (!targetless.ok) {
      expect(targetless.refusal.status).toBe(404);
      expect(targetless.refusal.code).toBe("view.file-not-found");
      expect(targetless.refusal.recovery).toContain("--target");
    }

    for (const badFile of [
      "missing.md",
      "manifest.json",
      "../beta/goal-contract.md",
      "/etc/passwd",
      "bad\\path.md",
      "bad\0.md",
      "2026-12-23/beta/goal-contract.md",
    ]) {
      const refused = selectViewTarget(catalog, "notes:2026-12-23/alpha", { roots, file: badFile });
      expect(refused.ok, badFile).toBe(false);
      if (refused.ok) continue;
      expect(refused.refusal.status).toBe(404);
      expect(refused.refusal.code).toBe("view.file-not-found");
      expect(refused.refusal.recovery.length).toBeGreaterThan(0);
    }

    const traversalTarget = selectViewTarget(catalog, "notes/2026-12-23/alpha/../../etc/passwd", { roots });
    expect(traversalTarget.ok).toBe(false);
    if (!traversalTarget.ok) {
      expect(traversalTarget.refusal.status).toBe(404);
      expect(traversalTarget.refusal.code).toBe("view.file-not-found");
    }

    const missingDerived = selectViewTarget(catalog, "notes/2026-12-23/alpha/no-such-file.md", { roots });
    expect(missingDerived.ok).toBe(false);
    if (!missingDerived.ok) {
      expect(missingDerived.refusal.status).toBe(404);
      expect(missingDerived.refusal.code).toBe("view.file-not-found");
      expect(missingDerived.refusal.recovery).toContain("goal-contract.md");
    }
  });

  test("unknown and ambiguous targets return structured refusals with recovery", () => {
    const catalog = catalogFor(makeHarness());

    const unknown = selectViewTarget(catalog, "No Such Bundle");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) throw new Error("expected unknown target refusal");
    expect(typeof unknown.refusal.status).toBe("number");
    expect(unknown.refusal.code).toBe("view.target-not-found");
    expect(unknown.refusal.reason.length).toBeGreaterThan(0);
    expect(unknown.refusal.recovery.length).toBeGreaterThan(0);

    const ambiguous = selectViewTarget(catalog, "Shared");
    expect(ambiguous.ok).toBe(false);
    if (ambiguous.ok) throw new Error("expected ambiguous target refusal");
    expect(typeof ambiguous.refusal.status).toBe("number");
    expect(ambiguous.refusal.code).toBe("view.target-ambiguous");
    expect(ambiguous.refusal.reason.length).toBeGreaterThan(0);
    expect(ambiguous.refusal.recovery.length).toBeGreaterThan(0);
  });
});

describe("packet catalog cache", () => {
  test("reuses one catalog build until it is invalidated", () => {
    const harnessDir = makeHarness();
    const roots = resolveViewRoots(harnessDir);
    const cache = createPacketCatalogCache(roots, "synthetic-target-secret");
    const first = cache.get();
    expect(cache.get()).toBe(first);

    writeFile(
      harnessDir,
      "notes/2026-12-23/gamma/goal-contract.md",
      `---
revision: r1
decisions:
  - key: gamma-choice
    title: Gamma Choice
    prompt: Pick gamma.
    options:
      - id: A
        label: Option A
        recommended: true
---
# Gamma Review
`,
    );
    expect(cache.get()).toBe(first);
    expect(first.packets.some((packet) => packet.bundleId === "notes:2026-12-23/gamma")).toBe(false);

    cache.invalidate();
    const rebuilt = cache.get();
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.packets.some((packet) => packet.bundleId === "notes:2026-12-23/gamma")).toBe(true);
  });
});

describe("startView target refusal", () => {
  test("unknown and ambiguous targets refuse before starting an unbounded view", async () => {
    const harnessDir = makeHarness();
    const sigintBefore = process.listenerCount("SIGINT");
    const sigtermBefore = process.listenerCount("SIGTERM");

    for (const [target, file, code] of [
      ["No Such Bundle", undefined, "view.target-not-found"],
      ["Shared", undefined, "view.target-ambiguous"],
      ["notes:2026-12-23/alpha", "missing.md", "view.file-not-found"],
      [undefined, "goal-contract.md", "view.file-not-found"],
    ] as const) {
      let caught: unknown;
      try {
        await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en", target, file });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeDefined();
      if (caught === undefined) throw new Error(`startView accepted an invalid target/file: ${target} / ${file}`);
      const facts = structuredError(caught);
      expect(facts.code).toBe(code);
      expect(typeof facts.message).toBe("string");
      expect(typeof facts.recovery).toBe("string");
      expect(String(facts.recovery).length).toBeGreaterThan(0);
    }

    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
  });
});

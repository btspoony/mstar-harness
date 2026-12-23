import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { buildPacketCatalog, createPacketCatalogCache, selectViewTarget } from "./decisions.js";
import { startView } from "./server.js";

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

    for (const [target, code] of [
      ["No Such Bundle", "view.target-not-found"],
      ["Shared", "view.target-ambiguous"],
    ] as const) {
      let caught: unknown;
      try {
        await startView({ harnessDir, port: 0, bind: "127.0.0.1", lang: "en", target });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeDefined();
      if (caught === undefined) throw new Error(`startView accepted an invalid target: ${target}`);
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

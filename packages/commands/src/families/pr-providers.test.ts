import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * see packages/commands/src/families/pr-providers.ts (ensurePrDefaults) — the
 * forge defaults are installed lazily, when a command family's execution half
 * first loads. These probes run each scenario in a fresh process because the
 * registry is a module singleton, and each one stays on the PUBLIC PR family
 * surface: registration, then a command's own outcome.
 */
const FAMILIES = resolve(import.meta.dir);

function run(script: string): string {
  // see packages/commands/src/families/pr-providers.test.ts (run): each case owns
  // one atomically allocated root under the OS temp dir, and removes only that
  // root — a sibling case (or a concurrent suite run) keeps its own fixture.
  const dir = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, script, "utf8");
  try {
    const proc = Bun.spawnSync([process.execPath, entry], { stdout: "pipe", stderr: "pipe" });
    expect(proc.exitCode, proc.stderr.toString()).toBe(0);
    return proc.stdout.toString().trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("forge provider defaults", () => {
  test("a fresh pr-review execution finds the built-in GitHub publisher", () => {
    const out = run(`await import(${JSON.stringify(join(FAMILIES, "pr-review.impl.ts"))});
const { reviewPublisherFor, registeredReviewPublisherIds } = await import(${JSON.stringify(join(FAMILIES, "pr-providers.ts"))});
console.log(reviewPublisherFor("github") ? "present" : "missing", registeredReviewPublisherIds().includes("github"));`);
    expect(out).toBe("present true");
  });

  test("importing the public pr catalogue exposes the built-in publisher synchronously", () => {
    const out = run(`const pr = await import(${JSON.stringify(join(FAMILIES, "pr.ts"))});
console.log(pr.reviewPublisherFor("github") ? "present" : "missing", pr.registeredReviewPublisherIds().includes("github"));`);
    expect(out).toBe("present true");
  });

  test("a concurrent case's probe root and a shared parent survive one case's cleanup", () => {
    // see packages/commands/src/families/pr-providers.test.ts (run): a case owns
    // one mkdtemp root, so two interleaved allocations never remove each other
    // and no fixed shared parent directory is deleted.
    const first = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
    const second = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
    const shared = join(first, "..");
    try {
      rmSync(first, { recursive: true, force: true });
      // see packages/commands/src/families/pr-providers.test.ts (run): the sibling
      // root is untouched, and the shared temp parent still holds it.
      expect(readdirSync(second)).toEqual([]);
      expect(readdirSync(shared).map((entry) => join(shared, entry))).toContain(second);
    } finally {
      rmSync(second, { recursive: true, force: true });
    }
  });

  test("a custom github provider registered before the first merge-gate load is the one the gate runs", () => {
    // see packages/commands/src/families/pr.impl.ts (mergeGate): the override is
    // observable through the command's own outcome — the custom adapter's head
    // and empty thread set reach the gate's success envelope, while the built-in
    // GitHub adapter would have called `spawn` (refused by this fixture).
    const out = run(`import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const pr = await import(${JSON.stringify(join(FAMILIES, "pr.ts"))});
const { registerMergeGateProvider } = await import(${JSON.stringify(join(FAMILIES, "pr-providers.ts"))});
registerMergeGateProvider("github", {
  async resolve() { return { ok: true, value: { head: "0123456789abcdef0123456789abcdef01234567", host: "forge.example", owner: "custom-owner", repo: "custom-repo" } }; },
  async threads() { return { ok: true, value: { threads: [], hasNextPage: false, endCursor: null, readable: true, headRefOid: "0123456789abcdef0123456789abcdef01234567" } }; },
});
const cwd = mkdtempSync(join(tmpdir(), "provider-probe-cwd-"));
const definition = pr.getPrCommandDefinitions().find((entry) => entry.id === "pr.merge-gate");
try {
  const envelope = await definition.execute(
    { pr: "7", provider: "github", maxPages: "1" },
    {
      cwd, controlRoot: join(cwd, ".mstar"),
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        async readInput() { return ""; },
        async spawn() { throw new Error("the built-in adapter was selected"); },
        async startDashboard() { throw new Error("unused"); },
        async openBrowser() { throw new Error("unused"); },
      },
    },
  );
  console.log(JSON.stringify({ code: envelope.code, data: envelope.data ?? null }));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}`);
    const envelope = JSON.parse(out) as { code: string; data: { mergeAllowed?: boolean; head?: string; total?: number } | null };
    expect(envelope.code).toBe("pr.merge-gate.ok");
    expect(envelope.data).toMatchObject({ mergeAllowed: true, head: "0123456789abcdef0123456789abcdef01234567", total: 0 });
  });
});

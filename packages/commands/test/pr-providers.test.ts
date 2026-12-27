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
const FAMILIES = resolve(import.meta.dir, "../src/families");

function run(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, script, "utf8");
  try {
    const env = { ...process.env, NO_COLOR: "1" };
    delete env.FORCE_COLOR;
    const proc = Bun.spawnSync([process.execPath, entry], { stdout: "pipe", stderr: "pipe", env });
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
    const first = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
    const second = mkdtempSync(join(tmpdir(), "mstar-provider-probe-"));
    const shared = join(first, "..");
    try {
      rmSync(first, { recursive: true, force: true });
      expect(readdirSync(second)).toEqual([]);
      expect(readdirSync(shared).map((entry) => join(shared, entry))).toContain(second);
    } finally {
      rmSync(second, { recursive: true, force: true });
    }
  });

  test("a custom pr-checks provider receives every requested bot without a singular selector", () => {
    const out = run(`import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const pr = await import(${JSON.stringify(join(FAMILIES, "pr.ts"))});
const { registerPrChecksProvider } = await import(${JSON.stringify(join(FAMILIES, "pr-providers.ts"))});
const head = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const tick = String.fromCharCode(96);
let seenKeys = [];
registerPrChecksProvider("checks-seam", {
  async resolve() { return { ok: true, value: { head, host: "forge.example", owner: "o", repo: "r", commitShas: [head] } }; },
  async readChecks(input) {
    seenKeys = Object.keys(input).sort();
    return { ok: true, value: {
      head,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: head }],
      checkRuns: [
        { name: "mstar-inspector review", status: "completed", conclusion: "success", headSha: head, id: 1, completedAt: "2026-12-19T10:00:00Z" },
        { name: "External Review", status: "completed", conclusion: "success", headSha: head, id: 2, completedAt: "2026-12-19T10:00:00Z" },
      ],
      issueComments: [{ body: "<!-- mstar-inspector:review:v1 publication:v1 mode=review sha=" + head + " -->\\nVerdict: " + tick + "ship it" + tick + "\\n", updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
      lineComments: [],
      compare: null,
    } };
  },
});
const cwd = mkdtempSync(join(tmpdir(), "provider-probe-cwd-"));
const definition = pr.getPrCommandDefinitions().find((entry) => entry.id === "pr.checks");
try {
  const envelope = await definition.execute(
    { pr: "7", provider: "checks-seam", botCheck: ["mstar-inspector review", "External Review"] },
    {
      cwd, controlRoot: join(cwd, ".mstar"),
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        async readInput() { return ""; },
        async spawn() { throw new Error("unexpected spawn"); },
        async startView() { throw new Error("unused"); },
        async openBrowser() { throw new Error("unused"); },
      },
    },
  );
  console.log(JSON.stringify({
    code: envelope.code,
    settled: envelope.data?.settled,
    bots: envelope.data?.bots?.map((bot) => [bot.name, bot.state, bot.settled]),
    seenKeys,
  }));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}`);
    const probe = JSON.parse(out) as { code: string; settled: boolean; bots: Array<[string, string, boolean]>; seenKeys: string[] };
    expect(probe.code).toBe("pr.checks.ok");
    expect(probe.seenKeys).toEqual(["commitShas", "head", "host", "markerPrefix", "maxPages", "owner", "pr", "repo"]);
    expect(probe.bots).toEqual([
      ["mstar-inspector review", "settled", true],
      ["External Review", "settled", true],
    ]);
    expect(probe.settled).toBe(true);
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
        async startView() { throw new Error("unused"); },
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

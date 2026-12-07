import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * The forge defaults are installed lazily, when a command family's execution
 * half first loads. These probes run each scenario in a fresh process because
 * the registry is a module singleton.
 */
const FAMILIES = resolve(import.meta.dir);

function run(script: string): string {
  const root = join(FAMILIES, ".tmp-provider-probe");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "run-"));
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

  test("a custom github provider registered before first merge-gate load is not overridden", () => {
    const out = run(`const registry = await import(${JSON.stringify(join(FAMILIES, "pr-providers.ts"))});
const custom = { resolve: () => { throw new Error("custom"); }, threads: () => { throw new Error("custom"); } };
registry.registerMergeGateProvider("github", custom);
await import(${JSON.stringify(join(FAMILIES, "pr.impl.ts"))});
console.log(registry.mergeGateProviders.get("github") === custom ? "kept" : "overridden");`);
    expect(out).toBe("kept");
  });
});

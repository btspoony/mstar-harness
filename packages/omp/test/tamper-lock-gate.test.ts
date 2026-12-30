import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mstarGates from "../src/hooks/pre/mstar-gates";

const roots: string[] = [];
let previousEnvLock: string | undefined;

beforeAll(() => {
  previousEnvLock = process.env.MSTAR_LOCKED_PATHS;
});

beforeEach(() => {
  delete process.env.MSTAR_LOCKED_PATHS;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (previousEnvLock === undefined) delete process.env.MSTAR_LOCKED_PATHS;
  else process.env.MSTAR_LOCKED_PATHS = previousEnvLock;
});

afterAll(() => {
  if (previousEnvLock === undefined) delete process.env.MSTAR_LOCKED_PATHS;
  else process.env.MSTAR_LOCKED_PATHS = previousEnvLock;
});

function makeCheckout(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-omp-tamper-lock-")));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, ".mstar"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, ".mstar", "locked-paths.json"),
    JSON.stringify({ paths: ["src/locked.ts"], reason: "acceptance contract" }),
  );
  return root;
}

function createGateHandler(): (event: unknown, ctx?: unknown) => Promise<unknown> {
  let handler: ((event: unknown, ctx?: unknown) => Promise<unknown>) | undefined;
  mstarGates({
    on: (_event: string, fn: (event: unknown, ctx?: unknown) => Promise<unknown>) => {
      handler = fn;
    },
    logger: { warn: () => undefined, error: () => undefined },
  } as never);
  if (handler === undefined) throw new Error("handler was not registered");
  return handler;
}

describe("omp mstar gate tamper-lock propagation", () => {
  test("blocks a write to a locked path with canonical code and unlock recovery", async () => {
    const root = makeCheckout();
    const handler = createGateHandler();
    const result = (await handler({
      toolName: "write",
      input: { path: join(root, "src", "locked.ts"), content: "tampered" },
    })) as { block?: boolean; reason?: string } | undefined;
    expect(result?.block).toBe(true);
    expect(result?.reason).toContain("write.tamper-lock");
    expect(result?.reason).toContain("mstar verify unlock-tests");
    expect(result?.reason).toContain("--reason");
  });

  test("allows a write to a non-locked path", async () => {
    const root = makeCheckout();
    const handler = createGateHandler();
    const result = await handler({
      toolName: "write",
      input: { path: join(root, "src", "free.ts"), content: "ok" },
    });
    expect(result).toBeUndefined();
  });
});

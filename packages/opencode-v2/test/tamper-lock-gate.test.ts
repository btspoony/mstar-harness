import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { writeBefore, type WriteBeforeEvent } from "../src/gates/write";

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
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-opencode-tamper-lock-")));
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

function writeEvent(path: string): WriteBeforeEvent {
  return {
    tool: "write",
    sessionID: "session-1",
    agent: "orchestrator",
    messageID: "message-1",
    id: "call-1",
    input: { path, content: "tampered" },
  } as unknown as WriteBeforeEvent;
}

describe("opencode write gate tamper-lock propagation", () => {
  test("blocks a write to a locked path with canonical code and unlock recovery", async () => {
    const root = makeCheckout();
    let caught: unknown;
    try {
      await Effect.runPromise(writeBefore(writeEvent(join(root, "src", "locked.ts"))));
    } catch (error) {
      caught = error;
    }
    const failure = caught as { _tag?: string; message?: string } | undefined;
    expect(failure?._tag).toBe("Tool.Error");
    const message = failure?.message ?? "";
    expect(message).toContain("write.tamper-lock");
    expect(message).toContain("mstar verify unlock-tests");
    expect(message).toContain("--reason");
  });

  test("allows a write to a non-locked path", async () => {
    const root = makeCheckout();
    await expect(
      Effect.runPromise(writeBefore(writeEvent(join(root, "src", "free.ts")))),
    ).resolves.toBeUndefined();
  });
});

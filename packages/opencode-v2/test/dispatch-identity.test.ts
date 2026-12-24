import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";

import { dispatchBefore, type DispatchBeforeEvent } from "../src/gates/dispatch";

let previousCwd: string;
let controlRoot: string;
let previousIdentity: string | undefined;

beforeAll(() => {
  previousCwd = process.cwd();
  previousIdentity = process.env.MSTAR_SESSION_IDENTITY;
  controlRoot = mkdtempSync(join(tmpdir(), "opencode-v2-identity-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: controlRoot });
  mkdirSync(join(controlRoot, ".mstar"), { recursive: true });
  writeFileSync(join(controlRoot, ".gitignore"), ".mstar/\n");
  writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
  execFileSync("git", ["add", ".gitignore", ".mstarc"], { cwd: controlRoot });
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd: controlRoot });
  process.chdir(controlRoot);
});

afterEach(() => {
  if (previousIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = previousIdentity;
});

afterAll(() => {
  if (previousIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = previousIdentity;
  process.chdir(previousCwd);
  rmSync(controlRoot, { recursive: true, force: true });
});

const hardAssignment = (executeAs: string): string => [
  "---",
  "enforcement: hard",
  `execute_as: ${executeAs}`,
  "delegation: forbidden",
  "task_category: logic",
  "task_budget: one implementer round",
  "working_branch: feature/opencode-v2-identity-test",
  "---",
  "",
  "## Assignment",
  "",
  "Execute the bounded unit.",
].join("\n");

function makeEvent(caller: string, target: string, prompt: string): DispatchBeforeEvent {
  return {
    tool: "subagent",
    sessionID: "session-1" as DispatchBeforeEvent["sessionID"],
    agent: caller as DispatchBeforeEvent["agent"],
    messageID: "message-1" as DispatchBeforeEvent["messageID"],
    id: "call-1" as DispatchBeforeEvent["id"],
    input: { agent: target, description: "dispatch", prompt },
  };
}

describe("OpenCode V2 dispatch MSTAR_SESSION_IDENTITY precedence", () => {
  test("Build + MSTAR_SESSION_IDENTITY=drt refuses with dispatch.anti-recursion.zero-delegation", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "drt";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("Build", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.zero-delegation"),
    });
  });

  test("lowercase build with padded MSTAR_SESSION_IDENTITY=drt trims and refuses zero-delegation", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "  drt  ";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("build", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.zero-delegation"),
    });
  });

  test("empty event.agent + MSTAR_SESSION_IDENTITY=drt resolves caller as drt", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "drt";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.zero-delegation"),
    });
  });

  test("unknown MSTAR_SESSION_IDENTITY on build is ignored", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "not-a-layer0-role";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("build", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).resolves.toBeUndefined();
  });

  test("explicit overlay agent wins over MSTAR_SESSION_IDENTITY", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "drt";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("orchestrator", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).resolves.toBeUndefined();
  });

  test("leaf role cross-role dispatch (fullstack-dev -> frontend-dev) is refused even with MSTAR_SESSION_IDENTITY=orche", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "orche";
    const error = await Effect.runPromise(
      dispatchBefore(makeEvent("fullstack-dev", "frontend-dev", hardAssignment("frontend-dev"))),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Tool.Error);
    expect((error as Tool.Error).message).toContain("dispatch.anti-recursion.zero-delegation");
  });

  test("uppercase MSTAR_SESSION_IDENTITY=DRT is lowercased and refuses zero-delegation", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "DRT";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("Build", "fullstack-dev", hardAssignment("fullstack-dev")))),
    ).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.zero-delegation"),
    });
  });

  test("target role comparison normalizes input.agent and execute_as symmetrically", async () => {
    process.env.MSTAR_SESSION_IDENTITY = "pm";
    await expect(
      Effect.runPromise(dispatchBefore(makeEvent("Build", " @Fullstack-Dev ", hardAssignment("fullstack-dev (track T2)")))),
    ).resolves.toBeUndefined();
  });
});

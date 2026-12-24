import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";
import { composeDispatchGate, parseAssignmentFields } from "@mstar-harness/engine/workflow";
import type { Context } from "@opencode/plugin/effect/plugin";
import type { ToolHooks } from "@opencode/plugin/effect/tool";

import { registerDispatchGate } from "../hooks/mod";

// why: The dispatch gate reads the process control root. Keep it on a clean temp
// Git worktree so the developer's checkout state cannot decide the test.
let previousCwd: string;
let controlRoot: string;
beforeAll(() => {
  previousCwd = process.cwd();
  controlRoot = mkdtempSync(join(tmpdir(), "opencode-v2-gate-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: controlRoot });
  mkdirSync(join(controlRoot, ".mstar"), { recursive: true });
  writeFileSync(join(controlRoot, ".gitignore"), ".mstar/\n");
  writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
  execFileSync("git", ["add", ".gitignore", ".mstarc"], { cwd: controlRoot });
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd: controlRoot });
  process.chdir(controlRoot);
});
afterAll(() => {
  process.chdir(previousCwd);
  rmSync(controlRoot, { recursive: true, force: true });
});

let savedSessionIdentity: string | undefined;
beforeEach(() => {
  savedSessionIdentity = process.env.MSTAR_SESSION_IDENTITY;
  delete process.env.MSTAR_SESSION_IDENTITY;
});
afterEach(() => {
  if (savedSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = savedSessionIdentity;
});

type ExecuteBeforeEvent = ToolHooks["execute.before"];
type GateCallback = (event: ExecuteBeforeEvent) => Effect.Effect<void, Tool.Error>;
type GateLogger = (level: "info" | "warn" | "error", message: string) => void;

const validAssignment = (executeAs = "fullstack-dev", enforcement = ""): string => [
  "---",
  `execute_as: ${executeAs}`,
  "delegation: forbidden",
  "task_category: logic",
  "task_budget: one implementer round",
  "working_branch: feature/opencode-v2-dispatch-test",
  enforcement,
  "---",
  "",
  "## Assignment",
  "",
  "Do the thing, evidence-first.",
].filter(Boolean).join("\n");

function makeEvent(caller: string, target: string, prompt: unknown): ExecuteBeforeEvent {
  return {
    tool: "subagent",
    sessionID: "session-1" as ExecuteBeforeEvent["sessionID"],
    agent: caller as ExecuteBeforeEvent["agent"],
    messageID: "message-1" as ExecuteBeforeEvent["messageID"],
    id: "call-1" as ExecuteBeforeEvent["id"],
    input: { agent: target, description: "dispatch", prompt },
  };
}

async function fixture(logger?: GateLogger) {
  const kinds: string[] = [];
  let callback: GateCallback | undefined;
  const context = {
    tool: {
      hook: (kind: string, handler: GateCallback) => {
        kinds.push(kind);
        callback = handler;
        return Effect.succeed({ dispose: Effect.void });
      },
    },
  } as unknown as Context;
  await Effect.runPromise(Effect.scoped(registerDispatchGate(context, logger === undefined ? undefined : { logger })));
  if (!callback) throw new Error("dispatch hook was not registered");
  let bodyCalls = 0;
  return {
    kinds,
    invoke: async (event: ExecuteBeforeEvent) => {
      await Effect.runPromise(callback!(event));
      bodyCalls++;
    },
    bodyCalls: () => bodyCalls,
  };
}

function withEnforcement(text: string, enforcement: "hard"): string {
  return text.replace("---\n", `---\nenforcement: ${enforcement}\n`);
}

describe("OpenCode V2 subagent dispatch gate", () => {
  test("allows a target whose input.agent matches the Assignment Execute as", async () => {
    const harness = await fixture();
    await harness.invoke(makeEvent("orchestrator", "fullstack-dev", validAssignment()));
    expect(harness.kinds).toEqual(["execute.before"]);
    expect(harness.bodyCalls()).toBe(1);
  });

  test("allows a build caller to dispatch a valid Assignment", async () => {
    const harness = await fixture();
    await harness.invoke(makeEvent("build", "fullstack-dev", validAssignment()));
    expect(harness.bodyCalls()).toBe(1);
  });

  test("warn mode logs missing core-field violations and still reaches the tool body", async () => {
    const logs: string[] = [];
    const harness = await fixture((_level, message) => logs.push(message));
    const prompt = validAssignment().replace("execute_as: fullstack-dev\n", "");
    await harness.invoke(makeEvent("orchestrator", "fullstack-dev", prompt));
    expect(harness.bodyCalls()).toBe(1);
    expect(logs.join("\n")).toContain("assignment.field.execute-as");
  });

  test("hard mode returns typed Tool.Error before the body for missing core fields", async () => {
    const harness = await fixture();
    const prompt = withEnforcement(validAssignment().replace("execute_as: fullstack-dev\n", ""), "hard");
    await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", prompt))).rejects.toBeInstanceOf(Tool.Error);
    expect(harness.bodyCalls()).toBe(0);
  });

  test("warn mode proceeds on missing branch form and hard mode refuses it", async () => {
    const logs: string[] = [];
    const warn = await fixture((_level, message) => logs.push(message));
    const missingBranch = validAssignment().replace("working_branch: feature/opencode-v2-dispatch-test", "");
    expect(parseAssignmentFields(missingBranch).workingBranch).toBeUndefined();
    expect(composeDispatchGate(missingBranch, { caller: "orchestrator", callerRequired: true }).violations.map((violation) => violation.code)).toContain("assignment.field.branch-missing");
    await warn.invoke(makeEvent("orchestrator", "fullstack-dev", missingBranch));
    expect(warn.bodyCalls()).toBe(1);
    expect(logs.join("\n")).toContain("assignment.field.branch-missing");

    const hard = await fixture();
    const prompt = withEnforcement(missingBranch, "hard");
    await expect(hard.invoke(makeEvent("orchestrator", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("assignment.field.branch-missing"),
    });
    expect(hard.bodyCalls()).toBe(0);
  });

  test("warn mode proceeds and hard mode refuses the protected default branch", async () => {
    const logs: string[] = [];
    const unsafeBranch = validAssignment().replace("feature/opencode-v2-dispatch-test", "main");
    const warn = await fixture((_level, message) => logs.push(message));
    await warn.invoke(makeEvent("orchestrator", "fullstack-dev", unsafeBranch));
    expect(warn.bodyCalls()).toBe(1);
    expect(logs.join("\n")).toContain("dispatch.default-branch.protected");

    const hard = await fixture();
    const prompt = withEnforcement(unsafeBranch, "hard");
    await expect(hard.invoke(makeEvent("orchestrator", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.default-branch.protected"),
    });
    expect(hard.bodyCalls()).toBe(0);
  });

  test("uses event.agent as caller rather than input.agent target", async () => {
    const harness = await fixture();
    await harness.invoke(makeEvent("orchestrator", "fullstack-dev", validAssignment("fullstack-dev", "enforcement: hard")));
    expect(harness.bodyCalls()).toBe(1);
  });

  test("refuses target/Execute as mismatch before a self-dispatch bypass", async () => {
    const harness = await fixture();
    const prompt = withEnforcement(validAssignment("orchestrator"), "hard");
    await expect(harness.invoke(makeEvent("fullstack-dev", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringMatching(/input\.agent.*fullstack-dev[\s\S]*Execute as.*orchestrator[\s\S]*align.*correct.*no subagent was spawned/i),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("refuses a writable target disguised as a read-only Execute as role", async () => {
    const harness = await fixture();
    const prompt = withEnforcement(validAssignment("explore"), "hard");
    await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringMatching(/dispatch\.target-role-mismatch[\s\S]*"fullstack-dev"[\s\S]*"explore"[\s\S]*align.*correct/i),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("refuses a read-only target disguised as a writable Execute as role", async () => {
    const harness = await fixture();
    const prompt = withEnforcement(validAssignment("fullstack-dev"), "hard");
    await expect(harness.invoke(makeEvent("orchestrator", "explore", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringMatching(/dispatch\.target-role-mismatch[\s\S]*"explore"[\s\S]*"fullstack-dev"[\s\S]*align.*correct/i),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("refuses a missing input.agent target before dispatch admission", async () => {
    const harness = await fixture();
    const event = makeEvent("orchestrator", "fullstack-dev", validAssignment());
    event.input = { description: "dispatch", prompt: validAssignment() };
    await expect(harness.invoke(event)).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.target-role-missing"),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("hard mode refuses caller/target recursion with engine code and recovery", async () => {
    const harness = await fixture();
    const prompt = withEnforcement(validAssignment(), "hard");
    await expect(harness.invoke(makeEvent("fullstack-dev", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringMatching(/dispatch\.anti-recursion\.zero-delegation[\s\S]*complete the work directly in this session/),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("hard mode refuses an orchestrator self-dispatch and invalid orchestrator target", async () => {
    const harness = await fixture();
    const selfPrompt = withEnforcement(validAssignment("orche"), "hard");
    await expect(harness.invoke(makeEvent("orchestrator", "orche", selfPrompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.self-type"),
    });
    expect(harness.bodyCalls()).toBe(0);

    const aliasTarget = withEnforcement(validAssignment("orchestrator"), "hard");
    await expect(harness.invoke(makeEvent("orchestrator", "orchestrator", aliasTarget))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.target.invalid"),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("empty caller is terminally refused in both soft and hard modes", async () => {
    const warn = await fixture();
    await expect(warn.invoke(makeEvent("", "fullstack-dev", validAssignment()))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.empty-binding"),
    });
    expect(warn.bodyCalls()).toBe(0);

    const hard = await fixture();
    const prompt = withEnforcement(validAssignment(), "hard");
    await expect(hard.invoke(makeEvent("", "fullstack-dev", prompt))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.anti-recursion.empty-binding"),
    });
    expect(hard.bodyCalls()).toBe(0);

    const prev = process.env.MSTAR_SESSION_IDENTITY;
    try {
      for (const identity of ["pm+orche", "orche", "pm", "mgr"]) {
        process.env.MSTAR_SESSION_IDENTITY = identity;
        await expect(warn.invoke(makeEvent("", "fullstack-dev", validAssignment()))).rejects.toMatchObject({
          _tag: "Tool.Error",
          message: expect.stringContaining("dispatch.anti-recursion.empty-binding"),
        });
      }
    } finally {
      if (prev === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
      else process.env.MSTAR_SESSION_IDENTITY = prev;
    }
    expect(warn.bodyCalls()).toBe(0);
  });

  test("missing prompt refuses as typed schema drift instead of skipping validation", async () => {
    const harness = await fixture();
    const event = makeEvent("orchestrator", "fullstack-dev", undefined);
    event.input = { agent: "fullstack-dev", description: "dispatch" };
    await expect(harness.invoke(event)).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("input.prompt"),
    });
    expect(harness.bodyCalls()).toBe(0);
  });
});

/** The retired body-label format of the same dispatch — same fields as
 * `**Label**` body lines (the format front matter replaced).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/opencode-v2-dispatch-test
**Task budget (implement / ops rounds)**: one implementer round

Do the thing, evidence-first.
`;

describe("OpenCode V2 dispatch-matrix parity", () => {
  const readOnlyAssignment = (executeAs = "verifier", enforcement = ""): string => [
    "---",
    `execute_as: ${executeAs}`,
    "delegation: forbidden",
    "task_category: verification",
    "task_budget: one verifier round",
    enforcement,
    "---",
    "",
    "## Assignment",
    "",
    "Verify the change.",
  ].filter(Boolean).join("\n");

  const withEnv = async (value: string | undefined, fn: () => Promise<void>) => {
    const prev = process.env.MSTAR_SESSION_IDENTITY;
    if (value === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = value;
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
      else process.env.MSTAR_SESSION_IDENTITY = prev;
    }
  };

  test("admits allowed DISPATCH_MATRIX pairs including build default and pm+orche", async () => {
    const cases: Array<[string, string, string, string | undefined]> = [
      ["orche", "mgr", validAssignment("mgr"), undefined],
      ["pm+orche", "mgr", validAssignment("mgr"), undefined],
      ["pm", "verifier", readOnlyAssignment("verifier"), undefined],
      ["pm", "fullstack-dev", validAssignment("fullstack-dev"), undefined],
      ["mgr", "verifier", readOnlyAssignment("verifier"), undefined],
      ["build", "fullstack-dev", validAssignment("fullstack-dev"), undefined],
      ["build", "mgr", validAssignment("mgr"), "pm+orche"],
    ];
    for (const [caller, target, prompt, env] of cases) {
      await withEnv(env, async () => {
        const harness = await fixture();
        await harness.invoke(makeEvent(caller, target, prompt));
        expect(harness.bodyCalls()).toBe(1);
      });
    }
  });

  test("terminally refuses leaf, drt, and empty callers on plain non-Assignment prompts in soft and hard modes", async () => {
    const cases: Array<[string, string, string | undefined]> = [
      ["fullstack-dev", "dispatch.anti-recursion.zero-delegation", undefined],
      ["verifier", "dispatch.anti-recursion.zero-delegation", undefined],
      ["drt", "dispatch.anti-recursion.zero-delegation", undefined],
      ["build", "dispatch.anti-recursion.zero-delegation", "drt"],
      ["", "dispatch.anti-recursion.empty-binding", undefined],
    ];
    for (const [caller, expectedCode, env] of cases) {
      await withEnv(env, async () => {
        const soft = await fixture();
        await expect(soft.invoke(makeEvent(caller, "verifier", "just search src/"))).rejects.toMatchObject({
          _tag: "Tool.Error",
          message: expect.stringContaining(expectedCode),
        });
        expect(soft.bodyCalls()).toBe(0);

        writeFileSync(join(controlRoot, ".mstarc"), "[config]\nenforcement=hard\n");
        try {
          const hard = await fixture();
          await expect(hard.invoke(makeEvent(caller, "verifier", "just search src/"))).rejects.toMatchObject({
            _tag: "Tool.Error",
            message: expect.stringContaining(expectedCode),
          });
          expect(hard.bodyCalls()).toBe(0);
        } finally {
          writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
        }
      });
    }
  });

  test("terminally refuses disallowed targets and unauthorized pm -> mgr in both soft and hard modes", async () => {
    const cases: Array<[string, string]> = [
      ["orche", "pm"],
      ["pm", "orche"],
      ["pm", "pm-iteration"],
      ["pm", "drt"],
      ["pm", "explore"],
      ["pm", "scout"],
      ["pm", "unknown"],
    ];
    for (const enforcement of ["", "enforcement: hard"]) {
      for (const [caller, target] of cases) {
        const harness = await fixture();
        await expect(harness.invoke(makeEvent(caller, target, validAssignment(target, enforcement)))).rejects.toMatchObject({
          _tag: "Tool.Error",
          message: expect.stringContaining("dispatch.target.invalid"),
        });
        expect(harness.bodyCalls()).toBe(0);
      }
      const pmToMgr = await fixture();
      await expect(pmToMgr.invoke(makeEvent("pm", "mgr", validAssignment("mgr", enforcement)))).rejects.toMatchObject({
        _tag: "Tool.Error",
        message: expect.stringMatching(/dispatch\.target\.mgr-unauthorized[\s\S]*pm\+orche[\s\S]*orche/),
      });
      expect(pmToMgr.bodyCalls()).toBe(0);
    }
  });

  test("unknown caller warns non-terminally in soft mode and blocks in hard mode", async () => {
    const logs: string[] = [];
    const soft = await fixture((_level, message) => logs.push(message));
    await soft.invoke(makeEvent("rogue-caller", "fullstack-dev", validAssignment()));
    expect(soft.bodyCalls()).toBe(1);
    expect(logs.join("\n")).toContain("dispatch.caller.unknown");
    expect(logs.join("\n")).toContain("fix:");

    const hard = await fixture();
    await expect(hard.invoke(makeEvent("rogue-caller", "fullstack-dev", withEnforcement(validAssignment(), "hard")))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringMatching(/dispatch\.caller\.unknown[\s\S]*Recovery:/),
    });
    expect(hard.bodyCalls()).toBe(0);
  });

  test("pm -> mgr plain prompt is terminally refused even in soft mode", async () => {
    const soft = await fixture();
    await expect(soft.invoke(makeEvent("pm", "mgr", "just search src/"))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.target.mgr-unauthorized"),
    });
    expect(soft.bodyCalls()).toBe(0);
  });

  test("unknown caller on plain prompt is refused under repo-level hard enforcement", async () => {
    writeFileSync(join(controlRoot, ".mstarc"), "[config]\nenforcement=hard\n");
    try {
      const hard = await fixture();
      await expect(hard.invoke(makeEvent("unknown-agent", "fullstack-dev", "just search src/"))).rejects.toMatchObject({
        _tag: "Tool.Error",
        message: expect.stringContaining("dispatch.caller.unknown"),
      });
      expect(hard.bodyCalls()).toBe(0);
    } finally {
      writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
    }
  });
});

describe("D14/D16 assignment source (pointer parity and legacy refusal)", () => {
  test("a pointer under an accepted assignment home produces the SAME decision as the inline form", async () => {
    const logs: string[] = [];
    // Inline: missing-branch violations in warn mode.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const inlineBranchless = validAssignment().replace("working_branch: feature/opencode-v2-dispatch-test", "");
    const warnInline = await fixture((_level, message) => logs.push("inline: " + message));
    await warnInline.invoke(makeEvent("orchestrator", "fullstack-dev", inlineBranchless));
    const inlineCodes = logs.filter((l) => l.startsWith("inline: ")).join("\n");

    const logs2: string[] = [];
    const warnPointer = await fixture((_level, message) => logs2.push(message));
    mkdirSync(join(controlRoot, ".mstar", "assignments"), { recursive: true });
    const file = join(controlRoot, ".mstar", "assignments", "pointer-target.md");
    writeFileSync(file, inlineBranchless);
    await warnPointer.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${file}`));
    expect(warnPointer.bodyCalls()).toBe(1);
    expect(logs2.join("\n")).toContain("assignment.field.branch-missing");
    // Same decision as inline: the one violation code matches.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(inlineCodes).toContain("assignment.field.branch-missing");
  });

  test("an out-of-home pointer refuses dispatch.assignment.path — fail-closed before the tool body under SOFT enforcement", async () => {
    const harness = await fixture();
    const outside = join(controlRoot, "outside-assignment.md");
    writeFileSync(outside, validAssignment());
 // Critical source-resolution refusal: hard independent of document/repo
 // enforcement — the typed Tool.Error refuses even on the soft tree, and
 // the tool body is never reached.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${outside}`))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.assignment.path"),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("a null control harness root refuses the pointer — the tool body is never reached", async () => {
 // A bare non-git directory: no checkout, no `.mstar` — the resolver cannot
 // answer a root, so the pointer can never be containment-checked.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const bare = mkdtempSync(join(tmpdir(), "opencode-v2-null-root-"));
    writeFileSync(join(bare, "a.md"), validAssignment());
    process.chdir(bare);
    try {
      const harness = await fixture();
      await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${join(bare, "a.md")}`))).rejects.toMatchObject({
        _tag: "Tool.Error",
        message: expect.stringContaining("dispatch.assignment.path"),
      });
      expect(harness.bodyCalls()).toBe(0);
    } finally {
      process.chdir(controlRoot);
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("an out-of-home pointer under repo-level hard refuses the dispatch", async () => {
    writeFileSync(join(controlRoot, ".mstarc"), "[config]\nenforcement=hard\n");
    try {
      const harness = await fixture();
      const outside = join(controlRoot, "outside-hard-assignment.md");
      writeFileSync(outside, validAssignment());
      await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${outside}`))).rejects.toMatchObject({
        _tag: "Tool.Error",
        message: expect.stringContaining("dispatch.assignment.path"),
      });
      expect(harness.bodyCalls()).toBe(0);
    } finally {
      writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
    }
  });

  test("a body-label prompt refuses dispatch.assignment.legacy-format in the soft default (terminal)", async () => {
    const harness = await fixture();
    // No repo hard setting, no document enforcement: the retired format has
    // no verified declaration, so the subagent is never spawned.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", LEGACY_BODY_LABEL))).rejects.toMatchObject({
      _tag: "Tool.Error",
      message: expect.stringContaining("dispatch.assignment.legacy-format"),
    });
    expect(harness.bodyCalls()).toBe(0);
  });

  test("an empty pointed file is validated as an invalid Assignment, not a silent prompt", async () => {
    mkdirSync(join(controlRoot, ".mstar", "assignments"), { recursive: true });
    const file = join(controlRoot, ".mstar", "assignments", "empty-target.md");
    writeFileSync(file, "");
    const logs: string[] = [];
    const soft = await fixture((_level, message) => logs.push(message));
    await soft.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${file}`));
    expect(soft.bodyCalls()).toBe(1);
    // The pointer named an Assignment: an empty file is that Assignment's
    // shape violation, never the silent non-Assignment prompt path.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(logs.join("\n")).toContain("dispatch.assignment.shape");
  });

  test("a pointed document that declares hard enforcement refuses like the inline form", async () => {
    // Missing every declaration but `execute_as`: both forms carry the same
    // front matter, so both must refuse with the same field code.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const unshapedHard = "---\nenforcement: hard\nexecute_as: fullstack-dev\n---\n\nMissing the rest.\n";
    const inline = await fixture();
    const inlineError = await inline.invoke(makeEvent("orchestrator", "fullstack-dev", unshapedHard)).catch((error: unknown) => error);
    expect(inlineError).toBeInstanceOf(Tool.Error);
    expect((inlineError as Tool.Error).message).toContain("assignment.field.task-category");
    expect(inline.bodyCalls()).toBe(0);

    mkdirSync(join(controlRoot, ".mstar", "assignments"), { recursive: true });
    const file = join(controlRoot, ".mstar", "assignments", "hard-parity.md");
    writeFileSync(file, unshapedHard);
    const pointer = await fixture();
    const pointerError = await pointer.invoke(makeEvent("orchestrator", "fullstack-dev", `Assignment file: ${file}`)).catch((error: unknown) => error);
    expect(pointerError).toBeInstanceOf(Tool.Error);
    expect((pointerError as Tool.Error).message).toContain("assignment.field.task-category");
    expect(pointer.bodyCalls()).toBe(0);
  });

  test("the legacy refusal under repo-level hard refuses the dispatch", async () => {
    writeFileSync(join(controlRoot, ".mstarc"), "[config]\nenforcement=hard\n");
    try {
      const harness = await fixture();
      await expect(harness.invoke(makeEvent("orchestrator", "fullstack-dev", LEGACY_BODY_LABEL))).rejects.toMatchObject({
        _tag: "Tool.Error",
        message: expect.stringContaining("dispatch.assignment.legacy-format"),
      });
      expect(harness.bodyCalls()).toBe(0);
    } finally {
      writeFileSync(join(controlRoot, ".mstarc"), "[config]\n");
    }
  });
});

import { describe, expect, test } from "bun:test";
import { executeCommand } from "./definitions.js";
import { getValidationCommandDefinitions } from "./families/validation.js";
import type { CommandDefinition, InvocationContext } from "./types.js";

function context(signal: AbortSignal = new AbortController().signal): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => {
        throw new Error("unused in worktree payload tests");
      },
      openBrowser: async () => {
        throw new Error("unused in worktree payload tests");
      },
    },
  };
}

function worktreeCheckDefinition(): CommandDefinition {
  const definition = getValidationCommandDefinitions().find((entry) => entry.id === "worktree.check");
  if (definition === undefined) throw new Error("worktree.check definition not found");
  return definition;
}

function tracksDescriptor(): NonNullable<CommandDefinition["payloads"]>[string] {
  const descriptor = worktreeCheckDefinition().payloads?.tracks;
  if (descriptor === undefined) throw new Error("tracks payload descriptor not declared");
  return descriptor;
}

function commitBoundaryDescriptor(): NonNullable<CommandDefinition["payloads"]>[string] {
  const descriptor = worktreeCheckDefinition().payloads?.commitBoundary;
  if (descriptor === undefined) throw new Error("commitBoundary payload descriptor not declared");
  return descriptor;
}

const commitBoundaryPayload = {
  repo: "/tmp/mstar-commit-boundary-repo",
  base: "1111111111111111111111111111111111111111",
  head: "2222222222222222222222222222222222222222",
  testCommand: "bun test packages/engine/test/worktree.test.ts",
};

describe("worktree tracks payload", () => {
  test("tracks publishes a typed payload descriptor instead of an opaque string", () => {
    const definition = worktreeCheckDefinition();
    const descriptor = tracksDescriptor();
    expect(descriptor.schema.safeParse([{ worktreePath: "/tmp/wt", workingBranch: "feature/x" }]).success).toBe(true);
    // The published input schema IS the runtime contract: a typed array with
    // both required members, not an opaque placeholder that also admits strings.
    const inputSchema = definition.input.toJSONSchema() as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(inputSchema.properties.tracks).toMatchObject({ type: "array" });
    const items = inputSchema.properties.tracks.items as { required?: readonly string[] };
    expect(items.required).toEqual(expect.arrayContaining(["worktreePath", "workingBranch"]));
  });

  test("family validates tracks at the input boundary with indexed paths", async () => {
    // The string transport form is no longer advertised: the boundary refuses it.
    expect(worktreeCheckDefinition().input.safeParse({ l2: true, tracks: "[{bad" }).success).toBe(false);

    const missing = await executeCommand("worktree.check", { l2: true, tracks: [{ worktreePath: "/tmp/wt" }] }, context());
    expect(missing).toMatchObject({ status: "usage", exitCode: 2 });
    expect(missing.status === "usage" && missing.message.includes("tracks[0].workingBranch")).toBe(true);

    const wrongType = await executeCommand("worktree.check", { l2: true, tracks: [{ worktreePath: 7, workingBranch: "b" }] }, context());
    expect(wrongType).toMatchObject({ status: "usage", exitCode: 2 });
    expect(wrongType.status === "usage" && wrongType.message.includes("tracks[0].worktreePath")).toBe(true);

    const emptyString = await executeCommand("worktree.check", { l2: true, tracks: "" }, context());
    expect(emptyString).toMatchObject({ status: "usage", exitCode: 2 });

    const rawString = await executeCommand("worktree.check", { l2: true, tracks: "[{bad" }, context());
    expect(rawString).toMatchObject({ status: "usage", exitCode: 2 });
  });

  test("valid CLI JSON and MCP object arrays reach the same domain check", async () => {
    const descriptor = tracksDescriptor();
    const cliDecoded = JSON.parse('[{"worktreePath":"/tmp/wt","workingBranch":"feature/x"}]') as unknown;
    expect(descriptor.schema.safeParse(cliDecoded).success).toBe(true);
    expect(descriptor.schema.safeParse([{ worktreePath: "/tmp/wt", workingBranch: "feature/x" }]).success).toBe(true);

    const emptyTracks = await executeCommand("worktree.check", { l2: true, tracks: [] }, context());
    expect(emptyTracks).toMatchObject({ status: "refused", code: "worktree.l2.no-tracks", exitCode: 1 });

    const missingPath = `/tmp/mstar-wt-payload-missing-${process.pid}`;
    const gateRan = await executeCommand(
      "worktree.check",
      { l2: true, tracks: [{ worktreePath: missingPath, workingBranch: "feature/x" }] },
      context(),
    );
    expect(gateRan).toMatchObject({ status: "refused", code: "worktree.l2.track-missing", exitCode: 1 });
  });

  test("absent tracks and the L1 path keep their usage gates", async () => {
    const absent = await executeCommand("worktree.check", { l2: true }, context());
    expect(absent).toMatchObject({ status: "usage", exitCode: 2 });
    expect(absent.status === "usage" && absent.message.includes("--tracks")).toBe(true);

    const l1 = await executeCommand("worktree.check", {}, context());
    expect(l1).toMatchObject({ status: "usage", exitCode: 2 });
    expect(l1.status === "usage" && l1.message.includes("<plan-id>")).toBe(true);
  });

  test("track schema rejects wrong-typed members with indexed paths", () => {
    const descriptor = tracksDescriptor();
    const wrong = descriptor.schema.safeParse([{ worktreePath: 7, workingBranch: "feature/x" }]);
    if (wrong.success) throw new Error("expected wrong-typed track member to fail validation");
    expect(wrong.success).toBe(false);
    expect(wrong.error.issues[0]?.path).toEqual([0, "worktreePath"]);
  });
});

describe("worktree commit boundary payload", () => {
  test("commitBoundary publishes a typed payload with its defaults and shell contract", () => {
    const definition = worktreeCheckDefinition();
    const descriptor = commitBoundaryDescriptor();
    expect(descriptor.schema.safeParse(commitBoundaryPayload).success).toBe(true);
    // The published input schema IS the runtime contract: a typed object whose
    // member descriptions carry the engine defaults and the shell semantics a
    // caller cannot otherwise discover.
    const inputSchema = definition.input.toJSONSchema() as {
      properties: Record<string, {
        type?: string;
        required?: readonly string[];
        properties?: Record<string, { description?: string; pattern?: string }>;
      }>;
    };
    const published = inputSchema.properties.commitBoundary;
    expect(published).toMatchObject({ type: "object" });
    expect(published.required).toEqual(expect.arrayContaining(["repo", "base", "head", "testCommand"]));
    // The engine's admitted ranges, defaults, shell contract and termination
    // bound are published: a caller cannot otherwise know what is accepted.
    expect(published.properties?.maxCommits?.description).toContain("default 50");
    expect(published.properties?.maxCommits?.description).toContain("1..1500");
    expect(published.properties?.maxCommits).toMatchObject({ minimum: 1, maximum: 1500 });
    expect(published.properties?.timeoutMs?.description).toContain("default 10000");
    expect(published.properties?.timeoutMs?.description).toContain("1..2147483647");
    expect(published.properties?.timeoutMs?.description).toContain("independent");
    expect(published.properties?.timeoutMs).toMatchObject({ minimum: 1, maximum: 2_147_483_647 });
    // No process argument can carry a NUL byte, so every member publishes the
    // same refusal instead of failing inside Git or the shell.
    for (const member of ["repo", "base", "head", "testCommand"] as const) {
      expect(published.properties?.[member]?.pattern).toContain("\\u0000");
    }
    expect(published.properties?.testCommand?.description).toContain("shell-interpreted");
    expect(published.properties?.testCommand?.description).toContain("install/build");
    expect(published.properties?.testCommand?.description).toContain("not a sandbox");
    // Termination is an ATTEMPT; an unreached tree leaves a descendant
    // unconfirmed, and an escaped descendant is bounded only by the grace return.
    expect(published.properties?.testCommand?.description).toContain("attempted");
    expect(published.properties?.testCommand?.description).toContain("process group");
    expect(published.properties?.testCommand?.description).toContain("win32");
    expect(published.properties?.testCommand?.description).toContain("unconfirmed");
    expect(published.properties?.testCommand?.description).toContain("grace");
    // The command contract names the single bounded walk and its named
    // refusals, so a refused range is discoverable before it happens.
    expect(worktreeCheckDefinition().description).toContain("reverse-topological");
    expect(worktreeCheckDefinition().description).toContain("traversal bound");
    expect(worktreeCheckDefinition().description).toContain("worktree.commit.range-timeout");
    expect(worktreeCheckDefinition().description).toContain("worktree.commit.range-too-large");
    expect(worktreeCheckDefinition().description).toContain("after enumeration");
    expect(worktreeCheckDefinition().description).not.toContain("two-phase");
    // range-too-large has two distinct recoveries: a count over maxCommits may
    // raise the cap, while a Git id-budget overflow can only narrow/split.
    expect(worktreeCheckDefinition().description).toContain("raise maxCommits up to 1500");
    expect(worktreeCheckDefinition().description).toContain("id-budget overflow");
    expect(worktreeCheckDefinition().description).toContain("does not widen");
    // Cancellation and cleanup are attempt-only: the bounded return makes no
    // claim that a descendant exited and leftovers are reported separately.
    expect(published.properties?.maxCommits?.description).toContain("after the range is enumerated");
    expect(published.properties?.maxCommits?.description).toContain("never widens the fixed Git id budget");
    expect(published.properties?.testCommand?.description).toContain("attempts to terminate");
    expect(published.properties?.testCommand?.description).toContain("reported separately");
  });

  test("family validates commitBoundary at the input boundary", async () => {
    const withoutCommand = {
      repo: commitBoundaryPayload.repo,
      base: commitBoundaryPayload.base,
      head: commitBoundaryPayload.head,
    };
    const missing = await executeCommand("worktree.check", { commitBoundary: withoutCommand }, context());
    expect(missing).toMatchObject({ status: "usage", exitCode: 2 });
    expect(missing.status === "usage" && missing.message.includes("commitBoundary.testCommand")).toBe(true);

    const wrongType = await executeCommand(
      "worktree.check",
      { commitBoundary: { ...commitBoundaryPayload, maxCommits: "lots" } },
      context(),
    );
    expect(wrongType).toMatchObject({ status: "usage", exitCode: 2 });
    expect(wrongType.status === "usage" && wrongType.message.includes("commitBoundary.maxCommits")).toBe(true);

    const nonPositive = await executeCommand(
      "worktree.check",
      { commitBoundary: { ...commitBoundaryPayload, timeoutMs: -1 } },
      context(),
    );
    expect(nonPositive).toMatchObject({ status: "usage", exitCode: 2 });
    expect(nonPositive.status === "usage" && nonPositive.message.includes("commitBoundary.timeoutMs")).toBe(true);

    const rawString = await executeCommand("worktree.check", { commitBoundary: "{not json" }, context());
    expect(rawString).toMatchObject({ status: "usage", exitCode: 2 });
  });

  test("the admitted ranges refuse out-of-bound values with a named message", async () => {
    for (const [member, value, range] of [
      ["maxCommits", 0, "1..1500"],
      ["maxCommits", 1501, "1..1500"],
      ["timeoutMs", 0, "1..2147483647"],
      ["timeoutMs", 2_147_483_648, "1..2147483647"],
    ] as const) {
      const result = await executeCommand(
        "worktree.check",
        { commitBoundary: { ...commitBoundaryPayload, [member]: value } },
        context(),
      );
      expect(result).toMatchObject({ status: "usage", exitCode: 2 });
      // The refusal carries the offending member and the admitted range, so a
      // caller learns the bound instead of only "expected number >= 1".
      const serialized = JSON.stringify(result);
      expect(serialized).toContain(`commitBoundary.${member}`);
      expect(serialized).toContain(range);
    }
    // The range edges stay admissible.
    for (const [member, value] of [["maxCommits", 1], ["maxCommits", 1500], ["timeoutMs", 1], ["timeoutMs", 2_147_483_647]] as const) {
      expect(commitBoundaryDescriptor().schema.safeParse({ ...commitBoundaryPayload, [member]: value }).success).toBe(true);
    }
  });

  test("repo, base, head and testCommand refuse a NUL byte at the input boundary", async () => {
    for (const member of ["repo", "base", "head", "testCommand"] as const) {
      const result = await executeCommand(
        "worktree.check",
        { commitBoundary: { ...commitBoundaryPayload, [member]: `${String(commitBoundaryPayload[member])}\u0000` } },
        context(),
      );
      expect(result).toMatchObject({ status: "usage", exitCode: 2 });
      const serialized = JSON.stringify(result);
      expect(serialized).toContain(`commitBoundary.${member}`);
      expect(serialized).toContain("NUL");
    }
  });

  test("an aborted invocation context reaches the engine as worktree.commit.cancelled", async () => {
    // The command forwards the invocation signal, so a cancellation that
    // arrives before the first boundary returns the engine's cancelled verdict
    // instead of creating a checkout.
    const controller = new AbortController();
    controller.abort();
    const result = await executeCommand(
      "worktree.check",
      { commitBoundary: commitBoundaryPayload },
      context(controller.signal),
    );
    expect(result).toMatchObject({ status: "refused", code: "worktree.commit.cancelled", exitCode: 1 });
    expect(result.status === "refused" && result.message.includes("cancelled before the first boundary")).toBe(true);
  });

  test("--commit-boundary is an exclusive selector", async () => {
    const conflicts = [
      ["--l2", { l2: true, tracks: [{ worktreePath: "/tmp/wt", workingBranch: "feature/x" }] }],
      ["--control-clean", { controlClean: true }],
      ["the <plan-id> argument", { planId: "plan-a" }],
      ["--plan", { plan: "plan-a" }],
      ["--workflow", { planId: "plan-a", workflow: "wf-1" }],
      ["--integration", { planId: "plan-a", integration: "/tmp/integration" }],
      ["--main-branch", { planId: "plan-a", mainBranch: "main" }],
      ["--control", { planId: "plan-a", control: "/tmp/control" }],
      ["--entry", { planId: "plan-a", entry: true }],
    ] as const;
    for (const [label, extra] of conflicts) {
      const result = await executeCommand("worktree.check", { ...extra, commitBoundary: commitBoundaryPayload }, context());
      expect(result).toMatchObject({ status: "usage", exitCode: 2 });
      if (result.status !== "usage") continue;
      expect(result.message).toContain("--commit-boundary");
      expect(result.message).toContain(label);
    }
  });
});

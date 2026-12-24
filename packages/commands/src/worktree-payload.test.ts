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
      startView: async () => {
        throw new Error("unused in worktree payload tests");
      },
      openBrowser: async () => {
        throw new Error("unused in worktree payload tests");
      },
    },
  };
}

function worktreeVerifyDefinition(): CommandDefinition {
  const definition = getValidationCommandDefinitions().find((entry) => entry.id === "worktree.verify");
  if (definition === undefined) throw new Error("worktree.verify definition not found");
  return definition;
}

function tracksDescriptor(): NonNullable<CommandDefinition["payloads"]>[string] {
  const descriptor = worktreeVerifyDefinition().payloads?.tracks;
  if (descriptor === undefined) throw new Error("tracks payload descriptor not declared");
  return descriptor;
}

function deliveryCheckDescriptor(): NonNullable<CommandDefinition["payloads"]>[string] {
  const descriptor = worktreeVerifyDefinition().payloads?.deliveryCheck;
  if (descriptor === undefined) throw new Error("deliveryCheck payload descriptor not declared");
  return descriptor;
}

const deliveryCheckPayload = {
  repo: "/tmp/mstar-delivery-check-repo",
  head: "2222222222222222222222222222222222222222",
  testCommand: "bun install --frozen-lockfile && bun run build && bun test packages/engine/test/delivery-check.test.ts",
};

describe("worktree tracks payload", () => {
  test("tracks publishes a typed payload descriptor instead of an opaque string", () => {
    const definition = worktreeVerifyDefinition();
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
    expect(worktreeVerifyDefinition().input.safeParse({ l2: true, tracks: "[{bad" }).success).toBe(false);

    const missing = await executeCommand("worktree.verify", { l2: true, tracks: [{ worktreePath: "/tmp/wt" }] }, context());
    expect(missing).toMatchObject({ status: "usage", exitCode: 2 });
    expect(missing.status === "usage" && missing.message.includes("tracks[0].workingBranch")).toBe(true);

    const wrongType = await executeCommand("worktree.verify", { l2: true, tracks: [{ worktreePath: 7, workingBranch: "b" }] }, context());
    expect(wrongType).toMatchObject({ status: "usage", exitCode: 2 });
    expect(wrongType.status === "usage" && wrongType.message.includes("tracks[0].worktreePath")).toBe(true);

    const emptyString = await executeCommand("worktree.verify", { l2: true, tracks: "" }, context());
    expect(emptyString).toMatchObject({ status: "usage", exitCode: 2 });

    const rawString = await executeCommand("worktree.verify", { l2: true, tracks: "[{bad" }, context());
    expect(rawString).toMatchObject({ status: "usage", exitCode: 2 });
  });

  test("valid CLI JSON and MCP object arrays reach the same domain check", async () => {
    const descriptor = tracksDescriptor();
    const cliDecoded = JSON.parse('[{"worktreePath":"/tmp/wt","workingBranch":"feature/x"}]') as unknown;
    expect(descriptor.schema.safeParse(cliDecoded).success).toBe(true);
    expect(descriptor.schema.safeParse([{ worktreePath: "/tmp/wt", workingBranch: "feature/x" }]).success).toBe(true);

    const emptyTracks = await executeCommand("worktree.verify", { l2: true, tracks: [] }, context());
    expect(emptyTracks).toMatchObject({ status: "refused", code: "worktree.l2.no-tracks", exitCode: 1 });

    const missingPath = `/tmp/mstar-wt-payload-missing-${process.pid}`;
    const gateRan = await executeCommand(
      "worktree.verify",
      { l2: true, tracks: [{ worktreePath: missingPath, workingBranch: "feature/x" }] },
      context(),
    );
    expect(gateRan).toMatchObject({ status: "refused", code: "worktree.l2.track-missing", exitCode: 1 });
  });

  test("absent tracks and the L1 path keep their usage gates", async () => {
    const absent = await executeCommand("worktree.verify", { l2: true }, context());
    expect(absent).toMatchObject({ status: "usage", exitCode: 2 });
    expect(absent.status === "usage" && absent.message.includes("--tracks")).toBe(true);

    const l1 = await executeCommand("worktree.verify", {}, context());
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


describe("worktree delivery check payload", () => {
  test("deliveryCheck publishes the final-tree contract without range selectors", () => {
    const definition = worktreeVerifyDefinition();
    const descriptor = deliveryCheckDescriptor();
    expect(descriptor.schema.safeParse(deliveryCheckPayload).success).toBe(true);
    const inputSchema = definition.input.toJSONSchema() as {
      properties: Record<string, { type?: string; required?: readonly string[]; properties?: Record<string, { description?: string; minimum?: number; maximum?: number }> }>;
    };
    const published = inputSchema.properties.deliveryCheck;
    expect(published).toMatchObject({ type: "object" });
    expect(published.required).toEqual(expect.arrayContaining(["repo", "head", "testCommand"]));
    expect(published.properties).not.toHaveProperty("base");
    expect(published.properties).not.toHaveProperty("maxCommits");
    for (const field of ["repo", "head", "testCommand"] as const) {
      expect(published.properties?.[field]).not.toHaveProperty("pattern");
    }
    const serialized = JSON.stringify(inputSchema);
    expect(serialized).not.toContain("\\u0000");
    expect(serialized).not.toContain("\u0000");
    expect(descriptor.schema.safeParse({ ...deliveryCheckPayload, head: "HEAD\u0000" }).success).toBe(false);
    expect(published.properties?.timeoutMs).toMatchObject({ minimum: 1, maximum: 2_147_483_647 });
    expect(descriptor.schema.safeParse({ ...deliveryCheckPayload, timeoutMs: 1 }).success).toBe(true);
    expect(descriptor.schema.safeParse({ ...deliveryCheckPayload, timeoutMs: 0 }).success).toBe(false);
    expect(descriptor.schema.safeParse({ ...deliveryCheckPayload, timeoutMs: 2_147_483_648 }).success).toBe(false);
    expect(published.properties?.timeoutMs?.description).toContain("default 600000");
    expect(published.properties?.testCommand?.description).toContain("install");
    expect(published.properties?.testCommand?.description).toContain("build");
    expect(published.properties?.testCommand?.description).toContain("scoped tests");
    expect(definition.description).toContain("intermediate commits are not publication gates");
  });

  test("deliveryCheck validates required members and limits at the input boundary", async () => {
    const missing = await executeCommand("worktree.verify", { deliveryCheck: { repo: deliveryCheckPayload.repo, head: "HEAD" } }, context());
    expect(missing).toMatchObject({ status: "usage", exitCode: 2 });
    expect(missing.status === "usage" && missing.message.includes("deliveryCheck.testCommand")).toBe(true);
    for (const timeoutMs of [0, 2_147_483_648]) {
      const result = await executeCommand("worktree.verify", { deliveryCheck: { ...deliveryCheckPayload, timeoutMs } }, context());
      expect(result).toMatchObject({ status: "usage", exitCode: 2 });
      expect(result.status === "usage" && result.message.includes("deliveryCheck.timeoutMs")).toBe(true);
    }
    const nul = await executeCommand("worktree.verify", { deliveryCheck: { ...deliveryCheckPayload, head: "HEAD\u0000" } }, context());
    expect(nul).toMatchObject({ status: "usage", exitCode: 2 });
    expect(nul.status === "usage" && nul.message.includes("deliveryCheck.head")).toBe(true);
  });

  test("deliveryCheck is exclusive and pre-abort reaches the engine", async () => {
    const conflict = await executeCommand("worktree.verify", { l2: true, tracks: [], deliveryCheck: deliveryCheckPayload }, context());
    expect(conflict).toMatchObject({ status: "usage", exitCode: 2 });
    expect(conflict.status === "usage" && conflict.message.includes("expected at most one of")).toBe(true);
    const controller = new AbortController();
    controller.abort();
    const aborted = await executeCommand("worktree.verify", { deliveryCheck: deliveryCheckPayload }, context(controller.signal));
    expect(aborted).toMatchObject({ status: "refused", code: "worktree.delivery.cancelled", exitCode: 1 });
  });
});

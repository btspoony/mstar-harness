/**
 * The leaf marker's end-to-end seam: the shell marker resolves into the
 * `InvocationContext` the CLI builds, and a coordinator REGISTRATION verb run
 * through `executeCommand` then reaches the engine's own refusal. This is the
 * link `withLeafSeat` provides — deleting it from a registration family makes
 * the leaf case below stop refusing with `coordination.leaf-seat`.
 *
 * Deliberately not covered here: the commander argument-parsing path (the CLI
 * adapter's own tests cover option decoding) and a real execution authority
 * (the refusal happens before any store transaction opens, which is the
 * property this test pins).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { executeCommand, getCommandDefinitions, type InvocationContext } from "@mstar-harness/commands";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionState } from "@mstar-harness/engine/workflow";
import { registerCliCommands, resolveCliSessionIdentity } from "../src/command-adapter";
import { clearIdentityChannels, restoreIdentityChannels, writeFixtureRepoId } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

afterEach(restoreIdentityChannels);

/** An EMPTY control root: the leaf refusal must land before any store is read. */
function harnessFixture(): { root: string; cwd: string } {
  const base = mkdtempSync(join(tmpdir(), "mstar-leaf-seat-"));
  const root = join(base, ".mstar");
  mkdirSync(root);
  return { root, cwd: base };
}

function context(cwd: string, sessionId: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    host: "dsh",
    sessionId,
    sessionIdSource: "env",
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => {
        throw new Error("unused");
      },
      startView: async () => {
        throw new Error("unused");
      },
      openBrowser: async () => {
        throw new Error("unused");
      },
    },
  };
}

/** see packages/commands/src/families/plan.ts (the active bind arm) — the coordinator registration the leaf must never mint. */
async function bindThroughCli(cwd: string, harness: string) {
  process.env.MSTAR_HOST_SESSION_ID = "leaf-session";
  const identity = resolveCliSessionIdentity(undefined);
  const envelope = await executeCommand(
    "workflow.resume",
    {
      workflow: "wf-leaf",
      harness,
      operation: "leaf-bind",
    },
    { ...context(cwd, "leaf-session"), ...identity },
  );
  return { envelope, identity };
}

describe("the shell leaf marker reaches the engine refusal on a CLI registration verb", () => {
  test("DSH_MSTAR_LEAF_SEAT=1 refuses workflow.resume with coordination.leaf-seat", async () => {
    const { root, cwd } = harnessFixture();
    try {
      process.env.DSH_MSTAR_LEAF_SEAT = "1";
      const { envelope, identity } = await bindThroughCli(cwd, root);
      expect(identity.leafSeat).toBe(true);
      expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "refused", code: "coordination.leaf-seat" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("MSTAR_LEAF_SEAT=1 (the omp prefix) refuses the same verb the same way", async () => {
    const { root, cwd } = harnessFixture();
    try {
      process.env.MSTAR_LEAF_SEAT = "1";
      const { envelope } = await bindThroughCli(cwd, root);
      expect(envelope.code).toBe("coordination.leaf-seat");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("without a marker the same call is NOT refused by the leaf rule (the stamp is load-bearing)", async () => {
    const { root, cwd } = harnessFixture();
    try {
      // The shell may itself be a leaf seat; clearing is what makes this a control.
      clearIdentityChannels();
      const { envelope, identity } = await bindThroughCli(cwd, root);
      expect(identity.leafSeat).toBeUndefined();
      expect(envelope.code).not.toBe("coordination.leaf-seat");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const PLAN_ID = "plan-leaf";
const PLAN_TITLE = "Leaf plan";

async function registeredFixture(): Promise<{ base: string; root: string }> {
  const base = mkdtempSync(join(tmpdir(), "mstar-cli-leaf-seat-"));
  try {
    const root = join(base, ".mstar");
    mkdirSync(join(root, "plans"), { recursive: true });
    writeFileSync(join(root, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, `# ${PLAN_TITLE}\n`));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: base });
    writeFixtureRepoId(base);
    (await initializeStore({ harnessDir: root })).close();
    await ensureCollaborationAuthority({ harnessDir: root });
    return { base, root };
  } catch (error) {
    rmSync(base, { recursive: true, force: true });
    throw error;
  }
}

function registeredContext({ base, root }: { base: string; root: string }): InvocationContext {
  return {
    cwd: base,
    controlRoot: root,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() {
        return "";
      },
      async spawn() {
        throw new Error("unused");
      },
      async startDashboard() {
        throw new Error("unused");
      },
      async startView() {
        throw new Error("unused");
      },
      async openBrowser() {
        throw new Error("unused");
      },
    },
  };
}

function planRunArgv({ root }: { root: string }): string[] {
  return [
    "plan", "run",
    "--plan-file", join(root, "plans", `${PLAN_ID}.md`),
    "--plan", PLAN_ID,
    "--branch-work", "feature/plan-leaf",
    "--branch-target", "main",
    "--harness", root,
  ];
}

async function runRegisteredCli(argv: readonly string[], ctx: InvocationContext): Promise<Record<string, unknown>> {
  const program = new Command();
  program.name("mstar").exitOverride();
  registerCliCommands(program, getCommandDefinitions(), ctx);
  const lines: string[] = [];
  const log = console.log;
  console.log = (...values: unknown[]) => {
    lines.push(values.map(String).join(" "));
  };
  // Reset process.exitCode to 0 so bun test does not inherit a non-zero exitCode from writeEnvelope or a shard-mate.
  // see packages/cli/src/command-adapter.ts (writeEnvelope)
  process.exitCode = 0;
  try {
    await program.parseAsync(["node", "mstar", ...argv], { from: "node" });
  } finally {
    console.log = log;
    process.exitCode = 0;
  }
  return JSON.parse(lines.join("")) as Record<string, unknown>;
}

async function registerPlan(fixtureRoot: { base: string; root: string }): Promise<void> {
  clearIdentityChannels();
  process.env.MSTAR_HOST_SESSION_ID = "coordinator-session";
  const envelope = await runRegisteredCli(planRunArgv(fixtureRoot), registeredContext(fixtureRoot));
  expect(envelope.status).toBe("ok");
}

describe("the shell leaf marker refuses a coordinator registration through the registered CLI", () => {
  test("plan run with DSH_MSTAR_LEAF_SEAT=1 ends in the engine's coordination.leaf-seat refusal before any store write", async () => {
    const fixtureRoot = await registeredFixture();
    try {
      clearIdentityChannels();
      process.env.DSH_MSTAR_LEAF_SEAT = "1";
      process.env.MSTAR_HOST_SESSION_ID = "leaf-session";
      const envelope = await runRegisteredCli(planRunArgv(fixtureRoot), registeredContext(fixtureRoot));
      expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "refused", code: "coordination.leaf-seat" });
      expect(envelope.details).toMatchObject({ leaf_seat: true });
      const state = await readExecutionState({ harnessDir: fixtureRoot.root });
      expect(state.data.workflows).toEqual([]);
    } finally {
      rmSync(fixtureRoot.base, { recursive: true, force: true });
    }
  });

  test("without the marker the same registration passes the identity boundary (negative control)", async () => {
    const fixtureRoot = await registeredFixture();
    try {
      clearIdentityChannels();
      process.env.MSTAR_HOST_SESSION_ID = "coordinator-session";
      const envelope = await runRegisteredCli(planRunArgv(fixtureRoot), registeredContext(fixtureRoot));
      expect(envelope.status).toBe("ok");
      expect(envelope.data).toMatchObject({ workflowId: PLAN_ID });
    } finally {
      rmSync(fixtureRoot.base, { recursive: true, force: true });
    }
  });
});

describe("the leaf marker covers the execution entries and leaves the workflow read open", () => {
  test("plan done refuses a leaf before its terminal replay or file read", async () => {
    const fixtureRoot = await registeredFixture();
    try {
      clearIdentityChannels();
      process.env.DSH_MSTAR_LEAF_SEAT = "1";
      process.env.MSTAR_HOST_SESSION_ID = "leaf-session";
      const envelope = await runRegisteredCli([
        "plan", "done",
        "--plan", PLAN_ID,
        "--file", join(fixtureRoot.root, "plans", "absent.json"),
        "--harness", fixtureRoot.root,
      ], registeredContext(fixtureRoot));
      expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "refused", code: "coordination.leaf-seat" });
    } finally {
      rmSync(fixtureRoot.base, { recursive: true, force: true });
    }
  });

  test("workflow status stays readable for a leaf connection", async () => {
    const fixtureRoot = await registeredFixture();
    try {
      await registerPlan(fixtureRoot);
      clearIdentityChannels();
      process.env.DSH_MSTAR_LEAF_SEAT = "1";
      process.env.MSTAR_HOST_SESSION_ID = "leaf-session";
      const envelope = await runRegisteredCli([
        "workflow", "status", "--workflow", PLAN_ID, "--harness", fixtureRoot.root,
      ], registeredContext(fixtureRoot));
      expect(envelope.status).toBe("ok");
      expect(envelope.data).toMatchObject({ workflow: { id: PLAN_ID, status: "running" } });
    } finally {
      rmSync(fixtureRoot.base, { recursive: true, force: true });
    }
  });
});

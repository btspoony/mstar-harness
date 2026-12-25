import { afterAll, describe, expect, mock, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand } from "../src/definitions.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const PLAN = "plan-entry";
const SESSION = "entry-session";

const CONTRACT = [
  "## Goal Contract",
  "### Goal",
  "Admit the fixture plan.",
  "### Target users",
  "The registration producers.",
  "### Expected behavior change",
  "A complete contract registers.",
  "### Non-goals",
  "New commands and store rows.",
  "### Success signals",
  "- G1: The fixture registers and replays.",
  "### Assumptions",
  "The frontmatter reader stays the admission seam.",
  "## Acceptance Criteria",
  "",
  "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |",
  "|---|---|---|---|---|---|",
  "| AC-1 | r1 | G1 | contract-integration | N/A | The fixture registers. |",
].join("\n");

const CONTRACT_DECLARATIONS = [
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "goal_contract_confirmation: owner-confirmed",
  "goal_contract_confirmed_at: 2026-12-11",
];

function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    sessionId: SESSION,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

async function fixture(): Promise<{ base: string; harness: string }> {
  const base = mkdtempSync(join(tmpdir(), "exec-entries-coded-lookup-"));
  roots.push(base);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: base, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: base });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: base });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "init"], { cwd: base });
  writeFileSync(join(base, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${base.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = join(base, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  const declared = planFrontMatter(PLAN, `# Entry plan\n\n${CONTRACT}\n`, { delivery_kind: "development", goal_contract: "" });
  const content = declared.replace(/^goal_contract_.*$\n?/gm, "").replace(/^status:/m, `${CONTRACT_DECLARATIONS.join("\n")}\nstatus:`);
  writeFileSync(join(harness, "plans", `${PLAN}.md`), content);
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { base, harness };
}

async function workflowIds(harness: string): Promise<string[]> {
  const authority = await readExecutionAuthority({ harnessDir: harness });
  const data = authority.data;
  return "workflows" in data ? data.workflows.map((entry) => entry.state.id) : [];
}

async function runPlan(world: { base: string; harness: string }, operation: string): Promise<CommandEnvelope> {
  return executeCommand("plan.run", {
    planFile: `plans/${PLAN}.md`,
    plan: PLAN,
    branchWork: "feature/entry",
    branchTarget: "main",
    harness: world.harness,
    operation,
  }, { ...context(), cwd: world.base });
}

type CodedLookupThrow = Readonly<{ code: string; message: string }>;
let codedLookupThrow: CodedLookupThrow | undefined;
let codedLookupProbe = false;

/**
 * Isolated from packages/commands/test/execution-entries.test.ts because
 * committedRegistrationReceipt swallows read errors before lookupRegistrationRetry
 * and DEFAULT_BUSY_TIMEOUT_MS is 5000ms.
 * see packages/commands/src/families/workflow.impl.ts (committedRegistrationReceipt)
 * see packages/engine/src/kernel/store-db.ts (DEFAULT_BUSY_TIMEOUT_MS)
 */
async function installCodedLookupProbe(): Promise<void> {
  if (codedLookupProbe) return;
  const engine = await import("@mstar-harness/engine/workflow");
  const real = engine.lookupRegistrationRetry;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...engine,
    lookupRegistrationRetry: (...args: Parameters<typeof real>) => {
      if (codedLookupThrow !== undefined) throw Object.assign(new Error(codedLookupThrow.message), { code: codedLookupThrow.code });
      return real(...args);
    },
  }));
  codedLookupProbe = true;
}

describe("plan.run replay lookup coded engine failure", () => {
  test("a coded engine failure from the replay lookup keeps its own code and message", async () => {
    const world = await fixture();
    const operation = "op-plan-run-coded-failure";
    expect((await runPlan(world, operation)).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    await installCodedLookupProbe();
    codedLookupThrow = { code: "store.busy", message: "the collaboration store is locked" };
    let coded;
    try {
      coded = await runPlan(world, operation);
    } finally {
      codedLookupThrow = undefined;
    }
    // see packages/commands/src/families/execution-entries.ts (lookupRegistrationRetry catch)
    expect(coded).toMatchObject({ status: "refused", code: "store.busy" });
    if (coded.status !== "refused") throw new Error(`expected refused, got ${coded.status}`);
    expect(coded.message).toContain("the collaboration store is locked");
    expect(coded.details?.recovery).not.toContain("--delivery-kind");
    expect(coded.details?.recovery).toContain("Wait for the reported condition to clear");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);

    expect((await runPlan(world, operation)).status).toBe("ok");
  });
});

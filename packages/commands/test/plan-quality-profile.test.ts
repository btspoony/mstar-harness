import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-plan-quality-profile-")));
  tempDirs.push(tempRoot);
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("lint must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function makeConsumerRepo(name: string, scripts: Record<string, string>): { repo: string; plans: string } {
  const repo = path.join(tempRoot, name);
  mkdirSync(path.join(repo, ".mstar", "plans"), { recursive: true });
  writeFileSync(
    path.join(repo, "package.json"),
    `${JSON.stringify({ name, private: true, scripts }, null, 2)}\n`,
  );
  git(repo, ["init", "-q", "-b", "main"]);
  return { repo, plans: path.join(repo, ".mstar", "plans") };
}

function planText(files: readonly string[], verification: readonly string[]): string {
  const fileLines = files.map((file) => `- Modify: \`${file}\``).join("\n");
  return [
    "---",
    "plan_id: fixture-plan",
    "execution: sdd",
    "working_branch: main",
    "main_worktree_branch: main",
    "delivery_kind: development",
    "verification_surface: none",
    "verification_cadence: final",
    "goal_contract_revision: r1",
    "goal_contract_confirmed_revision: r1",
    "goal_contract_confirmation: owner-confirmed",
    "goal_contract_confirmed_at: 2026-01-01",
    "status: InProgress",
    "---",
    "",
    "## Goal Contract",
    "### Goal",
    "Fixture deliverable.",
    "### Target users",
    "Fixture tests.",
    "### Expected behavior change",
    "Fixture plan admits.",
    "### Non-goals",
    "Nothing beyond the fixture.",
    "### Success signals",
    "- G1: The fixture plan admits.",
    "### Assumptions",
    "Declarations stay aligned.",
    "## Acceptance Criteria",
    "",
    "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |",
    "|---|---|---|---|---|---|",
    "| AC-1 | r1 | G1 | contract-integration | N/A | The fixture plan registers. |",
    "",
    "## Files",
    fileLines,
    "",
    "## Verification",
    ...verification,
    "",
  ].join("\n");
}

function lintPlan(repo: string, planFile: string): Promise<CommandEnvelope> {
  return executeCommand(
    "lint",
    { target: planFile, type: "plan", profile: "mstar" },
    invocation(repo),
  );
}

function violationMessages(envelope: CommandEnvelope): string[] {
  if (envelope.status === "ok") return [];
  const results = (envelope.details as { results?: Array<{ violations?: Array<{ message?: string }> }> } | undefined)?.results;
  return (results ?? []).flatMap((row) => (row.violations ?? []).map((violation) => violation.message ?? ""));
}

describe("plan-quality profile gating", () => {
  test("consumer repo without harness scripts passes a plan touching .agents/skills and package sources", async () => {
    const { repo, plans } = makeConsumerRepo("consumer-no-scripts", { test: "bun test" });
    const planFile = path.join(plans, "fixture-plan.md");
    writeFileSync(
      planFile,
      planText([".agents/skills/foo/SKILL.md", "packages/engine/src/x.ts"], ["- [ ] bun test"]),
    );
    const result = await lintPlan(repo, planFile);
    expect(result).toMatchObject({ status: "ok", exitCode: 0 });
  }, 60_000);

  test("repo with validation:drift still requires the command for a root skills/ path", async () => {
    const { repo, plans } = makeConsumerRepo("consumer-with-drift", {
      "validation:drift": "bun run scripts/drift-lint.ts",
    });
    const planFile = path.join(plans, "fixture-plan.md");
    writeFileSync(planFile, planText(["skills/foo/SKILL.md"], ["- [ ] bun test"]));
    const result = await lintPlan(repo, planFile);
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
    expect(result.status === "ok" ? null : result.code).toBe("lint.plan-quality.verification-set");
    expect(violationMessages(result).some((message) => message.includes("bun run validation:drift"))).toBe(true);
  }, 60_000);

  test("repo with lint:ascii-literals still requires the command for package sources", async () => {
    const { repo, plans } = makeConsumerRepo("consumer-with-ascii", {
      "lint:ascii-literals": "bun run scripts/lint-ascii-literals.ts",
    });
    const planFile = path.join(plans, "fixture-plan.md");
    writeFileSync(planFile, planText(["packages/engine/src/x.ts"], ["- [ ] bun test"]));
    const result = await lintPlan(repo, planFile);
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
    expect(result.status === "ok" ? null : result.code).toBe("lint.plan-quality.verification-set");
    expect(violationMessages(result).some((message) => message.includes("bun run lint:ascii-literals"))).toBe(true);
  }, 60_000);

  test("mstar-harness-like repo with both scripts keeps both enforcement demands", async () => {
    const { repo, plans } = makeConsumerRepo("harness-like", {
      "validation:drift": "bun run scripts/drift-lint.ts",
      "lint:ascii-literals": "bun run scripts/lint-ascii-literals.ts",
    });
    const planFile = path.join(plans, "fixture-plan.md");
    writeFileSync(
      planFile,
      planText(["skills/foo/SKILL.md", "packages/engine/src/x.ts"], ["- [ ] bun test"]),
    );
    const result = await lintPlan(repo, planFile);
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
    expect(result.status === "ok" ? null : result.code).toBe("lint.plan-quality.verification-set");
    const messages = violationMessages(result).join("\n");
    expect(messages).toContain("bun run validation:drift");
    expect(messages).toContain("bun run lint:ascii-literals");
  }, 60_000);
});

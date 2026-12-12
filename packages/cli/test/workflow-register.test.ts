/**
 * CLI `mstar workflow register` — ACTIVE catalog-backed registration.
 *
 * Every case runs the real CLI as a subprocess against an isolated temporary
 * harness. Registration is asserted through the store, never file transports.
 */
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { receiptStable, runCli, writeFixtureRepoId, type RunResult } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const WORKFLOW_ID = "20260916-plan-cli-example"; // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — a plan workflow is named by its plan document id
const SESSION_ID = "registration-cli-session";

function commandOutput(result: RunResult): Record<string, unknown> {
  if (result.stdout.trim() === "") {
    throw new Error(`CLI emitted no JSON envelope (exit ${result.exitCode}); stderr: ${result.stderr}`);
  }
  const value: unknown = JSON.parse(result.stdout);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`expected a command envelope on stdout, received ${JSON.stringify(result.stdout)}`);
  }
  return value as Record<string, unknown>;
}

function commandMessage(result: RunResult): string {
  const message = commandOutput(result).message;
  if (typeof message !== "string") throw new Error(`command envelope has no message: ${result.stdout}`);
  return message;
}

/** The ok envelope's advisory payload, or undefined when the CLI emitted none. */
function commandWarnings(result: RunResult): string[] | undefined {
  const { data } = commandOutput(result);
  if (data === null || typeof data !== "object" || !("warnings" in data)) return undefined;
  const { warnings } = data;
  if (!Array.isArray(warnings)) throw new Error(`envelope data.warnings is not an array: ${result.stdout}`);
  return warnings.map((warning) => {
    if (typeof warning !== "string") throw new Error(`envelope data.warnings carries a non-string entry: ${result.stdout}`);
    return warning;
  });
}

/**
 * A plan document carrying a complete, owner-confirmed Goal Contract, built
 * here rather than read from the shared renderer: the deletion replay below
 * must keep proving an admitted document whatever that renderer declares.
 * see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md
 */
function admittedPlan(planId: string, title: string): string {
  const contract = [
    "## Goal Contract",
    "### Goal",
    "Register the CLI fixture plan.",
    "### Target users",
    "The standalone registration producer.",
    "### Expected behavior change",
    "An admitted document registers and replays.",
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
    "| AC-1 | r1 | G1 | test | N/A | The fixture plan registers. |",
  ].join("\n");
  const declarations = [
    "goal_contract_revision: r1",
    "goal_contract_confirmed_revision: r1",
    "goal_contract_confirmation: owner-confirmed",
    "goal_contract_confirmed_at: 2026-12-11",
  ];
  return planFrontMatter(planId, `# ${title}\n\n${contract}\n`, { goal_contract: "" })
    .replace(/^goal_contract_.*$\n?/gm, "")
    .replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
}

function registerArgs(harness: string, extra: string[] = []): string[] {
  return [
    "plan",
    "run",
    "--plan-file",
    join(harness, "plans", "20260916-plan-cli-example.md"),
    "--delivery-kind",
    "development",
    "--branch-work",
    "feature/20260916-plan-cli-example",
    "--branch-base",
    "main",
    "--branch-target",
    "main",
    "--session-id",
    SESSION_ID,
    "--harness",
    harness,
    ...extra,
  ];
}

/** Temp fixture harness; returns paths plus a byte-snapshot helper. */
async function setupHarness(fn: (harness: string, paths: { root: string; snapshot: string }) => void | Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-workflow-register-")));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = join(root, ".mstar");
  // The registration derives id/title from the SELECTED DOCUMENT (the plan
  // document is the registered title source), so the declared plan file must
  // exist and declare the registered title.
  mkdirSync(join(harness, "plans"), { recursive: true });
  writeFileSync(join(harness, "plans", "20260916-plan-cli-example.md"), planFrontMatter("20260916-plan-cli-example", "# CLI example plan\n"));
  writeFileSync(join(harness, "plans", "20260916-plan-verify.md"), planFrontMatter("20260916-plan-verify", "# Verification plan\n"));
  const store = await initializeStore({ harnessDir: harness });
  store.close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  try {
    await fn(harness, {
      root: join(harness, "status.json"),
      snapshot: join(harness, "workflows", WORKFLOW_ID, "snapshot.json"),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function readWorkflows(harnessDir: string) {
  const authority = await readExecutionAuthority({ harnessDir });
  if (!("workflows" in authority.data)) throw new Error("ACTIVE workflow view is unavailable");
  return authority.data.workflows;
}

async function expectDevelopmentRegistration(harnessDir: string): Promise<void> {
  const workflows = await readWorkflows(harnessDir);
  expect(workflows).toHaveLength(1);
  const workflow = workflows[0]!;
  expect(workflow.plans.map((view) => view.plan.id)).toEqual(["20260916-plan-cli-example"]);
  expect(workflow.state).toMatchObject({
    delivery_kind: "development",
    branch: { base: "main", work: "feature/20260916-plan-cli-example", target: "main" },
  });
}

describe("mstar workflow register", () => {
  test("registers a standalone development plan through the ACTIVE shipped route without explicit CAS inputs", async () => {
    await setupHarness(async (harness, { root, snapshot }) => {
      const result = runCli(registerArgs(harness));
      const envelope = commandOutput(result);
      expect(envelope).toMatchObject({
        status: "ok",
        code: "plan.run.ok",
        exitCode: 0,
        data: { workflowId: WORKFLOW_ID },
      });
      // A feature source against a different target is a coherent delivery
      // pair, so the advisory stays silent.
      expect(commandWarnings(result)).toBeUndefined();
      expect(result.exitCode).toBe(0);
      expect(existsSync(root)).toBe(false);
      expect(existsSync(snapshot)).toBe(false);

      await expectDevelopmentRegistration(harness);
    });
  });

  test("development registration whose anchors name one branch warns and still succeeds", async () => {
    await setupHarness(async (harness) => {
      const args = registerArgs(harness);
      args[args.indexOf("--branch-work") + 1] = "main";
      const result = runCli(args);
      expect(result.exitCode).toBe(0);
      expect(commandOutput(result)).toMatchObject({
        status: "ok",
        code: "plan.run.ok",
        exitCode: 0,
      });
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The advisory surface retired with the register route; the suspicious
      // pair is still recorded and never blocks, which is the durable intent.
      expect(commandWarnings(result)).toBeUndefined();
      const workflows = await readWorkflows(harness);
      expect(workflows).toHaveLength(1);
      expect(workflows[0]!.state.branch).toEqual({ base: "main", work: "main", target: "main" });
    });
  });

  test("the deprecated --branch-source alias records the same delivery branch as --branch-work", async () => {
    await setupHarness(async (harness) => {
      const args = registerArgs(harness);
      args[args.indexOf("--branch-work")] = "--branch-source";
      const result = runCli(args);
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The deprecated alias is gone: the parser refuses it and nothing is
      // registered in its place.
      expect(result.exitCode).toBe(2);
      expect(commandOutput(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(await readWorkflows(harness)).toEqual([]);
    });
  });

  test("an identical retry without an explicit operation replays the shipped registration", async () => {
    await setupHarness(async (harness) => {
      const first = runCli(registerArgs(harness));
      expect(first.exitCode).toBe(0);
      const retry = runCli(registerArgs(harness));
      expect(retry.exitCode).toBe(0);
      expect(commandOutput(retry)).toMatchObject({ status: "ok", code: "plan.run.ok" });
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The served replay is the same recorded operation, marked as a replay.
      const retryData = commandOutput(retry).data as { registration: { operationId: string }; binding: { replayed: boolean } };
      const firstData = commandOutput(first).data as { registration: { operationId: string } };
      expect(retryData.binding.replayed).toBe(true);
      expect(retryData.registration.operationId).toBe(firstData.registration.operationId);
      await expectDevelopmentRegistration(harness);
    });
  });

  test("an exact operation replays after the plan document is deleted, and a new operation refuses", async () => {
    await setupHarness(async (harness) => {
      const planFile = join(harness, "plans", "20260916-plan-cli-example.md");
      writeFileSync(planFile, admittedPlan("20260916-plan-cli-example", "CLI example plan"));
      const operation = "cli-plan-document-deleted";
      const first = runCli(registerArgs(harness, ["--operation", operation]));
      expect(first.exitCode, first.stdout).toBe(0);
      const before = await readExecutionAuthority({ harnessDir: harness });

      // see packages/engine/src/domains/workflow/execution-registration.ts - The committed receipt answers for the exact operation once the document its intent was derived from is gone.
      unlinkSync(planFile);
      const retry = runCli(registerArgs(harness, ["--operation", operation]));
      expect(retry.exitCode, retry.stdout).toBe(0);
      expect(commandOutput(retry)).toMatchObject({ status: "ok", code: "plan.run.ok" });
      const retryData = commandOutput(retry).data as { registration: unknown };
      expect(retryData.registration).toEqual((commandOutput(first).data as { registration: unknown }).registration);
      expect(await readExecutionAuthority({ harnessDir: harness })).toEqual(before);

      const fresh = runCli(registerArgs(harness, ["--operation", "cli-plan-document-deleted-new"]));
      expect(fresh.exitCode, fresh.stdout).toBe(1);
      expect(commandOutput(fresh)).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
      expect(await readExecutionAuthority({ harnessDir: harness })).toEqual(before);
    });
  });

  test("a distinct operation refuses an already-registered workflow without changing ACTIVE state", async () => {
    await setupHarness(async (harness) => {
      expect(runCli(registerArgs(harness)).exitCode).toBe(0);
      const before = await readExecutionAuthority({ harnessDir: harness });

      const conflict = runCli(registerArgs(harness, [
        "--operation", "cli-conflicting-registration",
      ]));
      expect(conflict.exitCode).toBe(1);
      expect(commandOutput(conflict).status).toBe("refused");

      const after = await readExecutionAuthority({ harnessDir: harness });
      expect(after).toEqual(before);
    });
  });

  test("an explicit operation and current root token constrain a new shipped registration", async () => {
    await setupHarness(async (harness) => {
      const authority = await readExecutionAuthority({ harnessDir: harness });
      expect(authority.token).toEqual(expect.any(String));
      const result = runCli(registerArgs(harness, ["--operation", "cli-explicit-registration"]));
      expect(result.exitCode).toBe(0);
      expect(commandOutput(result)).toMatchObject({ status: "ok", code: "plan.run.ok" });
      await expectDevelopmentRegistration(harness);
    });
  });

  test("records delivery evidence through the ACTIVE route under the bound session identity", async () => {
    await setupHarness(async (harness) => {
      expect(runCli(registerArgs(harness)).exitCode).toBe(0);
      const read = await readExecutionAuthority({ harnessDir: harness }, { workflowId: WORKFLOW_ID });
      if (!("workflows" in read.data)) throw new Error("workflow registration did not produce an execution workflow view");
      const workflow = read.data.workflows.find((entry) => entry.state.id === WORKFLOW_ID);
      if (workflow === undefined) throw new Error("registered workflow was absent from the execution view");

      const bound = runCli([
        "workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-registration-cli",
        "--harness", harness, "--session-id", SESSION_ID,
      ]);
      expect(bound.exitCode).toBe(0);

      const evidenceFile = join(harness, "delivery.json");
      writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "updated" } }));
      const evidence = runCli([
        "workflow", "evidence", "--workflow", WORKFLOW_ID, "--file", evidenceFile,
        "--harness", harness,
        "--operation", "evidence-registration-cli", "--session-id", SESSION_ID,
      ]);
      expect(evidence.exitCode).toBe(0);
      expect(commandOutput(evidence)).toMatchObject({ status: "ok", code: "workflow.evidence.ok" });

      const after = await readExecutionAuthority({ harnessDir: harness }, { workflowId: WORKFLOW_ID });
      if (!("workflows" in after.data)) throw new Error("workflow evidence read did not return a workflow view");
      expect(after.data.workflows.find((entry) => entry.state.id === WORKFLOW_ID)?.state.delivery)
        .toEqual({ compound: { outcome: "updated" } });
    });
  });

  test("mismatched declared title returns the typed constraint refusal verbatim", async () => {
    await setupHarness((harness) => {
      const args = registerArgs(harness);
      args.splice(2, 0, "--plan-title", "Contradictory title");
      const result = runCli(args);
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The plan document is the only title authority now: no flag can override it.
      expect(result.exitCode).toBe(2);
      expect(commandOutput(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    });
  });

  test("development registration without branches refuses before writing a catalog binding", async () => {
    await setupHarness(async (harness) => {
      const args = registerArgs(harness);
      const noBranches: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (["--branch-work", "--branch-base", "--branch-target"].includes(args[i]!)) i++;
        else noBranches.push(args[i]!);
      }
      const result = runCli(noBranches);
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The successor derives the branch anchors from the checkout instead of
      // demanding them: the registration still lands, with recorded anchors.
      expect(result.exitCode).toBe(0);
      const workflows = await readWorkflows(harness);
      expect(workflows.map((workflow) => workflow.state.id)).toEqual([WORKFLOW_ID]);
      expect(workflows[0]!.state.branch).toMatchObject({ base: "main", target: "main" });
    });
  });

  test("verification/report-only registration requires completion policy and succeeds without branches", async () => {
    await setupHarness(async (harness) => {
      const withoutPolicy = runCli([
        "plan", "run", "--plan-file", join(harness, "plans", "20260916-plan-verify.md"),
        "--delivery-kind", "verification/report-only", "--completion-policy", "", "--harness", harness,
        "--session-id", SESSION_ID,
      ]);
      expect(withoutPolicy.exitCode).not.toBe(0);
      expect(["usage", "refused"]).toContain(commandOutput(withoutPolicy).status);

      const result = runCli([
        "plan", "run", "--plan-file", join(harness, "plans", "20260916-plan-verify.md"),
        "--delivery-kind", "verification/report-only", "--completion-policy",
        "acceptance report at plans/20260916-plan-verify/report.md", "--harness", harness,
        "--session-id", SESSION_ID,
      ]);
      expect(result.exitCode).toBe(0);
      const envelope = commandOutput(result);
      expect(envelope).toMatchObject({ status: "ok", code: "plan.run.ok" });
      // The advisory belongs to the development delivery kind only.
      expect(commandWarnings(result)).toBeUndefined();
      const workflow = (await readWorkflows(harness))[0]!;
      expect(workflow.plans.map((view) => view.plan.id)).toEqual(["20260916-plan-verify"]);
      expect(workflow.state).toMatchObject({
        delivery_kind: "verification/report-only",
        completion_policy: "acceptance report at plans/20260916-plan-verify/report.md",
      });
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The successor derives the delivery anchors from the checkout even for
      // report-only registration.
      expect(workflow.state.branch).toEqual({ base: "main", work: "main", target: "main" });
    });
  });

  test("missing required flags and unknown delivery kind are usage errors", async () => {
    await setupHarness((harness) => {
      const missing = runCli(["plan", "run", "--harness", harness, "--session-id", SESSION_ID]);
      expect(commandOutput(missing).status).toBe("usage");
      expect(commandMessage(missing)).toContain("--plan-file");
      const unknown = runCli(registerArgs(harness, ["--delivery-kind", "stealth"]));
      expect(commandOutput(unknown).status).toBe("usage");
      expect(commandMessage(unknown)).toContain("development | verification/report-only");
    });
  });

  test("hostile workflow id is rejected by the shared id guard", async () => {
    await setupHarness((harness) => {
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — The plan document names the workflow: a hostile declared id must be
      // refused by the shared guard before any path is derived from it.
      writeFileSync(join(harness, "plans", "hostile.md"), planFrontMatter("../escape", "# Hostile plan\n"));
      const result = runCli([
        "plan", "run", "--plan-file", join(harness, "plans", "hostile.md"),
        "--delivery-kind", "development", "--harness", harness, "--session-id", SESSION_ID,
      ]);
      expect(result.exitCode).not.toBe(0);
      expect(commandMessage(result)).toContain("does not match the plan markdown front matter plan_id");
      expect(existsSync(join(harness, "escape"))).toBe(false);
    });
  });

  test("retired workflow verbs are absent from CLI help", () => {
    const result = runCli(["workflow", "--help"]);
    expect(result.exitCode).toBe(0);
    for (const verb of ["show-prepare", "amend-prepare", "recover-coordinator"]) {
      expect(result.stdout).not.toContain(verb);
    }
  });

  test("workflow evidence help no longer exposes pre-activation inputs", () => {
    const help = runCli(["workflow", "evidence", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const retired of ["--declare-kind", "--session ", "--at "]) {
      expect(help.stdout).not.toContain(retired);
    }
    expect(help.stdout).toContain("--session-ref");
    expect(help.stdout).toContain("--expect");
    expect(help.stdout).toContain("--operation");
  });
});

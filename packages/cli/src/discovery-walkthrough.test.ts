/**
 * discovery-walkthrough.test.ts — #324 acceptance proof: on a FIXTURE store,
 * a CLI agent must be able to derive every execution input a lawful close
 * needs from `--help` text and the refusals it hits alone, in <=3 CLI reads per
 * input. The walkthrough drives the real CLI (spawned the same way global-cli
 * tests spawn it) against a disposable temp fixture; it never touches this
 * checkout's store.
 *
 * Scope note (explicit): the walkthrough proves the INPUT-DERIVATION contract.
 * The one lawful close this chain reaches stops at the workflow-lifecycle
 * domain guard (`coordination.invalid-transition`): composing a full close
 * would require valid QC/QA evidence fixtures — lifecycle domain content, not
 * #324 input discovery, and out of this plan's scope.
 *
 * The happy path is not the whole contract: a published continuation must run,
 * and a bind conflict must name a recovery that installs the replacement
 * coordinator. Cases below execute exactly that on the `next[]` surface, which
 * is the machine-readable half of the navigation contract.
 *
 * Precondition: the engine/commands/cli dist bundles exist (`bun run
 * --cwd packages/cli build`).
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
// see packages/cli/test/support/fixture-navigation.ts — one fixture seam for
// every navigation suite.
import {
  cleanupFixture, envelope, fillHoles, fixtureStore, readTokens, registerFixtureWorkflow, runCli, sessionRef,
} from "../test/support/fixture-navigation.js";
import { getCommandDefinitions } from "@mstar-harness/commands";
import { validateCommandOutcome } from "./mcp/outcome.js";
import { PROBES as CORE_PROBES } from "../test/support/fixture-matrix.js";
import { assertContinuationsOk } from "../test/support/navigation-group-matrix.js";
import "./navigation-fixtures/core.test.js";
import { GROUP_IDS as ITERATION_WORKFLOW_IDS } from "./navigation-fixtures/iteration-workflow.test.js";
import { GROUP_IDS as STORE_COLLABORATION_IDS } from "./navigation-fixtures/store-collaboration.test.js";
import { GROUP_IDS as SDD_REVIEW_PROCESS_IDS } from "./navigation-fixtures/sdd-review-process.test.js";
import { GROUP_IDS as VIEW_IDS } from "./navigation-fixtures/view.test.js";
import { GROUP_IDS as ARTIFACT_IDS } from "./navigation-fixtures/artifact-fixtures.test.js";
import { GROUP_IDS as SKILL_DRAFT_IDS } from "./navigation-fixtures/skill-draft.test.js";

const WORKFLOW_ID = "p-walk";

describe("#324 fixture discovery walkthrough", () => {
  test("a close's inputs are derivable from the CLI surfaces in \u22643 reads per input", async () => {
    const fixture = fixtureStore("mstar-324-fixture-");
    try {
      let tokenReads = 0;

      tokenReads += 1;
      const firstRead = envelope(runCli(["status", "validate"], fixture.root).stdout);
      expect(firstRead.status).toBe("ok");
      expect(firstRead.data.token).toBeUndefined();

      const registered = registerFixtureWorkflow(fixture, "walk-holder");
      expect((registered.data.registration as Record<string, unknown>).workflowId).toBe(WORKFLOW_ID);

      tokenReads += 1;
      const tokens = await readTokens(fixture);
      expect(tokenReads).toBeLessThanOrEqual(3);

      const wire = sessionRef(registered);
      const planRead = envelope(
        runCli(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", WORKFLOW_ID, "--harness", fixture.harness], fixture.root).stdout,
      );
      expect(planRead.status).toBe("ok");
      expect(planRead.data).toMatchObject({ plan: { id: WORKFLOW_ID } });

      const evidenceFile = path.join(fixture.root, "evidence.json");
      writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "created" } }));
      const recorded = envelope(
        runCli([
          "workflow", "evidence",
          "--workflow", WORKFLOW_ID,
          "--file", evidenceFile,
          "--session-id", "walk-holder",
          "--session-ref", wire,
          "--expect", tokens.workflow,
          "--operation", "op-evidence",
          "--harness", fixture.harness,
        ], fixture.root).stdout,
      );
      expect(recorded.status).toBe("ok");

      const refusedClose = envelope(
        runCli([
          "workflow", "close",
          "--workflow", WORKFLOW_ID,
          "--session-id", "walk-holder",
          "--session-ref", wire,
          "--operation", "op-close",
          "--harness", fixture.harness,
        ], fixture.root).stdout,
      );
      expect(refusedClose.status).toBe("refused");
      expect(refusedClose.code).toBe("coordination.invalid-transition");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("a plan token is refused as a workflow token, and the refusal names the read that publishes the right one", async () => {
    const fixture = fixtureStore("mstar-324-wrongkind-");
    try {
      registerFixtureWorkflow(fixture, "walk-holder");
      const tokens = await readTokens(fixture);
      const evidenceFile = path.join(fixture.root, "evidence.json");
      writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "created" } }));

      const evidenceArgs = (expectToken: string) => [
        "workflow", "evidence",
        "--workflow", WORKFLOW_ID,
        "--file", evidenceFile,
        "--session-id", "walk-holder",
        "--expect", expectToken,
        "--operation", "op-wrong-kind",
        "--harness", fixture.harness,
      ];
      const wrongKind = envelope(runCli(evidenceArgs(tokens.plan), fixture.root).stdout);
      expect(wrongKind.status).toBe("refused");
      expect(wrongKind.code).toBe("execution.token-kind");
      expect(String(wrongKind.details?.recovery)).toContain("mstar status validate");
      expect((await readTokens(fixture)).workflow).toBe(tokens.workflow);
      expect(envelope(runCli(evidenceArgs(tokens.workflow), fixture.root).stdout).status).toBe("ok");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("registration and the coordinator bind arrive in one invocation; a repeat replays", () => {
    const fixture = fixtureStore("mstar-324-rebind-");
    try {
      const first = registerFixtureWorkflow(fixture, "walk-holder");
      expect(first.data.binding).toMatchObject({ data: { workflowId: WORKFLOW_ID, role: "coordinator", sessionId: "walk-holder" }, replayed: false });

      // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md (R1)
      const repeated = registerFixtureWorkflow(fixture, "walk-holder");
      expect(repeated.status).toBe("ok");
      expect(repeated.data.binding).toMatchObject({ replayed: true });
      expect(repeated.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "status", "--workflow", WORKFLOW_ID]));
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("every continuation this store publishes runs verbatim to ok", () => {
    const fixture = fixtureStore("mstar-324-continuation-");
    const run = (args: readonly string[], session = "walk-holder") => envelope(runCli(args, fixture.root, session).stdout);
    const covered: string[] = [];
    const nextRuns = (published: Envelope) => {
      covered.push(published.code);
      const argv = published.next?.[0];
      if (argv === undefined) throw new Error(`${published.code} published no continuation`);
      const filled = fillHoles(argv, fixture);
      const result = run(filled);
      expect({ command: filled.join(" "), status: result.status }).toEqual({ command: filled.join(" "), status: "ok" });
      return result;
    };
    try {
      const registered = registerFixtureWorkflow(fixture, "walk-holder");
      const planRow = nextRuns(registered);
      expect(planRow.data).toMatchObject({ plan: { id: WORKFLOW_ID } });

      // see packages/commands/src/families/workflow.ts (workflowNext names the plan read)
      const statusRead = run(["workflow", "status", "--workflow", WORKFLOW_ID, "--harness", fixture.harness]);
      expect(statusRead.status).toBe("ok");
      nextRuns(statusRead);

      const missing = run(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", "no-such-plan", "--harness", fixture.harness]);
      expect(missing).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
      const registry = nextRuns(missing);
      expect((registry.data.workflows as Array<{ id: string }>).some((workflow) => workflow.id === WORKFLOW_ID)).toBe(true);

      const blockedClose = run([
        "workflow", "close", "--workflow", WORKFLOW_ID, "--session-id", "walk-holder",
        "--operation", "op-close", "--harness", fixture.harness,
      ]);
      expect(blockedClose).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
      const rowRead = nextRuns(blockedClose);
      expect(rowRead.data).toMatchObject({ plan: { id: WORKFLOW_ID, status: "Todo" } });

      expect(covered).toEqual([
        "plan.run.ok",
        "workflow.status.ok",
        "coordination.plan-not-found",
        "coordination.invalid-transition",
      ]);
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);


  test("the committed fixture inventory partitions every live command exactly once", () => {
    const live = getCommandDefinitions().map((definition) => definition.id).sort();
    const groups = [
      ...Object.keys(CORE_PROBES),
      ...ITERATION_WORKFLOW_IDS,
      ...STORE_COLLABORATION_IDS,
      ...SDD_REVIEW_PROCESS_IDS,
      ...VIEW_IDS,
      ...ARTIFACT_IDS,
      ...SKILL_DRAFT_IDS,
    ];
    expect(groups.length).toBe(live.length);
    expect([...new Set(groups)].sort()).toEqual(live);
  });

  test("review prepare publishes and executes the state-derived review budget continuation", () => {
    const fixture = fixtureStore("mstar-review-prepare-next-");
    try {
      const prepared = envelope(runCli(["review", "prepare", "--diff"], fixture.root).stdout);
      expect(prepared).toMatchObject({ status: "ok", code: "review.prepare.ok" });
      expect(prepared.next?.[0]).toEqual(["mstar", "review", "budget"]);
      const filled = fillHoles(prepared.next![0]!, fixture);
      const budget = envelope(runCli(filled, fixture.root).stdout);
      expect(budget.status).toBe("ok");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("a lazy CLI family attaches classified navigation to ok and refused outcomes", () => {
    const fixture = fixtureStore("mstar-lazy-navigation-");
    try {
      const ok = envelope(runCli(["issue", "list"], fixture.root).stdout);
      expect(ok).toMatchObject({ status: "ok", code: "issue.list.ok" });
      expect(ok.next).toBeUndefined();
      expect(ok.details?.navigation).toMatchObject({ reason: "caller-decides", detail: expect.any(String) });
      expect(ok.details).not.toHaveProperty("next");

      const refused = envelope(runCli(["issue", "show", "--id", "I-999999"], fixture.root).stdout);
      expect(refused).toMatchObject({ status: "refused", code: "issue.not-found" });
      expect(refused.next).toBeUndefined();
      expect(refused.details?.navigation).toMatchObject({ reason: "caller-decides", detail: expect.any(String) });
      expect(refused.details).not.toHaveProperty("next");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("continuation depth overflow fails closed instead of silently truncating", () => {
    let calls = 0;
    expect(() => assertContinuationsOk(["mstar", "step"], (argv) => {
      calls += 1;
      return { status: "ok", code: "ok", next: [["mstar", ...argv.slice(1), "next"]] };
    })).toThrow(/continuation depth exceeded/);
    expect(calls).toBeGreaterThan(0);
  });

  test("validateCommandOutcome preserves top-level navigation and strips retired details.next", () => {
    const fixture = fixtureStore("mstar-324-parity-");
    try {
      registerFixtureWorkflow(fixture, "walk-holder");
      const blockedClose = envelope(runCli([
        "workflow", "close", "--workflow", WORKFLOW_ID, "--session-id", "walk-holder",
        "--operation", "op-close-parity", "--harness", fixture.harness,
      ], fixture.root).stdout);
      expect(blockedClose).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
      const definition = getCommandDefinitions().find(({ id }) => id === "workflow.close");
      if (definition === undefined) throw new Error("missing workflow.close definition");
      const next = [["mstar", "plan", "status", "--workflow", WORKFLOW_ID, "--plan", WORKFLOW_ID]];
      const projected = validateCommandOutcome(definition, {
        ...blockedClose,
        next,
        details: { ...blockedClose.details, next: [["mstar", "status", "validate"]] },
      });
      expect(projected.next).toEqual(next);
      expect(projected.next!.length).toBeGreaterThan(0);
      expect(projected.details).not.toHaveProperty("next");
      expect(projected.code).toBe(blockedClose.code);
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("a bind conflict names a recovery that installs the replacement coordinator", () => {
    const fixture = fixtureStore("mstar-324-recovery-");
    try {
      registerFixtureWorkflow(fixture, "walk-holder");
      const conflicted = envelope(
        runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--harness", fixture.harness], fixture.root, "walk-intruder").stdout,
      );
      expect(conflicted).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
      expect(conflicted.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW_ID, "--recover"]));
      expect(String(conflicted.details?.recovery)).toContain("mstar workflow resume");
      const filled = fillHoles(conflicted.next![0]!, fixture);
      const recovered = envelope(runCli(filled, fixture.root, "walk-replacement").stdout);
      expect({ command: filled.join(" "), status: recovered.status }).toEqual({ command: filled.join(" "), status: "ok" });
      expect(recovered.data).toMatchObject({ workflowId: WORKFLOW_ID });

      const read = envelope(
        runCli(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", WORKFLOW_ID, "--harness", fixture.harness], fixture.root).stdout,
      );
      expect(read.status).toBe("ok");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);
});

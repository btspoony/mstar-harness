import { describe, expect, test } from "bun:test";
import { createExecutionWorkflow, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCli, type RunResult } from "./harness";

const WORKFLOW_ID = "v9-9-9";
const COMPASS_REF = `iterations/${WORKFLOW_ID}/delivery-compass.md`;
const TS = "2026-08-01T00:00:00.000Z";

function compassDoc(opts: { status?: "active" | "completed"; endDate?: string; plans?: string } = {}): string {
  const status = opts.status ?? "active";
  const endLine = opts.endDate ? `end_date: ${opts.endDate}\n` : "";
  const plans = opts.plans ?? "plans:\n  - plan-a\n  - plan-b";
  return `---\niteration_id: v9.9.9\nstart_date: 2026-08-01\nstatus: ${status}\n${endLine}iteration_base_branch: main\ntarget_branch: main\n${plans}\n---\n\n# v9.9.9 Delivery Compass\n`;
}

function iterationSnapshot(planStatuses: Array<[string, string]>) {
  return {
    schema_version: 1 as const,
    id: WORKFLOW_ID,
    type: "iteration",
    status: "running",
    phase: "prepare",
    started_at: TS,
    updated_at: "2026-08-08",
    compass_ref: COMPASS_REF,
    branch: { base: "main", target: "main" },
    plans: planStatuses.map(([id, status]) => ({ id, title: `Plan ${id}`, file: `plans/${id}.md`, status })),
  };
}

interface CommandEnvelope {
  version: number;
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

const envelope = (result: RunResult): CommandEnvelope => JSON.parse(result.stdout) as CommandEnvelope;
const message = (result: RunResult): string => envelope(result).message ?? "";
const data = (result: RunResult): Record<string, unknown> => envelope(result).data ?? {};

type GateViolation = { code: string; message?: string };

function readArray(source: unknown, key: "violations" | "blockers"): GateViolation[] {
  if (source === null || typeof source !== "object" || !(key in source)) return [];
  const list = source[key];
  return Array.isArray(list)
    ? list.filter((v): v is GateViolation => v !== null && typeof v === "object" && "code" in v && typeof v.code === "string")
    : [];
}

function violations(result: RunResult): GateViolation[] {
  const response = envelope(result);
  const gate = response.data?.gate;
  const checklist = gate !== null && typeof gate === "object"
    ? ["entry" in gate ? gate.entry : undefined, "exit" in gate ? gate.exit : undefined]
    : [];
  const detailsGate = response.details !== undefined && "gate" in response.details ? response.details.gate : undefined;
  return [gate, ...checklist, detailsGate, response.details]
    .flatMap((src) => [...readArray(src, "violations"), ...readArray(src, "blockers")]);
}

function gateOf(result: RunResult): Record<string, unknown> {
  const gate = data(result).gate;
  if (gate === null || typeof gate !== "object") throw new Error(`expected a gate payload, got ${JSON.stringify(gate)}`);
  return gate as Record<string, unknown>;
}

const violationCodes = (result: RunResult): string[] => violations(result).map(({ code }) => code);
const violationMessages = (result: RunResult): string[] => violations(result).flatMap(({ message: text }) => typeof text === "string" ? [text] : []);

async function withFixtures(
  fn: (dir: string, compassPath: string) => void | Promise<void>,
  planStatuses: Array<[string, string]> = [["plan-a", "Todo"], ["plan-b", "Todo"]],
  opts: { legacyCustomWorkflowDir?: boolean } = {},
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "mstar-iteration-cli-"));
  try {
    if (opts.legacyCustomWorkflowDir) {
      writeFileSync(join(dir, ".mstarc"), "[config]\nworkflow_dir=custom-wf\n", "utf8");
      for (const base of [join(dir, "workflows", WORKFLOW_ID), join(dir, "custom-wf", WORKFLOW_ID)]) {
        mkdirSync(base, { recursive: true });
        writeFileSync(join(base, "snapshot.json"), JSON.stringify({ schema_version: 1, id: WORKFLOW_ID, type: "iteration", status: "completed" }), "utf8");
      }
    }
    const context = { harnessDir: dir };
    await initializeStore(context).then((handle) => handle.close());
    const authority = await readExecutionAuthority(context);
    await createExecutionWorkflow(
      { harnessDir: dir, caller: { sessionId: `host-${WORKFLOW_ID}`, role: "coordinator", workflowId: WORKFLOW_ID } },
      {
        entry: { id: WORKFLOW_ID, type: "iteration", started_at: TS, dir: `workflows/${WORKFLOW_ID}` },
        snapshot: iterationSnapshot(planStatuses),
        expected: authority.token,
        operationId: `create-${WORKFLOW_ID}`,
      },
    );
    if (!opts.legacyCustomWorkflowDir) {
      const store = await openStore(context, "write");
      try {
        store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery', json_object('head_ref', ?)) where workflow_id = ?")
          .run("iteration-stack/v9.9.9/s1", WORKFLOW_ID);
      } finally {
        store.close();
      }
    }
    const compassPath = join(dir, COMPASS_REF);
    mkdirSync(dirname(compassPath), { recursive: true });
    writeFileSync(compassPath, compassDoc());
    await fn(dir, compassPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const nextArgs = (dir: string, extra: string[] = []): string[] =>
  ["iteration", "next", "--iteration", WORKFLOW_ID, "--harness", dir, ...extra];

describe("mstar iteration next — CLI phase-transition evaluation", () => {
  test("answers from ACTIVE authority and ignores retired custom workflow_dir files", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
    }, [["plan-a", "Todo"], ["plan-b", "Todo"]], { legacyCustomWorkflowDir: true });
  });

  test("reports phase-2-execute for open plans and missing registered plan", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result)).toMatchObject({ transition: "phase-2-execute", blocked: false });
      expect(gateOf(result).ok).toBe(true);
      expect(violationCodes(result)).toContain("PLAN_NOT_DONE");
    });

    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      expect(violationCodes(result)).toContain("PLAN_NOT_IN_STATUS");
      expect(violationMessages(result).join("\n")).toContain("plan-b");
    }, [["plan-a", "Todo"]]);
  });

  test("evaluates phase-3-close for active vs completed compass with delivery probes", async () => {
    await withFixtures((dir, compassPath) => {
      const active = runCli(nextArgs(dir));
      expect(active.exitCode).toBe(0);
      expect(data(active).transition).toBe("phase-3-close");
      expect(gateOf(active).ok).toBe(false);
      expect(violationCodes(active)).toEqual(expect.arrayContaining(["EXIT_STATUS_NOT_COMPLETED", "EXIT_END_DATE_REQUIRED"]));

      writeFileSync(compassPath, compassDoc({ status: "completed", endDate: "2026-08-08" }));
      const completed = runCli(nextArgs(dir, ["--delivery-head", "iteration-stack/v9.9.9/s1", "--target", "main"]));
      expect(completed.exitCode).toBe(0);
      expect(data(completed)).toMatchObject({ transition: "phase-3-close", blocked: false });
      expect(gateOf(completed).ok).toBe(true);
      expect(violationCodes(completed)).toEqual([]);
    }, [["plan-a", "Done"], ["plan-b", "Done"]]);
  });

  test("CLI smoke: flow-style plans array parses valid list and refuses ambiguous quoted comma", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(compassPath, compassDoc({ plans: "plans: [plan-a, plan-b]" }));
      const ok = runCli(nextArgs(dir));
      expect(ok.exitCode).toBe(0);
      expect(data(ok).transition).toBe("phase-2-execute");
      expect(violationCodes(ok)).toContain("PLAN_NOT_DONE");
      expect(violationCodes(ok)).not.toContain("COMPASS_INVALID_FIELD");

      writeFileSync(compassPath, compassDoc({ plans: 'plans: ["a, b"]' }));
      const bad = runCli(nextArgs(dir));
      expect(bad.exitCode).toBe(1);
      expect(message(bad)).toContain("unsupported flow array");
      expect(violationCodes(bad)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("retired selectors stay usage refusals while workflow status --close-check stays help-reachable", async () => {
    await withFixtures((dir) => {
      for (const [args, needle] of [
        [nextArgs(dir, ["--workflow", WORKFLOW_ID]), "--workflow"],
        [nextArgs(dir, ["--phase", "6"]), "--phase"],
        [["iteration", "gate", "--phase", "6", "--harness", dir], "gate"],
      ] as const) {
        const result = runCli([...args]);
        expect(result.exitCode).toBe(2);
        expect(envelope(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
        expect(message(result)).toContain(needle);
      }
      const closeHelp = runCli(["workflow", "status", "--help"], { cwd: dir }).stdout;
      expect(closeHelp).toContain("--close-check");
      expect(closeHelp).not.toContain("--phase");
    });
  });

  test("refuses unregistered iteration, fenceless compass, and path-traversal ids", async () => {
    await withFixtures((dir, compassPath) => {
      const missing = runCli(["iteration", "next", "--iteration", "no-such-wf", "--harness", dir]);
      expect(missing.exitCode).toBe(1);
      expect(envelope(missing).code).toBe("iteration.next.not-active");
      expect(message(missing)).toContain("is not an ACTIVE execution row");

      for (const bad of ["../../etc", "a/b", "..", "."]) {
        const traversal = runCli(["iteration", "next", "--iteration", bad, "--harness", dir]);
        expect(traversal.exitCode).toBe(1);
        expect(message(traversal)).toContain("invalid workflow id");
        expect(message(traversal)).not.toContain("is not an ACTIVE execution row");
      }

      writeFileSync(compassPath, "# no frontmatter here\n");
      const noFence = runCli(nextArgs(dir));
      expect(noFence.exitCode).toBe(1);
      expect(message(noFence)).toContain("no YAML frontmatter fence");
    });
  });
});

describe("mstar iteration push-check — CLI boolean flags", () => {
  test.each([
    { name: "no flags allows push", flags: [], exitCode: 0, allowed: true, expected: [], excluded: [] },
    { name: "--ci-running blocks", flags: ["--ci-running"], exitCode: 1, allowed: false, expected: ["PUSH_BLOCKED_CI"], excluded: ["PUSH_BLOCKED_REVIEW_WAVE"] },
    { name: "--review-wave blocks", flags: ["--review-wave"], exitCode: 1, allowed: false, expected: ["PUSH_BLOCKED_REVIEW_WAVE"], excluded: ["PUSH_BLOCKED_CI"] },
    { name: "both flags block with both violations", flags: ["--ci-running", "--review-wave"], exitCode: 1, allowed: false, expected: ["PUSH_BLOCKED_CI", "PUSH_BLOCKED_REVIEW_WAVE"], excluded: [] },
  ])("$name", ({ flags, exitCode, allowed, expected, excluded }) => {
    const result = runCli(["iteration", "push-check", "--iteration", WORKFLOW_ID, ...flags]);
    expect(result.exitCode).toBe(exitCode);
    if (allowed) {
      expect(data(result)).toMatchObject({ allowed: true, blockers: [] });
    } else {
      for (const code of expected) expect(violationCodes(result)).toContain(code);
      for (const code of excluded) expect(violationCodes(result)).not.toContain(code);
    }
  });
});

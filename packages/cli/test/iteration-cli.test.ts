import { afterAll, describe, expect, test } from "bun:test";
import type { InvocationContext } from "@mstar-harness/commands";
import { createExecutionWorkflow, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCli, type RunResult } from "./harness";
import { cleanupAll, newFixture, run } from "./support/fixture-matrix.js";

afterAll(() => cleanupAll());

const WORKFLOW_ID = "v9-9-9";
const COMPASS_REF = `iterations/${WORKFLOW_ID}/delivery-compass.md`;

const COMPASS_ACTIVE = `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans:
  - plan-a
  - plan-b
---

# v9.9.9 Delivery Compass
`;

const COMPASS_COMPLETED = `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: completed
end_date: 2026-08-08
iteration_base_branch: main
target_branch: main
plans:
  - plan-a
  - plan-b
---

# v9.9.9 Delivery Compass
`;

const TS = "2026-08-01T00:00:00.000Z";

/** Iteration snapshot the ACTIVE authority stores for the gate to read. */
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

function envelope(result: RunResult): CommandEnvelope {
  return JSON.parse(result.stdout) as CommandEnvelope;
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function data(result: RunResult): Record<string, unknown> {
  return envelope(result).data ?? {};
}

type GateViolation = { code: string; message?: string };

function isViolation(value: unknown): value is GateViolation {
  return value !== null && typeof value === "object" && "code" in value && typeof value.code === "string";
}

function readArray(source: unknown, key: "violations" | "blockers"): GateViolation[] {
  if (source === null || typeof source !== "object" || !(key in source)) return [];
  const list = source[key];
  return Array.isArray(list) ? list.filter(isViolation) : [];
}

function violationsOf(source: unknown): GateViolation[] {
  return [...readArray(source, "violations"), ...readArray(source, "blockers")];
}

function violations(result: RunResult): GateViolation[] {
  const response = envelope(result);
  const gate = response.data?.gate;
  const checklist = gate !== null && typeof gate === "object"
    ? ["entry" in gate ? gate.entry : undefined, "exit" in gate ? gate.exit : undefined]
    : [];
  const detailsGate = response.details !== undefined && "gate" in response.details ? response.details.gate : undefined;
  return [gate, ...checklist, detailsGate, response.details]
    .flatMap(violationsOf);
}

function gateOf(result: RunResult): Record<string, unknown> {
  const gate = data(result).gate;
  if (gate === null || typeof gate !== "object") throw new Error(`expected a gate payload, got ${JSON.stringify(gate)}`);
  return gate as Record<string, unknown>;
}

function violationCodes(result: RunResult): string[] {
  return violations(result).map(({ code }) => code);
}

function violationMessages(result: RunResult): string[] {
  return violations(result).flatMap(({ message: text }) => typeof text === "string" ? [text] : []);
}

async function withFixtures(
  fn: (dir: string, compassPath: string) => void | Promise<void>,
  planStatuses: Array<[string, string]> = [["plan-a", "Todo"], ["plan-b", "Todo"]],
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "mstar-iteration-cli-"));
  try {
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
    const store = await openStore(context, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery', json_object('head_ref', ?)) where workflow_id = ?")
        .run("iteration-stack/v9.9.9/s1", WORKFLOW_ID);
    } finally {
      store.close();
    }
    const compassPath = join(dir, COMPASS_REF);
    mkdirSync(dirname(compassPath), { recursive: true });
    writeFileSync(compassPath, COMPASS_ACTIVE);
    await fn(dir, compassPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function nextArgs(dir: string, extra: string[] = []): string[] {
  return ["iteration", "next", "--iteration", WORKFLOW_ID, "--harness", dir, ...extra];
}

describe("Phase-5 F1 — custom `.mstarc` workflow_dir (Bugbot b1f402ec) — ACTIVE disposition", () => {
  test("iteration next answers from the ACTIVE authority; the retired custom workflow_dir layout is never consulted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-iteration-cli-custom-"));
    try {
      writeFileSync(join(dir, ".mstarc"), "[config]\nworkflow_dir=custom-wf\n", "utf8");
      // Leftover retired file-route bytes in BOTH layouts, with a status that
      // would produce a different verdict — the ACTIVE authority must answer.
      for (const base of [join(dir, "workflows", WORKFLOW_ID), join(dir, "custom-wf", WORKFLOW_ID)]) {
        mkdirSync(base, { recursive: true });
        writeFileSync(join(base, "snapshot.json"), JSON.stringify({ schema_version: 1, id: WORKFLOW_ID, type: "iteration", status: "completed" }), "utf8");
      }
      const context = { harnessDir: dir };
      await initializeStore(context).then((handle) => handle.close());
      const authority = await readExecutionAuthority(context);
      await createExecutionWorkflow(
        { harnessDir: dir, caller: { sessionId: `host-${WORKFLOW_ID}`, role: "coordinator", workflowId: WORKFLOW_ID } },
        {
          entry: { id: WORKFLOW_ID, type: "iteration", started_at: TS, dir: `workflows/${WORKFLOW_ID}` },
          snapshot: iterationSnapshot([["plan-a", "Todo"], ["plan-b", "Todo"]]),
          expected: authority.token,
          operationId: `create-${WORKFLOW_ID}`,
        },
      );
      const compassPath = join(dir, COMPASS_REF);
      mkdirSync(dirname(compassPath), { recursive: true });
      writeFileSync(compassPath, COMPASS_ACTIVE);

      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("mstar iteration next — phase-transition evaluation", () => {
  test("plans not all Done → phase-2-execute, entry reports them, gate passes (exit 0)", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      const resultData = data(result);
      expect(resultData.transition).toBe("phase-2-execute");
      expect(resultData.blocked).toBe(false);
      expect(gateOf(result).ok).toBe(true);
      expect(violationCodes(result)).toContain("PLAN_NOT_DONE");
    });
  });

  test("all plans Done + active compass → phase-3-close required, exit-checklist violations published", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-3-close");
      expect(gateOf(result).ok).toBe(false);
      expect(violationCodes(result)).toContain("EXIT_STATUS_NOT_COMPLETED");
      expect(violationCodes(result)).toContain("EXIT_END_DATE_REQUIRED");
    }, [["plan-a", "Done"], ["plan-b", "Done"]]);
  });

  test("all plans Done + completed compass + full probes → phase-3-close with both checklists passing", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(compassPath, COMPASS_COMPLETED);
      const result = runCli(nextArgs(dir, ["--delivery-head", "iteration-stack/v9.9.9/s1", "--target", "main"]));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-3-close");
      expect(data(result).blocked).toBe(false);
      expect(gateOf(result).ok).toBe(true);
      expect(violationCodes(result)).toEqual([]);
    }, [["plan-a", "Done"], ["plan-b", "Done"]]);
  });

  test("the retired --workflow selector is not an alias: the flag is an unknown option", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir, ["--workflow", WORKFLOW_ID]));
      expect(result.exitCode).toBe(2);
      const refusal = envelope(result);
      expect(refusal.code).toBe("command.invalid-input");
      expect(String(refusal.message)).toContain("--workflow");
    });
  });

  test("the retired phase selector and gate verb stay usage refusals while the live close probe is help-reachable", async () => {
    await withFixtures((dir) => {
      // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md -- the phase-6 projection is
      // reached through `workflow status --close-check`; neither retired spelling is restored.
      const phased = runCli(nextArgs(dir, ["--phase", "6"]));
      expect(phased.exitCode).toBe(2);
      expect(envelope(phased)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(String(envelope(phased).message)).toContain("--phase");

      const gated = runCli(["iteration", "gate", "--phase", "6", "--harness", dir]);
      expect(gated.exitCode).toBe(2);
      expect(envelope(gated)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(String(envelope(gated).message)).toContain("gate");

      const closeHelp = runCli(["workflow", "status", "--help"], { cwd: dir }).stdout;
      expect(closeHelp).toContain("--close-check");
      expect(closeHelp).not.toContain("--phase");
    });
  });

  test("compass-registered plan missing from the registered rows → phase-2-execute with entry violation", async () => {
    await withFixtures((dir) => {
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      expect(violationCodes(result)).toContain("PLAN_NOT_IN_STATUS");
      expect(violationMessages(result).join("\n")).toContain("plan-b");
    }, [["plan-a", "Todo"]]);
  });

  test("plans: [] flow-style empty array → gate runs without PLAN_NOT_IN_STATUS noise", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: []
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      // Parsed as an empty array: the frontmatter schema accepts it, and the
      // only report is the accurate COMPASS_NO_PLANS — no string-misparse
      // COMPASS_INVALID_FIELD and no per-plan PLAN_NOT_IN_STATUS noise.
      expect(violationCodes(result)).toContain("COMPASS_NO_PLANS");
      expect(violationCodes(result)).not.toContain("COMPASS_INVALID_FIELD");
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("plans: [a, b] flow-style array → gate checks those plan ids", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: [plan-a, plan-b]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      expect(violationCodes(result)).toContain("PLAN_NOT_DONE");
      expect(violationMessages(result).join("\n")).toContain("plan-a");
      expect(violationMessages(result).join("\n")).toContain("plan-b");
      expect(violationCodes(result)).not.toContain("COMPASS_NO_PLANS");
      expect(violationCodes(result)).not.toContain("COMPASS_INVALID_FIELD");
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("plans: [\"hello, world\"] → exit 1: comma inside quotes is ambiguous, not split", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ["hello, world"]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify(`plans: ["hello, world"]`));
      // The quote-aware guard must fire before the naive split — the gate
      // never runs, so no plan lookups for a misparsed ["hello","world"].
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
      expect(violationCodes(result)).not.toContain("PLAN_NOT_DONE");
    });
  });

  test("plans: [\"a, b\", \"c\"] → exit 1: first quoted item's comma is ambiguous", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ["a, b", "c"]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify(`plans: ["a, b", "c"]`));
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("plans: ['a, b'] → exit 1: comma inside single quotes is ambiguous, not split", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ['a, b']
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify(`plans: ['a, b']`));
      // The quote-aware guard must fire before the naive split — the gate
      // never runs, so no plan lookups for a misparsed ["a", "b"].
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
      expect(violationCodes(result)).not.toContain("PLAN_NOT_DONE");
    });
  });

  test("plans: ['a, b', 'c'] → exit 1: first single-quoted item's comma is ambiguous", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ['a, b', 'c']
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify("plans: ['a, b', 'c']"));
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("plans: ['a\", b'] → exit 1: a foreign quote inside the quoted item must not toggle the scan", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ['a", b']
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify(`plans: ['a", b']`));
      expect(violationCodes(result)).not.toContain("PLAN_NOT_IN_STATUS");
    });
  });

  test("plans: ['ok'] → single-quoted item without comma parses to ['ok']", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ['ok']
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      expect(violationCodes(result)).toContain("PLAN_NOT_IN_STATUS");
      expect(violationMessages(result).join("\n")).toContain("'ok'");
      expect(violationCodes(result)).not.toContain("COMPASS_NO_PLANS");
      expect(violationCodes(result)).not.toContain("COMPASS_INVALID_FIELD");
    });
  });

  test("plans: ['unterminated] → exit 1: unterminated single quote rejected", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ['unterminated]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify("plans: ['unterminated]"));
    });
  });

  test("plans: [[a]] → exit 1: nested flow-style array rejected", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: [[a]]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("unsupported flow array");
      expect(message(result)).toContain(JSON.stringify("plans: [[a]]"));
    });
  });

  test("plans: [\"ok\"] → quoted item without comma parses to [\"ok\"]", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(
        compassPath,
        `---
iteration_id: v9.9.9
start_date: 2026-08-01
status: active
iteration_base_branch: main
target_branch: main
plans: ["ok"]
---
`,
      );
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(0);
      expect(data(result).transition).toBe("phase-2-execute");
      expect(violationCodes(result)).toContain("PLAN_NOT_IN_STATUS");
      expect(violationMessages(result).join("\n")).toContain("'ok'");
      expect(violationCodes(result)).not.toContain("COMPASS_NO_PLANS");
      expect(violationCodes(result)).not.toContain("COMPASS_INVALID_FIELD");
    });
  });

  test("iteration not registered in the authority → exit 1 with precise message", async () => {
    await withFixtures((dir) => {
      const result = runCli(["iteration", "next", "--iteration", "no-such-wf", "--harness", dir]);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).code).toBe("iteration.next.not-active");
      expect(message(result)).toContain("is not an ACTIVE execution row");
    });
  });

  test("registered compass without frontmatter fence → exit 1 with precise message", async () => {
    await withFixtures((dir, compassPath) => {
      writeFileSync(compassPath, "# no frontmatter here\n");
      const result = runCli(nextArgs(dir));
      expect(result.exitCode).toBe(1);
      expect(message(result)).toContain("no YAML frontmatter fence");
    });
  });

  test("hostile iteration id (path traversal) is rejected before any read, exit 1", async () => {
    await withFixtures((dir) => {
      for (const bad of ["../../etc", "a/b", "..", "."]) {
        const result = runCli(["iteration", "next", "--iteration", bad, "--harness", dir]);
        expect(result.exitCode).toBe(1);
        expect(message(result)).toContain("invalid workflow id");
        expect(message(result)).not.toContain("is not an ACTIVE execution row");
      }
    });
  });
});

describe("mstar iteration push-check — §5.1a push gate", () => {
  type Spawn = NonNullable<InvocationContext["effects"]["spawn"]>;
  const view = { url: "https://github.com/acme/widget/pull/7", headRefOid: "bbbbbbb" };
  const commits = [{ sha: "aaaaaaa" }, { sha: "bbbbbbb" }];
  function pushCheckSpawn(reply: { view?: unknown; commits?: () => unknown; checkRuns?: (sha: string) => unknown }): Spawn {
    return async (request) => {
      const argv = request.argv;
      let value: unknown;
      if (argv[1] === "pr" && argv[2] === "view") value = reply.view ?? view;
      else if (argv[1] === "api" && typeof argv[2] === "string" && argv[2].includes("/pulls/7/commits?")) value = reply.commits?.() ?? commits;
      else {
        const sha = /\/commits\/([^/]+)\/check-runs\?/.exec(typeof argv[2] === "string" ? argv[2] : "")?.[1];
        if (sha === undefined) throw new Error(`unexpected gh invocation: ${argv.join(" ")}`);
        value = reply.checkRuns?.(sha) ?? [];
      }
      if (value instanceof Error) throw value;
      if (value !== null && typeof value === "object" && "exitCode" in value && "stdout" in value && "stderr" in value) {
        const failure = value as { exitCode: number | null; stdout: string; stderr: string };
        return { exitCode: failure.exitCode, signal: null, stdout: failure.stdout, stderr: failure.stderr };
      }
      return { exitCode: 0, signal: null, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" };
    };
  }

  test("no flags (CI idle, no review wave) → push allowed, exit 0", () => {
    const result = runCli(["iteration", "push-check", "--iteration", WORKFLOW_ID]);
    expect(result.exitCode).toBe(0);
    expect(data(result).allowed).toBe(true);
    expect(data(result).blockers).toEqual([]);
  });

  test("--ci-running → push blocked (PUSH_BLOCKED_CI), exit 1", () => {
    const result = runCli(["iteration", "push-check", "--iteration", WORKFLOW_ID, "--ci-running"]);
    expect(result.exitCode).toBe(1);
    expect(violationCodes(result)).toContain("PUSH_BLOCKED_CI");
    expect(violationCodes(result)).not.toContain("PUSH_BLOCKED_REVIEW_WAVE");
  });

  test("--review-wave → push blocked (PUSH_BLOCKED_REVIEW_WAVE), exit 1", () => {
    const result = runCli(["iteration", "push-check", "--iteration", WORKFLOW_ID, "--review-wave"]);
    expect(result.exitCode).toBe(1);
    expect(violationCodes(result)).toContain("PUSH_BLOCKED_REVIEW_WAVE");
    expect(violationCodes(result)).not.toContain("PUSH_BLOCKED_CI");
  });

  test("both flags → blocked with both violations, exit 1", () => {
    const result = runCli(["iteration", "push-check", "--iteration", WORKFLOW_ID, "--ci-running", "--review-wave"]);
    expect(result.exitCode).toBe(1);
    expect(violationCodes(result)).toContain("PUSH_BLOCKED_CI");
    expect(violationCodes(result)).toContain("PUSH_BLOCKED_REVIEW_WAVE");
  });

  test("--pr refuses while an mstar-inspector check-run across the PR commits is active (F4-1)", async () => {
    const f = await newFixture();
    const spawn = pushCheckSpawn({
      checkRuns: (sha) => sha === "aaaaaaa"
        ? [{ name: "mstar-inspector review", status: "in_progress" }]
        : [{ name: "mstar-inspector test", status: "queued" }, { name: "ci / build", status: "in_progress" }],
    });
    const result = await run(f, "iteration.push-check", { iteration: f.planId, pr: 7 }, { spawn });
    expect(result).toMatchObject({
      status: "refused", code: "iteration.push-check.inspector-active", exitCode: 1,
      details: {
        pr: 7,
        blockers: [
          { sha: "aaaaaaa", name: "mstar-inspector review", status: "in_progress" },
          { sha: "bbbbbbb", name: "mstar-inspector test", status: "queued" },
        ],
      },
    });
  });

  test("--pr allows when every check-run across the PR commits is completed (F4-2)", async () => {
    const f = await newFixture();
    const result = await run(f, "iteration.push-check", { iteration: f.planId, pr: 7 }, {
      spawn: pushCheckSpawn({ checkRuns: () => [{ name: "mstar-inspector review", status: "completed" }] }),
    });
    expect(result).toMatchObject({ status: "ok", exitCode: 0, data: { allowed: true, blockers: [], pr: 7, scannedCommits: 2 } });
  });

  test("--pr fails closed when gh is missing or the PR is unreadable (F4-3)", async () => {
    const f = await newFixture();
    const missingGh: Spawn = async () => { throw Object.assign(new Error("spawn gh ENOENT"), { name: "ENOENT" }); };
    const cases: ReadonlyArray<readonly [string, Spawn]> = [
      ["gh missing", missingGh],
      ["pr view exit 1", pushCheckSpawn({ view: { exitCode: 1, signal: null, stdout: "", stderr: "HTTP 404: Not Found" }, commits: () => commits })],
      ["non-JSON commits page", pushCheckSpawn({ commits: () => "not-json" })],
      ["head not last", pushCheckSpawn({ commits: () => [{ sha: "bbbbbbb" }, { sha: "aaaaaaa" }], checkRuns: () => [] })],
    ];
    for (const [name, spawn] of cases) {
      const result = await run(f, "iteration.push-check", { iteration: f.planId, pr: 7 }, { spawn });
      expect(
        { name, status: result.status, code: result.status === "ok" ? undefined : result.code, exitCode: result.exitCode },
        name,
      ).toEqual({ name, status: "refused", code: "iteration.push-check.pr-unreadable", exitCode: 1 });
    }
  });

  test("without --pr keeps the boolean-mode data keys and never spawns (F4-4)", async () => {
    const f = await newFixture();
    let spawned = false;
    const spawn: Spawn = async () => { spawned = true; return { exitCode: 0, signal: null, stdout: "[]", stderr: "" }; };
    const result = await run(f, "iteration.push-check", { iteration: f.planId }, { spawn });
    expect(result).toMatchObject({ status: "ok", exitCode: 0, data: { allowed: true, blockers: [] } });
    expect(Object.keys((result.data ?? {}) as Record<string, unknown>).sort()).toEqual(["allowed", "blockers", "iteration"]);
    expect(spawned).toBe(false);
  });
});

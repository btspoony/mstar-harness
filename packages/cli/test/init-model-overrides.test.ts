/**
 * `init --*-models` group semantics against the BUILT CLI bundle (the resolver
 * lives in `src/index.ts`, whose module scope parses argv, so it is only
 * reachable as a subprocess), plus partial-override cases driven directly
 * through `buildModelAssignments`. A supplied but empty group must refuse; an
 * absent group must stay silent and write nothing.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildModelAssignments } from "../src/assignment";
import { ALL_ROLES, ORCHESTRATOR_OVERLAY_KEY, ROLE_GROUPS } from "../src/constants";

const CLI_DIST = resolve(import.meta.dir, "../dist/mstar-harness.js");

function runInit(root: string, extra: string[]) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  env.MSTAR_CLI_PROJECT_ROOT = root;
  const args = ["init", "--dry-run", "--no-global-cli", ...extra];
  const result = Bun.spawnSync([process.execPath, CLI_DIST, ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
    root,
  };
}

function withTempRoot(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "mstar-init-model-overrides-"));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const GROUPED = [ORCHESTRATOR_OVERLAY_KEY, ...ROLE_GROUPS.strategic, ...ROLE_GROUPS.dev, ...ROLE_GROUPS.qc];
const UNGROUPED = ALL_ROLES.filter((role) => !(GROUPED as string[]).includes(role));

describe("buildModelAssignments partial overrides", () => {
  test("ALL_ROLES excludes the orchestrator overlay key", () => {
    expect(ALL_ROLES as readonly string[]).not.toContain(ORCHESTRATOR_OVERLAY_KEY);
  });

  test("selections.orche assigns the orchestrator overlay key", () => {
    const assignments = buildModelAssignments({ orche: ["om"], strategic: [], dev: [], qc: [], others: [] });
    expect(assignments).toEqual({ [ORCHESTRATOR_OVERLAY_KEY]: "om" });
  });

  test("others alone fills only the ungrouped roles", () => {
    const assignments = buildModelAssignments({ orche: [], strategic: [], dev: [], qc: [], others: ["m"] });
    expect(Object.keys(assignments).sort()).toEqual([...UNGROUPED].sort());
    expect(Object.values(assignments)).toEqual(UNGROUPED.map(() => "m"));
    for (const role of GROUPED) expect(assignments[role]).toBeUndefined();
  });

  test("dev plus others leaves every other grouped role unassigned", () => {
    const assignments = buildModelAssignments({ orche: [], strategic: [], dev: ["a", "b"], qc: [], others: ["m"] });
    expect(assignments["fullstack-dev"]).toBe("a");
    expect(assignments["fullstack-dev-2"]).toBe("b");
    expect(assignments["frontend-dev"]).toBe("a");
    expect(Object.keys(assignments).sort()).toEqual([...ROLE_GROUPS.dev, ...UNGROUPED].sort());
    for (const role of UNGROUPED) expect(assignments[role]).toBe("m");
    for (const role of [ORCHESTRATOR_OVERLAY_KEY, ...ROLE_GROUPS.strategic, ...ROLE_GROUPS.qc]) expect(assignments[role]).toBeUndefined();
  });
});

describe("init model override groups", () => {
  test("a supplied value that names no model refuses, whatever its shape", () => {
    withTempRoot((root) => {
      for (const value of ["", " ", ",,"]) {
        const result = runInit(root, ["--dev-models", value]);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain("dev-models: the supplied value names no model.");
      }
    });
  });

  test("an empty single-value --orche-model refuses instead of reading as an absent flag", () => {
    withTempRoot((root) => {
      const result = runInit(root, ["--orche-model", " "]);
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain("orche-model: the supplied value names no model.");
    });
  });

  test("--orche-model writes agents.orchestrator.model", () => {
    withTempRoot((root) => {
      const result = runInit(root, ["--orche-model", "m"]);
      expect(result.exitCode).toBe(0);
      expect(result.output).toContain("  - orchestrator: m");
    });
  });

  test("an absent group writes nothing and exits 0", () => {
    withTempRoot((root) => {
      const result = runInit(root, []);
      expect(result.exitCode).toBe(0);
      expect(result.output).not.toContain("  - fullstack-dev:");
    });
  });

  test("a supplied group writes exactly its roles", () => {
    withTempRoot((root) => {
      const result = runInit(root, ["--dev-models", "a,b"]);
      expect(result.exitCode).toBe(0);
      const devLines = result.output.split("\n").filter((line) => /^ {2}- (fullstack-dev|fullstack-dev-2|frontend-dev):/.test(line));
      expect(devLines).toEqual(["  - fullstack-dev: a", "  - fullstack-dev-2: b", "  - frontend-dev: a"]);
    });
  });

  test("strategic-models and qc-models bounds match ROLE_GROUPS", () => {
    withTempRoot((root) => {
      const strategicOk = runInit(root, ["--strategic-models", "s1,s2,s3,s4"]);
      expect(strategicOk.exitCode).toBe(0);
      const strategicRefused = runInit(root, ["--strategic-models", "s1,s2,s3,s4,s5"]);
      expect(strategicRefused.exitCode).toBe(1);
      expect(strategicRefused.output).toContain(`strategic-models: pick at most ${ROLE_GROUPS.strategic.length} model(s).`);

      const qcOk = runInit(root, ["--qc-models", "q1,q2"]);
      expect(qcOk.exitCode).toBe(0);
      const qcRefused = runInit(root, ["--qc-models", "q1,q2,q3"]);
      expect(qcRefused.exitCode).toBe(1);
      expect(qcRefused.output).toContain(`qc-models: pick at most ${ROLE_GROUPS.qc.length} model(s).`);
    });
  });

  test("init --help lists ROLE_GROUPS.strategic and ROLE_GROUPS.qc members", () => {
    withTempRoot((root) => {
      const result = Bun.spawnSync([process.execPath, CLI_DIST, "init", "--help"], { cwd: root, stdout: "pipe", stderr: "pipe" });
      const output = `${result.stdout.toString()}\n${result.stderr.toString()}`;
      expect(result.exitCode).toBe(0);
      expect(output).toContain(ROLE_GROUPS.strategic.join("/"));
      expect(output).toContain(ROLE_GROUPS.qc.join("/"));
      expect(output).not.toContain("--pm-model");
    });
  });

  test("retired --pm-model refuses on presence (including empty string) and points to --orche-model", () => {
    withTempRoot((root) => {
      for (const value of ["foo", ""]) {
        const result = runInit(root, ["--pm-model", value]);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain("--pm-model is retired; use --orche-model (writes agents.orchestrator.model)");
      }
    });
  });
});

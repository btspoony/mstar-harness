/**
 * Bundle smoke — `mstar dispatch validate` run against the BUILT CLI bundle
 * (`packages/cli/dist/mstar-harness.js`), the exact execution face where the
 * bun runtime misdecodes raw non-ASCII regex/string literals (iteration spec
 * §7: bun 1.2.17 × 366KB `// @bun` bundle; node on the same bundle and a
 * direct engine-dist import both decode correctly). A legal UTF-8 em-dash
 * separator (`Branch policy: direct on main — <reason>`) must validate with
 * exit 0 — the regression that failed with two spurious violations
 * (`branch-policy-missing-reason` + `dispatch.default-branch.protected`).
 *
 * This test deliberately runs the bundle, not `src/index.ts` — the engine
 * unit tests and the src-running CLI tests never hit the misdecode path.
 * The CLI package `test` script builds the dist bundle as a pre-step.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI_ROOT = resolve(import.meta.dir, "..");
const BUNDLE = join(CLI_ROOT, "dist/mstar-harness.js");

/**
 * Spawn env with ambient harness env vars pinned out: the CLI
 * resolves harness dirs from MSTAR_HARNESS_DIR ahead of probing, and
 * `dispatch validate` reads the branch from MSTAR_WORKING_BRANCH — an
 * ambient value would redirect every fixture spuriously (same convention
 * as dispatch-cli.test.ts).
 */
function cliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === "MSTAR_HARNESS_DIR" || key === "MSTAR_CONTROL_ROOT" || key === "SDD_DIR" || key === "MSTAR_WORKING_BRANCH") {
      continue;
    }
    if (value !== undefined) env[key] = value;
  }
  return env;
}

interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** Run the built bundle (bun executing dist/mstar-harness.js) as a subprocess. */
function runBundle(args: string[]): RunResult {
  const proc = Bun.spawnSync([process.execPath, BUNDLE, ...args], {
    cwd: CLI_ROOT,
    env: cliEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

/** Write an assignment fixture and return its path. */
function withAssignment(assignmentText: string, fn: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-bundle-smoke-"));
  const file = join(dir, "assignment.md");
  writeFileSync(file, assignmentText);
  try {
    fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function expectOkDispatchEnvelope(result: RunResult): void {
  expect(result.exitCode).toBe(0);
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  expect([envelope.version, envelope.command, envelope.status, envelope.code, envelope.exitCode])
    .toEqual([1, "dispatch.validate", "ok", "dispatch.validate.ok", 0]);
  const data = envelope.data as {
    ok?: unknown;
    violations?: unknown;
    runLimits?: { id: string; declared: boolean; owner: string; purpose: string; measurementSource: string; recovery: string; declaration: { field: string } }[];
  };
  expect([data.ok, data.violations]).toEqual([true, []]);
  expect(data.runLimits?.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
    .toEqual([{ id: "implement-round-capacity", declared: true, field: "task_budget" }]);
  expect(data.runLimits?.every((limit) => [limit.owner, limit.purpose, limit.measurementSource, limit.recovery].every((fact) => fact.trim() !== "")))
    .toBe(true);
}

/** Legal writable assignment using the UTF-8 em-dash separator (U+2014, bytes e2 80 94). */
const EM_DASH_ASSIGNMENT = `---
execute_as: architect
delegation: forbidden
task_category: docs
branch_policy: direct on main — hotfix: fix now
task_budget: S — one focused implementer round
---

task body
`;

describe("mstar dispatch validate — built bundle (bun runtime) with non-ASCII separator", () => {
  test("legal UTF-8 em-dash separator → exit 0, no missing-reason / protected violations", () => {
    withAssignment(EM_DASH_ASSIGNMENT, (file) => {
      const result = runBundle(["dispatch", "validate", file]);
      expectOkDispatchEnvelope(result);
      expect(result.stderr).not.toContain("branch-policy-missing-reason");
      expect(result.stderr).not.toContain("dispatch.default-branch.protected");
    });
  });

  test("ASCII -- separator still validates (regression guard)", () => {
    const ascii = EM_DASH_ASSIGNMENT.replace("direct on main — hotfix: fix now", "direct on main -- team hotfix convention");
    withAssignment(ascii, (file) => {
      const result = runBundle(["dispatch", "validate", file]);
      expectOkDispatchEnvelope(result);
    });
  });

  test("legal UTF-8 en-dash separator (U+2013) validates — spec §7.1 matrix column", () => {
    const enDash = EM_DASH_ASSIGNMENT.replace("direct on main — hotfix: fix now", "direct on main – hotfix: fix now");
    withAssignment(enDash, (file) => {
      const result = runBundle(["dispatch", "validate", file]);
      expectOkDispatchEnvelope(result);
    });
  });
});

describe("mstar dispatch validate — fix-hint UTF-8 rendering in the built bundle", () => {
  // plan Step 4(a) requires the fix hint to render `—`
  // (U+2014), not `â` (the bun 1.2.17 misdecode). This is the message-string
  // path guarded by the dist escaper — the regex-parsing path above is fixed
  // by source-level \uXXXX escapes alone, so this assertion is the one that
  // goes red if `escape-dist-literals.ts` is removed from the CLI build.
  test("missing-reason violation keeps the em-dash fix hint in the JSON response", () => {
    const missingReason = EM_DASH_ASSIGNMENT.replace("branch_policy: direct on main — hotfix: fix now", "branch_policy: direct on main");
    withAssignment(missingReason, (file) => {
      const result = runBundle(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toContain('"assignment.field.branch-policy-missing-reason"');
      expect(result.stdout).toContain('append \\"— <reason>\\" after the branch name');
      expect(result.stdout).not.toContain("â");
    });
  });
});

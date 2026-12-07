/**
 * Plan 3 AC2: `mstar issue list` must not initialize the `workflow`,
 * `review-qc` or `lint` engine domains.
 *
 * The shipped CLI is ONE bundled file, so a load hook cannot see the engine
 * modules: `bun build` inlines them. The probe instruments the build instead —
 * each domain entry is prefixed with a marker that records its initialization —
 * and runs the bundled CLI in a fresh process. Domain entries are markers, not
 * a module-absence claim: the bundle contains the code either way, and only the
 * initialization is observed.
 *
 * Build prerequisite: run `bun run --cwd packages/commands build` (and the
 * engine build) first — this package's entry resolves the published package.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { cliEnv, writeFixtureRepoId } from "./harness";

const CLI_ROOT = resolve(import.meta.dir, "..");
const DOMAIN_ENTRY = /packages\/engine\/dist\/domains\/(workflow|review-qc|lint)\/index\.js$/;
const FORBIDDEN = ["workflow", "review-qc", "lint"] as const;

type Run = { exitCode: number | null; stdout: string; stderr: string; marks: readonly string[] };

let scratch: string;
let bundle: string;
let preload: string;
let fixtureRoot: string;

/** Prefix every domain entry with a marker the preload collects on load. */
const domainMarks: Bun.BunPlugin = {
  name: "mstar-domain-marks",
  setup(build) {
    build.onLoad({ filter: DOMAIN_ENTRY }, (args) => {
      const domain = DOMAIN_ENTRY.exec(args.path)![1];
      return {
        contents: `if (globalThis.__mstarMark) globalThis.__mstarMark(${JSON.stringify(domain)});\n${readFileSync(args.path, "utf8")}`,
        loader: "js",
      };
    });
  },
};

async function buildInstrumentedCli(outDir: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(CLI_ROOT, "src/index.ts")],
    target: "node",
    outdir: outDir,
    naming: "cli.mjs",
    plugins: [domainMarks],
  });
  if (!result.success) throw new Error(`instrumented CLI build failed: ${result.logs.map(String).join("\n")}`);
  return join(outDir, "cli.mjs");
}

function runCli(args: readonly string[], cwd: string, trace: string): Run {
  const proc = Bun.spawnSync([process.execPath, "--import", preload, bundle, ...args], {
    cwd,
    env: cliEnv({ MSTAR_DOMAIN_TRACE: trace }),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const marks = trace === "" ? [] : readFileSync(trace, "utf8").split("\n").filter((line) => line.length > 0);
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), marks };
}

/** A real Git main worktree with an initialized, settled harness store. */
async function makeFixtureHarness(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "mstar-lazy-domains-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  // A registered CLI reads the store query-only: settle the just-closed writer first.
  (await openStore({ harnessDir: harness }, "read")).close();
  return root;
}

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), "mstar-lazy-cli-"));
  preload = join(scratch, "mark.mjs");
  writeFileSync(
    preload,
    [
      'import { appendFileSync } from "node:fs";',
      "const seen = new Set();",
      "globalThis.__mstarMark = (label) => {",
      "  if (seen.has(label)) return;",
      "  seen.add(label);",
      '  appendFileSync(process.env.MSTAR_DOMAIN_TRACE, `${label}\\n`, "utf8");',
      "};",
    ].join("\n"),
    "utf8",
  );
  bundle = await buildInstrumentedCli(scratch);
  fixtureRoot = await makeFixtureHarness();
});

afterAll(() => {
  for (const dir of [scratch, fixtureRoot]) {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function tracePath(): string {
  const file = join(scratch, `trace-${Math.random().toString(16).slice(2)}.txt`);
  writeFileSync(file, "", "utf8");
  return file;
}

describe("built CLI domain initialization", () => {
  test("mstar issue list answers ok without initializing workflow, review-qc or lint", () => {
    const trace = tracePath();
    const run = runCli(["issue", "list"], fixtureRoot, trace);
    expect(run.exitCode, `stderr: ${run.stderr}`).toBe(0);
    const envelope = JSON.parse(run.stdout.trim()) as { status: string; code: string; data?: { items?: unknown[] } };
    expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "ok", code: "issue.list.ok" });
    expect(envelope.data?.items).toEqual([]);
    expect(run.marks.filter((mark) => (FORBIDDEN as readonly string[]).includes(mark))).toEqual([]);
  });

  test("the probe records a real domain initialization for a family that needs one", () => {
    // Positive controls: both runs must see the marker, so an uninitialized
    // marker (or a filter that stopped matching) fails here instead of making
    // the isolation assertion vacuous.
    const workflowTrace = tracePath();
    runCli(["plan", "--help"], fixtureRoot, workflowTrace);
    expect(readFileSync(workflowTrace, "utf8")).toContain("workflow\n");

    const qcTrace = tracePath();
    runCli(["roles", "validate"], fixtureRoot, qcTrace);
    const qcMarks = readFileSync(qcTrace, "utf8");
    expect(qcMarks).toContain("lint\n");
    expect(qcMarks).toContain("review-qc\n");
  });

  test("help still publishes every family", () => {
    const run = runCli(["--help"], fixtureRoot, tracePath());
    expect(run.exitCode).toBe(0);
    for (const token of ["issue", "plan", "workflow", "roles", "schema"]) {
      expect(run.stdout).toContain(`\n  ${token}`);
    }
  });
});

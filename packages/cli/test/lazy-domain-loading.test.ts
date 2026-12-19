/**
 * Plan 3 AC2: `mstar issue list` must not initialize the `workflow`,
 * `review-qc` or `lint` engine domains.
 *
 * The shipped CLI is ONE bundled file, so a load hook cannot see the engine
 * modules: `bun build` inlines them. The probe instruments the build instead —
 * every engine dist module that OWNS a domain-only symbol is prefixed with a
 * marker naming that domain and its module path — and runs the bundled CLI in a
 * fresh process. A domain entry (`domains/<domain>/index.js`) may only
 * re-export, so the assertions read the implementation modules too: the marker
 * is provenance from symbol ownership, never a chunk name or hash.
 *
 * Everything this suite writes lives under a test-owned temporary HOME: the
 * fixture checkout, the collaboration store the setup creates, the instrumented
 * bundle and every trace file, and the temporary root is removed afterwards.
 *
 * Build prerequisite: run `bun run --cwd packages/commands build` (and the
 * engine build) first — this package's entry resolves the published package.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { cliEnv, writeFixtureRepoId } from "./harness";

const CLI_ROOT = resolve(import.meta.dir, "..");
const ENGINE_DIST = resolve(CLI_ROOT, "..", "engine", "dist");
const FORBIDDEN = ["workflow", "review-qc", "lint"] as const;

/** The domain-only declarations the engine's own isolation suite already pins
 * (see packages/engine/test/domain-isolation.test.ts): a module that declares
 * one of these carries that domain's implementation, whatever its chunk name. */
const DOMAIN_SYMBOLS: Readonly<Record<(typeof FORBIDDEN)[number], readonly string[]>> = {
  workflow: ["validateCompassFrontmatter", "createExecutionWorkflow", "validateWorkflowSnapshot", "mutateExecutionPlan"],
  "review-qc": ["validateQcReport", "scanSecrets", "scoreBand"],
  lint: ["validateRoleMapping", "findUnclassifiedComments", "lintIterationCompass"],
};

/** see packages/engine/src/kernel/collaboration-store.ts (homedir) — Bun caches
 * its own homedir at start, so the fixture is built by a child that also
 * receives this lane home. */
const laneHome = join(mkdtempSync(join(tmpdir(), "mstar-lazy-home-")), "home");
mkdirSync(laneHome, { recursive: true });

type Run = { exitCode: number | null; stdout: string; stderr: string; marks: readonly string[] };

let scratch: string;
let bundle: string;
let preload: string;
let fixtureRoot: string;
let node: string;

/**
 * see packages/cli/package.json (engines.node) — the published CLI is a Node
 * program, and `bun test`'s own `process.execPath` is Bun, so the runtime is
 * resolved explicitly: `MSTAR_NODE_BINARY` when a lane pins one, else `node`
 * from PATH. A runtime below the declared floor fails here by name instead of
 * testing the bundle under a runtime the package does not ship on.
 */
function resolveNodeBinary(): string {
  const manifest = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf8")) as { engines?: { node?: string } };
  const declared = manifest.engines?.node ?? "";
  const floor = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(declared.trim());
  if (floor === null) {
    throw new Error(`packages/cli/package.json declares an unreadable engines.node (${JSON.stringify(declared)}); state the floor as ">=<major>.<minor>.<patch>"`);
  }
  const binary = process.env.MSTAR_NODE_BINARY ?? "node";
  let reported: string;
  try {
    reported = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error(`the CLI bundle runs on Node ${declared}; "${binary}" could not be executed — install Node ${declared}, or set MSTAR_NODE_BINARY to a Node executable`);
  }
  const actual = /^v(\d+)\.(\d+)\.(\d+)/.exec(reported);
  const seen = actual === null ? [] : [Number(actual[1]), Number(actual[2]), Number(actual[3])];
  const required = [Number(floor[1]), Number(floor[2]), Number(floor[3])];
  const difference = seen.findIndex((value, position) => value !== required[position]);
  const atOrAbove = seen.length === 3 && (difference < 0 || seen[difference]! > required[difference]!);
  if (!atOrAbove) {
    throw new Error(`"${binary}" reports ${reported}, below the declared engines.node ${declared}; run this suite with Node ${declared}, or set MSTAR_NODE_BINARY to a Node ${declared} executable`);
  }
  return binary;
}

function walkJavaScript(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkJavaScript(full, out);
    else if (entry.endsWith(".js")) out.push(full);
  }
  return out;
}

/** see packages/engine/test/domain-isolation.test.ts (findForbiddenSymbolMatches) —
 * the same declaration shape, bundler suffixes included. */
function declares(text: string, symbol: string): boolean {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b(?:(?:async\\s+)?function(?:\\s*\\*\\s*|\\s+)|(?:class|const|let|var)\\s+)${escaped}(?:\\$\\d+|\\d+)?(?![A-Za-z0-9_$])`).test(text);
}

/**
 * see packages/engine/test/domain-isolation.test.ts (WORKFLOW_ONLY_SYMBOLS) — the
 * domains each engine dist module carries, by symbol ownership: a module is
 * marked only when it DECLARES one of that domain's implementation symbols, so
 * the mark follows the implementation wherever the bundler put it — a domain
 * entry that only re-exports carries no mark, and the chunk that holds the code
 * does. Nothing here reads a chunk name or a hash.
 */
function domainOwnership(): Map<string, string[]> {
  const owned = new Map<string, string[]>();
  for (const file of walkJavaScript(ENGINE_DIST)) {
    const text = readFileSync(file, "utf8");
    const labels = FORBIDDEN.filter((domain) => DOMAIN_SYMBOLS[domain].some((symbol) => declares(text, symbol)));
    if (labels.length > 0) owned.set(file, [...labels]);
  }
  return owned;
}

function buildPlugin(owned: Map<string, string[]>): Bun.BunPlugin {
  return {
    name: "mstar-domain-provenance",
    setup(build) {
      build.onLoad({ filter: /packages\/engine\/dist\/.*\.js$/ }, (args) => {
        const labels = owned.get(args.path) ?? [];
        const marks = labels
          .map((domain) => `if (globalThis.__mstarMark) globalThis.__mstarMark(${JSON.stringify(`${domain}\t${relative(ENGINE_DIST, args.path)}`)});`)
          .join("\n");
        return { contents: `${marks}\n${readFileSync(args.path, "utf8")}`, loader: "js" };
      });
    },
  };
}

async function buildInstrumentedCli(outDir: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(CLI_ROOT, "src/index.ts")],
    target: "node",
    outdir: outDir,
    naming: "cli.mjs",
    plugins: [buildPlugin(domainOwnership())],
  });
  if (!result.success) throw new Error(`instrumented CLI build failed: ${result.logs.map(String).join("\n")}`);
  // see packages/engine/src/kernel/core.ts (declaredNodeFloorFrom): the bundle
  // reads the manifest beside it, as the shipped CLI does beside its own entry.
  const manifest = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(join(outDir, "package.json"), JSON.stringify({ name: manifest.name, version: manifest.version, engines: manifest.engines }), "utf8");
  return join(outDir, "cli.mjs");
}

function runCli(args: readonly string[], cwd: string, trace: string): Run {
  const proc = Bun.spawnSync([node, "--import", preload, bundle, ...args], {
    cwd,
    env: cliEnv({ MSTAR_DOMAIN_TRACE: trace, HOME: laneHome }),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const marks = trace === "" ? [] : readFileSync(trace, "utf8").split("\n").filter((line) => line.length > 0);
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), marks };
}

/** see packages/cli/test/lazy-domain-loading.test.ts (runCli) — the mark layout. */
function markDomain(mark: string): string {
  return mark.split("\t")[0] ?? "";
}

/** see packages/cli/test/lazy-domain-loading.test.ts (runCli) — the mark layout. */
function markModule(mark: string): string {
  return mark.split("\t")[1] ?? "";
}

/** see packages/cli/test/lazy-domain-loading.test.ts (runCli) — the mark layout. */
function behindEntryMarks(marks: readonly string[], domain: string): string[] {
  return marks.filter((mark) => markDomain(mark) === domain && !markModule(mark).startsWith(`domains/${domain}/`));
}

/**
 * see packages/engine/src/kernel/collaboration-store.ts (privateStoreAnchor) —
 * the collaboration store lives under the process home, and this test process
 * cached the operator's at start. The fixture is therefore initialized by a
 * child that receives the lane home, the same HOME the probe's CLI child
 * inherits; nothing here reads or writes the operator's home.
 */
function makeFixtureHarness(root: string): string {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  writeFileSync(join(root, "setup.mjs"), setupScript(harness), "utf8");
  const setup = Bun.spawnSync([process.execPath, join(root, "setup.mjs")], {
    cwd: root,
    env: cliEnv({ HOME: laneHome }),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (setup.exitCode !== 0) throw new Error(`fixture setup failed: ${setup.stderr.toString()}`);
  return root;
}

/** see packages/cli/test/command-adapter.test.ts (cliHarness) — the same store settlement. */
function setupScript(harness: string): string {
  const kernel = resolve(CLI_ROOT, "..", "engine", "dist", "kernel", "index.js");
  const application = resolve(CLI_ROOT, "..", "engine", "dist", "application", "index.js");
  return [
    `import { initializeStore, openStore } from ${JSON.stringify(kernel)};`,
    `import { ensureCollaborationAuthority } from ${JSON.stringify(application)};`,
    `const harness = ${JSON.stringify(harness)};`,
    "(await initializeStore({ harnessDir: harness })).close();",
    "await ensureCollaborationAuthority({ harnessDir: harness });",
    // see packages/cli/test/command-adapter.test.ts (cliHarness): a registered CLI reads
    // the store query-only, so settle the just-closed writer first.
    '(await openStore({ harnessDir: harness }, "read")).close();',
  ].join("\n");
}

beforeAll(async () => {
  node = resolveNodeBinary();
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
  fixtureRoot = join(scratch, "checkout");
  mkdirSync(fixtureRoot, { recursive: true });
  makeFixtureHarness(fixtureRoot);
});

afterAll(() => {
  for (const dir of [scratch, resolve(laneHome, "..")]) {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function tracePath(): string {
  const file = join(scratch, `trace-${Math.random().toString(16).slice(2)}.txt`);
  writeFileSync(file, "", "utf8");
  return file;
}

describe("built CLI domain initialization", () => {
  test("the fixture's collaboration store lives under the test-owned HOME", () => {
    expect(existsSync(join(laneHome, ".mstar", "repos"))).toBe(true);
  });

  test("mstar issue list answers ok without initializing workflow, review-qc or lint", () => {
    const trace = tracePath();
    const run = runCli(["issue", "list"], fixtureRoot, trace);
    expect(run.exitCode, `stderr: ${run.stderr}\nstdout: ${run.stdout}`).toBe(0);
    const envelope = JSON.parse(run.stdout.trim()) as { status: string; code: string; data?: { items?: unknown[] } };
    expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "ok", code: "issue.list.ok" });
    expect(envelope.data?.items).toEqual([]);
    expect(run.marks.filter((mark) => (FORBIDDEN as readonly string[]).includes(markDomain(mark)))).toEqual([]);
  });

  test("the probe records the modules that hold each domain's implementation", () => {
    // see packages/commands/src/lazy.ts (commandFamilyLoaders): a family that
    // executes must record its domain's implementation, so an uninitialized
    // marker (or an ownership scan that stopped matching) fails here instead of
    // making the isolation assertion vacuous. The workflow domain's code sits
    // behind its re-exporting entry, which is the facade case this pins.
    const workflowTrace = tracePath();
    runCli(["plan", "--help"], fixtureRoot, workflowTrace);
    const workflowMarks = readFileSync(workflowTrace, "utf8").split("\n").filter((line) => line.length > 0);
    expect(behindEntryMarks(workflowMarks, "workflow").length).toBeGreaterThan(0);

    const qcTrace = tracePath();
    runCli(["roles", "validate"], fixtureRoot, qcTrace);
    const qcMarks = readFileSync(qcTrace, "utf8").split("\n").filter((line) => line.length > 0);
    expect(qcMarks.filter((mark) => markDomain(mark) === "lint").length).toBeGreaterThan(0);
    expect(qcMarks.filter((mark) => markDomain(mark) === "review-qc").length).toBeGreaterThan(0);
  });

  test("a forbidden domain reached indirectly through the application surface is observed", () => {
    // see packages/commands/src/families/iteration.ts (iteration.planboard): the
    // family imports the application surface and no domain entry, so the
    // workflow implementation is recorded only if the probe follows that path.
    const trace = tracePath();
    const run = runCli(["iteration", "planboard"], fixtureRoot, trace);
    expect(run.exitCode, `stderr: ${run.stderr}`).toBe(0);
    const envelope = JSON.parse(run.stdout.trim()) as { status: string; code: string };
    expect({ status: envelope.status, code: envelope.code }).toEqual({ status: "ok", code: "planboard.ok" });
    const workflowMarks = run.marks.filter((mark) => markDomain(mark) === "workflow");
    expect(workflowMarks.some((mark) => markModule(mark).startsWith("application/"))).toBe(true);
    expect(behindEntryMarks(run.marks, "workflow").length).toBeGreaterThan(0);
  });

  test("help still publishes every family", () => {
    const run = runCli(["--help"], fixtureRoot, tracePath());
    expect(run.exitCode).toBe(0);
    for (const token of ["issue", "plan", "workflow", "roles", "schema"]) {
      expect(run.stdout).toContain(`\n  ${token}`);
    }
  });
});

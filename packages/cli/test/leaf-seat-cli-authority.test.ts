import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cliEnv } from "./harness";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_BUNDLE = join(REPO_ROOT, "packages/cli/dist/mstar-harness.js");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
const LEAF_MARKERS = ["MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT"] as const;
const TEST_TIMEOUT_MS = 30_000;

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Sandbox = Readonly<{ repo: string; home: string; harness: string }>;

type Envelope = {
  status: string;
  code: string;
  exitCode: number;
  message?: string;
  recovery?: string;
  details?: { recovery?: string };
};

function createSandbox(prefix: string): Sandbox {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(base);
  const repo = join(base, "repo");
  const home = join(base, "home");
  const harness = join(base, "harness");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(harness, { recursive: true });
  return { repo, home, harness };
}

function runCli(
  sandbox: Sandbox,
  args: string[],
  extraEnv?: Record<string, string>,
): { exitCode: number; envelope: Envelope } {
  const proc = spawnSync(NODE_BIN, [CLI_BUNDLE, ...args], {
    cwd: sandbox.repo,
    env: cliEnv({ HOME: sandbox.home, USERPROFILE: sandbox.home, ...extraEnv }),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20_000,
  });
  const stdout = proc.stdout ?? "";
  const stderr = proc.stderr ?? "";
  let envelope: Envelope | undefined;
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) envelope = parsed as Envelope;
  } catch {
    envelope = undefined;
  }
  expect(envelope, `expected a JSON envelope on stdout: ${stdout}\nstderr: ${stderr}`).toBeDefined();
  return { exitCode: proc.status ?? 1, envelope: envelope! };
}

function recoveryText(envelope: Envelope): string {
  return envelope.details?.recovery ?? envelope.recovery ?? "";
}

function initRun(sandbox: Sandbox, id: string): void {
  const { exitCode, envelope } = runCli(sandbox, ["run", "init", "--id", id, "--base", "abc123", "--harness", sandbox.harness]);
  expect({ exitCode, code: envelope.code }, `run init failed: ${envelope.message ?? ""}`).toEqual({ exitCode: 0, code: "run.init.ok" });
}

describe("leaf-seat CLI authority", () => {
  for (const marker of LEAF_MARKERS) {
    test(`${marker}=1 refuses verify.resolve-memo, verify.unlock-tests, and run.archive`, () => {
      const sandbox = createSandbox("mstar-leaf-seat-cli-");
      initRun(sandbox, "run-leaf");
      const invocations = [
        {
          name: "verify.resolve-memo",
          args: ["verify", "resolve-memo", "--run", "run-leaf", "--memo", "memo-001", "--disposition", "fixed-and-reverified", "--harness", sandbox.harness],
          code: "verify.leaf-seat-forbidden",
          recovery: "mstar verify resolve-memo --run <id> --plan <plan-id> --memo <memo-id> --disposition fixed-and-reverified --recovery-attempt <attempt-id>",
        },
        {
          name: "verify.unlock-tests",
          args: ["verify", "unlock-tests", "--paths", "tests/locked.test.ts", "--reason", "contract expanded", "--harness", sandbox.harness],
          code: "verify.leaf-seat-forbidden",
          recovery: 'mstar verify unlock-tests --paths <path> --reason "<why>"',
        },
        {
          name: "run.archive",
          args: ["run", "archive", "--run", "run-leaf", "--outcome", "completed", "--reason", "fixture close", "--harness", sandbox.harness],
          code: "run.leaf-seat-forbidden",
          recovery: "mstar run archive --run <id> --outcome <outcome> --reason <text>",
        },
      ];
      for (const invocation of invocations) {
        const { exitCode, envelope } = runCli(sandbox, invocation.args, { [marker]: "1" });
        expect({ name: invocation.name, exitCode }, `${invocation.name} ${marker}`).toEqual({ name: invocation.name, exitCode: 1 });
        expect(envelope).toMatchObject({ status: "refused", code: invocation.code, exitCode: 1 });
        expect(envelope.message ?? "").toContain("Leaf-seat sessions cannot");
        expect(recoveryText(envelope)).toContain(invocation.recovery);
        expect(recoveryText(envelope)).toContain("coordinator/PM session");
      }
    }, TEST_TIMEOUT_MS);
  }

  test("without a leaf-seat marker the same invocations are not refused for leaf-seat reasons", () => {
    const sandbox = createSandbox("mstar-leaf-seat-control-");
    initRun(sandbox, "run-control");
    const invocations = [
      { args: ["verify", "resolve-memo", "--run", "run-verify", "--memo", "memo-001", "--disposition", "fixed-and-reverified", "--harness", sandbox.harness], code: "verify.leaf-seat-forbidden" },
      { args: ["verify", "unlock-tests", "--paths", "tests/locked.test.ts", "--reason", "contract expanded", "--harness", sandbox.harness], code: "verify.leaf-seat-forbidden" },
      { args: ["run", "archive", "--run", "run-control", "--outcome", "completed", "--reason", "fixture close", "--harness", sandbox.harness], code: "run.leaf-seat-forbidden" },
    ];
    for (const { args, code } of invocations) {
      const { envelope } = runCli(sandbox, args);
      expect(envelope.code, `${args.slice(0, 2).join(" ")} must not be refused for leaf-seat reasons`).not.toBe(code);
      expect(envelope.code).not.toContain("leaf-seat");
      expect(envelope.message ?? "").not.toContain("Leaf-seat sessions cannot");
    }
  }, TEST_TIMEOUT_MS);
});

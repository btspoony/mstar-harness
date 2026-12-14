/**
 * Offline refusal/recovery drivers for the six delivery-check refusal codes
 * outside the original deterministic input set. Each driver builds an isolated
 * Git checkout under the matrix scratch directory, reaches the real violation
 * through `deliveryTreeCheck` / `deliveryTreeCheckWithPlatform`, clears the
 * external trigger before returning, and proves the corrected check passes.
 * No live network or stored-row SQL is used.
 *
 * The self-check runs the table directly:
 * `bun scripts/fixtures/refusal-recovery/delivery.ts`.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  deliveryTreeCheck,
  deliveryTreeCheckWithPlatform,
  type DeliveryTreeInput,
} from "../../../packages/engine/src/domains/workflow/delivery-check.js";
import type { GateResult } from "../../../packages/engine/src/kernel/core.js";

type Envelope = {
  status: string;
  code: string;
  message?: string;
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

type Observation = Readonly<{
  carrier: Envelope;
  seen: boolean;
  facts: Record<string, string>;
  cleared: () => boolean | Promise<boolean>;
  env?: Record<string, string>;
}>;

type FixtureState = Readonly<{
  root: string;
  harness: string;
  context: unknown;
  scratch: string;
  workflowId: string;
}>;

type Driver = (state: FixtureState) => Promise<Observation>;

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/src/index.ts");
const GIT_ENV = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" };
const SCRUBBED = ["MSTAR_HARNESS_DIR", "MSTAR_CONTROL_ROOT", "MSTAR_EXECUTION_IDENTITY", "DSH_SESSION_ID", "SDD_DIR",
  "MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT", "MSTAR_HOST_SESSION_ID", "MSTAR_RUN_ORIGIN"];

/** see docs/specs/architecture/agent-navigation.md — Temporary checkout parents preserved by a failed cleanup, reclaimed on exit. */
const PRESERVED_TEMPS = new Set<string>();
process.once("exit", () => {
  for (const path of PRESERVED_TEMPS) rmSync(path, { recursive: true, force: true });
  PRESERVED_TEMPS.clear();
});

function gitEnv(home: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || SCRUBBED.includes(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    TZ: process.env.TZ ?? "UTC",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    ...GIT_ENV,
  };
}

function git(cwd: string, args: readonly string[], env: Record<string, string>): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function repoFixture(state: FixtureState, label: string): { base: string; repo: string; home: string; env: Record<string, string> } {
  const base = realpathSync(mkdtempSync(join(state.scratch, `${label}-`)));
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const env = gitEnv(home);
  const repo = join(base, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"], env);
  git(repo, ["config", "user.name", "Delivery Fixture"], env);
  git(repo, ["config", "user.email", "delivery-fixture@example.invalid"], env);
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, ["add", "-A"], env);
  git(repo, ["commit", "-q", "-m", "base"], env);
  return { base, repo, home, env };
}

function worktreeCount(repo: string, env: Record<string, string>): number {
  return git(repo, ["worktree", "list", "--porcelain"], env).split("\n").filter((line) => line.startsWith("worktree ")).length;
}

function fakeGit(base: string, env: Record<string, string>, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8", env }).trim();
  const wrapper = join(base, "fake-git");
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

function carrierFor(gate: GateResult, preferred?: string): Envelope {
  const violation = gate.violations.find((one) => one.code === preferred) ?? gate.violations[0];
  return {
    status: gate.ok ? "ok" : "refused",
    code: violation?.code ?? (gate.ok ? "worktree.verify.ok" : "worktree.delivery.failed"),
    ...(violation === undefined ? {} : { message: violation.message }),
    details: { violations: [...gate.violations] },
    data: { ok: gate.ok, violations: [...gate.violations] },
  };
}

function hasViolation(gate: GateResult, code: string): boolean {
  return gate.violations.some((one) => one.code === code);
}

function correctedInput(repo: string): DeliveryTreeInput {
  return { repo, head: "HEAD", testCommand: "exit 0" };
}

function commonFacts(repo: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "<json>": JSON.stringify(correctedInput(repo)),
    "<repo-root>": repo,
    ...extra,
  };
}

function cliVerifyStatus(repo: string, env: Record<string, string>, json: string): string {
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, "worktree", "verify", "--delivery-check", json], {
      cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env,
    });
    return (JSON.parse(stdout) as Envelope).status;
  } catch (error) {
    const failed = error as { stdout?: string };
    if (failed.stdout === undefined || failed.stdout.trim() === "") return "failed";
    try {
      return (JSON.parse(failed.stdout) as Envelope).status;
    } catch {
      return "failed";
    }
  }
}

function cleanupPreserved(repo: string, checkout: string, env: Record<string, string>): void {
  const temp = dirname(checkout);
  try {
    try { git(repo, ["worktree", "unlock", checkout], env); } catch {}
    git(repo, ["worktree", "remove", "--force", checkout], env);
  } catch {}
  rmSync(temp, { recursive: true, force: true });
  PRESERVED_TEMPS.delete(temp);
}

/** see docs/specs/architecture/agent-navigation.md — Aborted before the final command starts; rerunning un-aborted clears the refusal. */
async function cancelledDriver(state: FixtureState): Promise<Observation> {
  const { repo, env } = repoFixture(state, "cancelled");
  const marker = join(dirname(repo), "ran");
  const controller = new AbortController();
  controller.abort();
  const input = { repo, head: "HEAD", testCommand: `touch ${JSON.stringify(marker)}` };
  const gate = await deliveryTreeCheck(input, { signal: controller.signal });
  const seen = hasViolation(gate, "worktree.delivery.cancelled")
    && !existsSync(marker)
    && worktreeCount(repo, env) === 1;
  const json = JSON.stringify(correctedInput(repo));
  return {
    carrier: carrierFor(gate, "worktree.delivery.cancelled"),
    seen,
    facts: commonFacts(repo),
    cleared: () => cliVerifyStatus(repo, env, json) === "ok",
  };
}

/** see docs/specs/architecture/agent-navigation.md —
 * The command fails and its checkout cannot be removed. The refused result keeps
 * the red command failure next to the cleanup failure; the preserved checkout is
 * the terminal fact proven before this driver frees it for the rerun.
 */
async function cleanupFailedDriver(state: FixtureState): Promise<Observation> {
  const { base, repo, env } = repoFixture(state, "cleanup-failed");
  const gitPath = fakeGit(base, env, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
  const input = { repo, head: "HEAD", testCommand: "exit 1" };
  const gate = await deliveryTreeCheck(input, { gitPath });
  const cleanup = gate.violations.find((one) => one.code === "worktree.delivery.cleanup-failed");
  const checkout = /temporary checkout (\S+) still exists/.exec(cleanup?.message ?? "")?.[1] ?? "";
  const preserved = checkout !== "" && existsSync(checkout);
  if (preserved) PRESERVED_TEMPS.add(dirname(checkout));
  const seen = hasViolation(gate, "worktree.delivery.cleanup-failed")
    && hasViolation(gate, "worktree.delivery.failed")
    && preserved;
  if (preserved) cleanupPreserved(repo, checkout, env);
  const json = JSON.stringify(correctedInput(repo));
  return {
    carrier: carrierFor(gate, "worktree.delivery.cleanup-failed"),
    seen: seen && !existsSync(checkout),
    facts: commonFacts(repo, {
      "<path>": checkout,
      "<worktree-path>": checkout,
      "<terminal-fact>": "preserved temporary checkout",
    }),
    cleared: () => cliVerifyStatus(repo, env, json) === "ok",
  };
}

/** see docs/specs/architecture/agent-navigation.md — A blocked worktree add leaves no registration and no remove attempt; real Git clears it. */
async function checkoutFailedDriver(state: FixtureState): Promise<Observation> {
  const { base, repo, env } = repoFixture(state, "checkout-failed");
  const marker = join(base, "remove-called");
  const gitPath = fakeGit(base, env, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: add rejected" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
  const gate = await deliveryTreeCheck(correctedInput(repo), { gitPath });
  const seen = hasViolation(gate, "worktree.delivery.checkout-failed")
    && !existsSync(marker)
    && worktreeCount(repo, env) === 1;
  const json = JSON.stringify(correctedInput(repo));
  return {
    carrier: carrierFor(gate, "worktree.delivery.checkout-failed"),
    seen,
    facts: commonFacts(repo),
    cleared: () => cliVerifyStatus(repo, env, json) === "ok",
  };
}

/** see docs/specs/architecture/agent-navigation.md — A Git that cannot report its local environment refuses before creating a checkout. */
async function envUnresolvedDriver(state: FixtureState): Promise<Observation> {
  const { base, repo, env } = repoFixture(state, "env-unresolved");
  const gitPath = fakeGit(base, env, `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then exit 0; fi`);
  const gate = await deliveryTreeCheck(correctedInput(repo), { gitPath });
  const seen = hasViolation(gate, "worktree.delivery.env-unresolved")
    && worktreeCount(repo, env) === 1;
  const json = JSON.stringify(correctedInput(repo));
  return {
    carrier: carrierFor(gate, "worktree.delivery.env-unresolved"),
    seen,
    facts: commonFacts(repo),
    cleared: () => cliVerifyStatus(repo, env, json) === "ok",
  };
}

/** see docs/specs/architecture/agent-navigation.md — The platform capability gate refuses before creating any checkout. */
async function platformUnsupportedDriver(state: FixtureState): Promise<Observation> {
  const { repo, env } = repoFixture(state, "platform-unsupported");
  const gate = await deliveryTreeCheckWithPlatform(correctedInput(repo), {}, "win32");
  const seen = hasViolation(gate, "worktree.delivery.platform-unsupported")
    && worktreeCount(repo, env) === 1;
  return {
    carrier: carrierFor(gate, "worktree.delivery.platform-unsupported"),
    seen,
    facts: commonFacts(repo, {
      "<terminal-fact>": "win32 platform cannot prove process-tree cleanup",
    }),
    // Guidance-only terminal: the capability condition still holds and stays refused. see docs/specs/architecture/agent-navigation.md
    cleared: async () => {
      const recheck = await deliveryTreeCheckWithPlatform(correctedInput(repo), {}, "win32");
      return hasViolation(recheck, "worktree.delivery.platform-unsupported")
        && worktreeCount(repo, env) === 1;
    },
  };
}

/** see docs/specs/architecture/agent-navigation.md — An invalid timeout refuses before creating any checkout; a valid timeout clears it. */
async function optionsInvalidDriver(state: FixtureState): Promise<Observation> {
  const { repo, env } = repoFixture(state, "options-invalid");
  const gate = await deliveryTreeCheck(correctedInput(repo), { timeoutMs: 0 });
  const seen = hasViolation(gate, "worktree.delivery.options-invalid")
    && worktreeCount(repo, env) === 1;
  const json = JSON.stringify(correctedInput(repo));
  return {
    carrier: carrierFor(gate, "worktree.delivery.options-invalid"),
    seen,
    facts: commonFacts(repo),
    cleared: () => cliVerifyStatus(repo, env, json) === "ok",
  };
}

export function deliveryGuardDrivers(): Readonly<Record<string, Readonly<Record<string, Driver>>>> {
  return {
    "worktree.delivery.cancelled": { running: cancelledDriver },
    "worktree.delivery.cleanup-failed": { running: cleanupFailedDriver },
    "worktree.delivery.checkout-failed": { running: checkoutFailedDriver },
    "worktree.delivery.env-unresolved": { running: envUnresolvedDriver },
    "worktree.delivery.platform-unsupported": { running: platformUnsupportedDriver },
    "worktree.delivery.options-invalid": { running: optionsInvalidDriver },
  };
}

async function selfCheck(): Promise<number> {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "mstar-delivery-fixture-")));
  const root = join(scratch, "root");
  const work = join(scratch, "work");
  mkdirSync(root, { recursive: true });
  mkdirSync(work, { recursive: true });
  const state: FixtureState = { root, harness: join(root, ".mstar"), context: {}, scratch: work, workflowId: "wf" };
  const drivers = deliveryGuardDrivers();
  let failed = 0;
  try {
    for (const [code, byState] of Object.entries(drivers)) {
      try {
        const observed = await byState.running!(state);
        if (!observed.seen) {
          console.log(`FAIL ${code}: carrier ${observed.carrier.status} ${observed.carrier.code}`);
          failed += 1;
          continue;
        }
        if (typeof observed.facts["<json>"] !== "string" || observed.facts["<json>"] === "") {
          console.log(`FAIL ${code}: missing <json> fact`);
          failed += 1;
          continue;
        }
        const cleared = await observed.cleared();
        console.log(`${cleared ? "OK  " : "FAIL"} ${code} (carrier ${observed.carrier.code}, cleared=${String(cleared)})`);
        if (!cleared) failed += 1;
      } catch (error) {
        console.log(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`);
        failed += 1;
      }
    }
    // A red final command with its cleanup successful still reports the command failure. see docs/specs/architecture/agent-navigation.md
    const { repo, env } = repoFixture(state, "red-command");
    const red = await deliveryTreeCheck({ repo, head: "HEAD", testCommand: "exit 1" });
    const redPreserved = red.violations.map((one) => one.code).join(",") === "worktree.delivery.failed"
      && worktreeCount(repo, env) === 1;
    console.log(`${redPreserved ? "OK  " : "FAIL"} red command failure preserved after successful cleanup`);
    if (!redPreserved) failed += 1;
  } finally {
    for (const path of PRESERVED_TEMPS) rmSync(path, { recursive: true, force: true });
    PRESERVED_TEMPS.clear();
    rmSync(scratch, { recursive: true, force: true });
  }
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await selfCheck());

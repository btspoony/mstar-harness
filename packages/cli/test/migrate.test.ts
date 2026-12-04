/**
 * CLI `mstar migrate` — the RETIRED verb.
 *
 * The v1-to-v2 file-staging writer is gone. `migrate` is now a mutation-free
 * refusal that names the supported replacement (`mstar store upgrade
 * --operator <name>`), so the CLI surface stays discoverable instead of
 * dropping the verb silently.
 *
 * The v1 fixture is the ENGINE's committed snapshot fixture
 * (`packages/engine/test/fixtures/migrate-real/` — the repo's single v1
 * fixture; CLI tests must not fork a second one).
 */
import { execFileSync } from "node:child_process";
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { validateStatusV2 } from "@mstar-harness/engine";
import { runCli as spawnCli, type RunResult } from "./harness";

/**
 * CLI `mstar migrate` — the RETIRED verb.
 *
 * The v1-to-v2 file-staging writer is gone. `migrate` is now a mutation-free
 * refusal that names the supported replacement (`mstar store init
 * --discard-legacy`), so the CLI surface stays discoverable instead of
 * dropping the verb silently.
 *
 * The v1 fixture is the ENGINE's committed snapshot fixture
 * (`packages/engine/test/fixtures/migrate-real/` — the repo's single v1
 * fixture; CLI tests must not fork a second one).
 */

/** Reuse the engine's committed v1 snapshot fixture (single v1 source). */
const V1_FIXTURE = join(import.meta.dir, "..", "..", "engine", "test", "fixtures", "migrate-real");

function runCli(args: string[], opts: { cwd?: string } = {}): RunResult {
  return spawnCli(args, opts);
}

function fixtureTree(): string {
  const root = mkdtempSync(join(tmpdir(), "migrate-cli-fixture-"));
  cpSync(V1_FIXTURE, root, { recursive: true });
  identifyFixture(root);
  return root;
}

function identifyFixture(root: string): void {
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${fixtureSequence++}\n`);
}

let fixtureSequence = 0;

interface CliEnvelope {
  version: number;
  command: string;
  status: string;
  code: string;
  exitCode: number;
  message?: string;
  recovery?: string;
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

function envelopeOf(result: RunResult, status?: string, code?: string): CliEnvelope {
  const envelope = JSON.parse(result.stdout) as CliEnvelope;
  expect(envelope.version).toBe(1);
  expect(envelope.command).toBe("migrate");
  expect(envelope.exitCode).toBe(result.exitCode);
  if (status !== undefined) expect(envelope.status).toBe(status);
  if (code !== undefined) expect(envelope.code).toBe(code);
  return envelope;
}

/** The one discard-legacy recipe a retired file-era refusal must name. */
function discardRecipe(message: string): string {
  const start = message.indexOf("mstar store init --discard-legacy --harness ");
  if (start < 0) throw new Error(`missing discard-legacy recipe in recovery message: ${message}`);
  const end = message.indexOf("`", start);
  if (end <= start) throw new Error(`missing complete discard-legacy recipe in recovery message: ${message}`);
  return message.slice(start, end);
}

describe("mstar migrate — retired verb", () => {
  test("a v1 tree is refused without mutation", () => {
    const root = fixtureTree();
    try {
      const result = runCli(["migrate", "--path", root]);
      expect(result.exitCode).toBe(1);
      const envelope = envelopeOf(result, "refused", "migrate.verb-retired");
      expect(discardRecipe(envelope.message!)).toContain(root);
      expect(existsSync(join(root, "archived", "status.v1.json"))).toBe(false);
      expect(existsSync(join(root, "workflows"))).toBe(false);
      expect(existsSync(join(root, "store.db"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses the same way with no path and keeps the verb discoverable", () => {
    const root = fixtureTree();
    try {
      const result = runCli(["migrate"], { cwd: root });
      expect(result.exitCode).toBe(1);
      envelopeOf(result, "refused", "migrate.verb-retired");
      const help = runCli(["migrate", "--help"], { cwd: root });
      expect(help.exitCode).toBe(0);
      expect(`${help.stdout}${help.stderr}`).toContain("migrate");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a bare execution-only tree publishes a fresh collaboration lane and retires its own inputs", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-exec-only-home-"));
    try {
      // The v1 fixture holds execution-era inputs only: no project register and
      // no iterations README, so nothing collaboration-bearing can be lost.
      const beforeRefs = execFileSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: root, encoding: "utf8" });
      const beforeBranch = execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" });
      const init = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(init.exitCode, init.stdout).toBe(0);
      const envelope = JSON.parse(init.stdout) as {
        command: string;
        status: string;
        data: {
          authorityState: string;
          collaboration: { state: string };
          discardedInputs: Array<{ kind: string; from: string; to: string; sha256: string }>;
        };
      };
      expect(envelope).toMatchObject({ command: "store.init", status: "ok" });
      expect(envelope.data.authorityState).toBe("active");
      expect(envelope.data.collaboration.state).toBe("active");
      expect(envelope.data.discardedInputs.map((row) => row.kind)).toEqual(["status"]);
      for (const row of envelope.data.discardedInputs) {
        expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(existsSync(row.from)).toBe(false);
        expect(existsSync(row.to)).toBe(true);
      }
      expect(existsSync(join(root, "status.json"))).toBe(false);
      expect(existsSync(join(root, "store.db"))).toBe(true);
      // Git is preserved: the discard creates no commit and moves no ref.
      expect(execFileSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: root, encoding: "utf8" })).toBe(beforeRefs);
      expect(execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" })).toBe(beforeBranch);
      expect(execFileSync("git", ["rev-list", "--all", "--count"], { cwd: root, encoding: "utf8" }).trim()).toBe("0");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a collaboration-bearing legacy tree still refuses the discard without the register migration", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-collab-bearing-home-"));
    try {
      // A project register is collaboration-bearing: those rows are never
      // discarded, so the register-migration precondition stands.
      const registerPath = join(root, "projects", "_default", "residuals.json");
      mkdirSync(dirname(registerPath), { recursive: true });
      writeFileSync(registerPath, JSON.stringify({ entries: {} }));

      const init = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(init.exitCode).toBe(1);
      const envelope = JSON.parse(init.stdout) as {
        command: string;
        status: string;
        code: string;
        details?: { reason?: string };
      };
      expect(envelope).toMatchObject({ command: "store.init", status: "refused", code: "store.upgrade-state-changed" });
      expect(envelope.details?.reason).toBe("discard-legacy-not-applicable");

      // The ladder's own first write step refuses here too: the register import
      // applies to a STAGED collaboration authority, and a bare tree has none.
      const manifestPath = join(root, "manifest.json");
      const preview = runCli(["store", "migrate", "--harness", root, "--out", manifestPath], { cwd: root, env: { HOME: home } });
      expect(preview.exitCode, preview.stdout).toBe(0);
      const apply = runCli(["store", "migrate", "--harness", root, "--apply", "--manifest", manifestPath], { cwd: root, env: { HOME: home } });
      expect(apply.exitCode).toBe(1);
      expect(JSON.parse(apply.stdout)).toMatchObject({ command: "store.migrate", status: "refused", code: "collaboration.not-initialized" });

      // Nothing collaboration-bearing was discarded, moved or initialized.
      expect(existsSync(registerPath)).toBe(true);
      expect(existsSync(join(root, "status.json"))).toBe(true);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, "retired-legacy"))).toBe(false);

      // Both producers state the two-case rule: execution-only history is
      // retired directly, and collaboration-bearing inputs name the ladder.
      const migrateRefusal = envelopeOf(runCli(["migrate", "--path", root]), "refused", "migrate.verb-retired");
      const validation = validateStatusV2(join(root, "status.json"));
      const migrationRequired = validation.violations.find((entry) => entry.code === "status.migration-required");
      expect(migrationRequired).toBeDefined();
      for (const text of [migrateRefusal.message ?? "", `${migrationRequired!.message} ${migrationRequired!.recovery ?? ""}`]) {
        expect(text.toLowerCase()).toContain("execution-only");
        expect(text).toContain("mstar store migrate");
        expect(text).toContain("mstar store init --discard-legacy");
        expect(text.toLowerCase()).toContain("project register");
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
});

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
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  test("the retirement and engine status refusals name the SAME discard-legacy recipe and write nothing", () => {
    const root = fixtureTree();
    try {
      const refusal = runCli(["migrate", "--path", root]);
      expect(refusal.exitCode).toBe(1);
      const envelope = envelopeOf(refusal, "refused", "migrate.verb-retired");
      const recipe = discardRecipe(envelope.message!);

      // The engine's own v1 status refusal must name the same supported route:
      // execution state is discarded, never imported.
      const statusPath = join(root, "status.json");
      const statusBytes = readFileSync(statusPath);
      const validation = validateStatusV2(statusPath);
      expect(validation.ok).toBe(false);
      const migrationRequired = validation.violations.find((entry) => entry.code === "status.migration-required");
      expect(migrationRequired).toBeDefined();
      expect(discardRecipe(migrationRequired!.message)).toBe(recipe);

      // Neither refusal imported or created anything on the tree.
      expect(readFileSync(statusPath)).toEqual(statusBytes);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, "workflows"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

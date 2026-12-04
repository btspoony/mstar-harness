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

  test("both refusals state the register-migration precondition, and the bare tree has no one-shot route", () => {
    const root = fixtureTree();
    try {
      const statusPath = join(root, "status.json");
      const statusBytes = readFileSync(statusPath);

      const migrateRefusal = envelopeOf(runCli(["migrate", "--path", root]), "refused", "migrate.verb-retired");
      const validation = validateStatusV2(statusPath);
      expect(validation.ok).toBe(false);
      const migrationRequired = validation.violations.find((entry) => entry.code === "status.migration-required");
      expect(migrationRequired).toBeDefined();

      // Both producers state the same ordering: the reviewed register migration
      // publishes the collaboration lane BEFORE --discard-legacy can retire the
      // file-era inputs. No producer promises a one-shot replacement.
      for (const text of [migrateRefusal.message ?? "", `${migrationRequired!.message} ${migrationRequired!.recovery ?? ""}`]) {
        const ladder = text.indexOf("mstar store migrate");
        const activate = text.indexOf("mstar store activate");
        const discard = text.indexOf("mstar store init --discard-legacy");
        expect(ladder).toBeGreaterThan(-1);
        expect(activate).toBeGreaterThan(ladder);
        expect(discard).toBeGreaterThan(activate);
      }

      // Executable precondition: the register import applies to a STAGED
      // collaboration authority, and a bare execution-only tree has none, so
      // `store migrate --apply` is the ladder's first refusal here.
      const manifestPath = join(root, "manifest.json");
      const preview = runCli(["store", "migrate", "--harness", root, "--out", manifestPath]);
      expect(preview.exitCode, preview.stdout).toBe(0);
      const apply = runCli(["store", "migrate", "--harness", root, "--apply", "--manifest", manifestPath]);
      expect(apply.exitCode).toBe(1);
      expect(JSON.parse(apply.stdout)).toMatchObject({ command: "store.migrate", status: "refused", code: "collaboration.not-initialized" });

      // And --discard-legacy refuses while no ACTIVE collaboration lane with a
      // recorded register activation exists: it never implies it works alone.
      const discard = runCli(["store", "init", "--discard-legacy", "--harness", root]);
      expect(discard.exitCode).toBe(1);
      const discardEnvelope = JSON.parse(discard.stdout) as { command: string; status: string; code: string; message: string };
      expect(discardEnvelope).toMatchObject({ command: "store.init", status: "refused", code: "store.upgrade-state-changed" });
      expect(discardEnvelope.message).toMatch(/collaboration lane|activation/i);

      // Nothing imported, created or moved on the tree.
      expect(readFileSync(statusPath)).toEqual(statusBytes);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, "workflows"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

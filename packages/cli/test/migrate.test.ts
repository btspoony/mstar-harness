/**
 * CLI `mstar migrate` — the RETIRED verb.
 *
 * The v1-to-v2 file-staging writer is gone. `migrate` is now a mutation-free
 * refusal that names the supported replacement (fresh-store initialization and,
 * for collaboration-bearing inputs, the reviewed register migration), so the CLI
 * surface stays discoverable instead of dropping the verb silently.
 *
 * The v1 fixture is the ENGINE's committed snapshot fixture
 * (`packages/engine/test/fixtures/migrate-real/` — the repo's single v1
 * fixture; CLI tests must not fork a second one).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ACTIVATION_PROTOCOL_VERSION } from "@mstar-harness/engine/kernel";
import { validateStatusV2 } from "@mstar-harness/engine/workflow";
import { runCli as spawnCli, type RunResult } from "./harness";

/** Reuse the engine's committed v1 snapshot fixture (single v1 source). */
const V1_FIXTURE = join(import.meta.dir, "..", "..", "engine", "test", "fixtures", "migrate-real");

function runCli(args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): RunResult {
  return spawnCli(args, opts);
}

/** Every collaboration lane under one isolated HOME (the initializer stores them
 * outside the checkout). see packages/engine/src/kernel/collaboration-identity.ts */
function laneDbsUnder(home: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "collaboration.db") found.push(full);
    }
  };
  walk(home);
  return found;
}

function laneStoreId(dbPath: string): string {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return String((db.prepare("select store_id from collaboration_meta where id = 1").get() as { store_id?: unknown }).store_id);
  } finally {
    db.close();
  }
}

function stagedMarkerOf(storePath: string): string | null {
  const db = new DatabaseSync(storePath, { readOnly: true });
  try {
    const row = db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get() as
      | { authority_state?: unknown; legacy_input_retirement?: unknown }
      | undefined;
    return `${String(row?.authority_state)}:${row?.legacy_input_retirement === null || row?.legacy_input_retirement === undefined ? "none" : String(row.legacy_input_retirement)}`;
  } finally {
    db.close();
  }
}

function writeFileAt(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** A register-bearing v1 tree: the reviewed register migration's input shape. see packages/engine/src/application/store-migrate.ts */
function registerBearingTree(): string {
  const root = fixtureTree();
  writeFileAt(
    join(root, "projects", "_default", "residuals.json"),
    JSON.stringify({
      entries: {
        "plan-alpha": [{
          id: "R1", title: "Legacy finding", severity: "high", impact: "it broke", acceptance: "fixed",
          source: "qc1.md", scope: "plan", decision: "defer", owner: "pm", target: "next-iteration",
          tracking: "issue", source_plan: "plan-1", registered_at: "2026-09-01",
        }],
      },
    }),
  );
  writeFileAt(
    join(root, "iterations", "README.md"),
    "# Iterations\n\n| Iteration | Path | Description | Status |\n|-----------|------|-------------|--------|\n" +
      "| `iter-one` | `iter-one/` | First iteration | `active` |\n",
  );
  writeFileAt(join(root, "iterations", "iter-one", "delivery-compass.md"), "# iter-one compass\n");
  return root;
}

/** The operator stop evidence the reviewed activation requires. see packages/engine/src/application/store-activation.ts */
function attestationDocument(): string {
  return JSON.stringify({
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-12-04T04:00:00Z",
    operator: { actor: "fix-operator", authorizationRef: "fixture-authorization" },
    consumers: [{
      entryId: "coordinator-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
      runtime: "node", runtimeVersion: "26.0.0", version: "0.0.0-synthetic", current: true, disposition: "reloaded",
    }],
    stoppedSessions: [],
  });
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

describe("mstar migrate — retired verb", () => {
  test("a v1 tree is refused without mutation", () => {
    const root = fixtureTree();
    try {
      const result = runCli(["migrate", "--path", root]);
      expect(result.exitCode).toBe(1);
      const envelope = envelopeOf(result, "refused", "migrate.verb-retired");
      // The discard is a structured Next step bound to the selected root; the
      // human Recovery prose points at those steps instead of restating them.
      // see packages/commands/src/families/coordination-checks.ts
      const structured = JSON.parse(result.stdout) as { next?: string[][]; details?: { recovery?: string } };
      const discardStep = structured.next!.find((argv) => argv.includes("--discard-legacy"));
      expect(discardStep).toBeDefined();
      expect(discardStep![discardStep!.indexOf("--harness") + 1]).toBe(root);
      expect(structured.details?.recovery ?? "").not.toContain("mstar store init");
      expect(envelope.message).toContain(root);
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
      // The isolated HOME is the only place the fresh lane was published. see packages/engine/src/kernel/collaboration-identity.ts
      expect(laneDbsUnder(home)).toHaveLength(1);
      expect(laneDbsUnder(root)).toEqual([]);
      // Git is preserved: the discard creates no commit and moves no ref. see packages/engine/src/kernel/git-probe.ts
      expect(execFileSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: root, encoding: "utf8" })).toBe(beforeRefs);
      expect(execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" })).toBe(beforeBranch);
      expect(execFileSync("git", ["rev-list", "--all", "--count"], { cwd: root, encoding: "utf8" }).trim()).toBe("0");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an execution-only tree whose ACTIVE lane an upgrade already published retires without a register activation", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-upgraded-lane-home-"));
    try {
      const upgrade = runCli(["store", "upgrade", "--harness", root, "--operator", "fix-operator"], { cwd: root, env: { HOME: home } });
      expect(upgrade.exitCode, upgrade.stdout).toBe(0);
      const lanes = laneDbsUnder(home);
      expect(lanes).toHaveLength(1);
      const laneId = laneStoreId(lanes[0]!);

      const init = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(init.exitCode, init.stdout).toBe(0);
      const envelope = JSON.parse(init.stdout) as { data: { authorityState: string } };
      expect(envelope.data.authorityState).toBe("active");
      // The existing lane is reused, never replaced or re-published. see packages/engine/src/application/store-activation.ts
      expect(laneDbsUnder(home)).toHaveLength(1);
      expect(laneStoreId(lanes[0]!)).toBe(laneId);
      expect(existsSync(join(root, "store.db"))).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a collaboration-bearing tree refuses the discard, and the reviewed register migration then makes it succeed", () => {
    const root = registerBearingTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-collab-bearing-home-"));
    try {
      const refused = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(refused.exitCode).toBe(1);
      const refusedEnvelope = JSON.parse(refused.stdout) as {
        command: string;
        status: string;
        code: string;
        details?: { reason?: string };
      };
      expect(refusedEnvelope).toMatchObject({ command: "store.init", status: "refused", code: "store.upgrade-state-changed" });
      expect(refusedEnvelope.details?.reason).toBe("discard-legacy-not-applicable");
      // Nothing collaboration-bearing was discarded, moved or initialized. see packages/engine/src/application/store-migrate.ts
      expect(existsSync(join(root, "projects", "_default", "residuals.json"))).toBe(true);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, "retired-legacy"))).toBe(false);
      expect(laneDbsUnder(home)).toEqual([]);

      // Capture the producer diagnostics while the v1 file still exists: the
      // discard below moves it. see packages/engine/src/domains/workflow/status.ts
      const migrateRefusal = envelopeOf(runCli(["migrate", "--path", root]), "refused", "migrate.verb-retired");
      const validation = validateStatusV2(join(root, "status.json"));
      const migrationRequired = validation.violations.find((entry) => entry.code === "status.migration-required");
      expect(migrationRequired).toBeDefined();

      // The reviewed ladder: preview, apply (which creates the staged target on a
      // bare tree), activate, then the same discard. see packages/engine/src/application/store-migrate.ts
      const manifestPath = join(root, "manifest.json");
      const preview = runCli(["store", "migrate", "--harness", root, "--out", manifestPath], { cwd: root, env: { HOME: home } });
      expect(preview.exitCode, preview.stdout).toBe(0);
      const previewEnvelope = JSON.parse(preview.stdout) as { data: { blocksApply: boolean; mappings: number } };
      expect(previewEnvelope.data.blocksApply).toBe(false);
      expect(previewEnvelope.data.mappings).toBeGreaterThan(0);

      const apply = runCli(["store", "migrate", "--harness", root, "--apply", "--manifest", manifestPath], { cwd: root, env: { HOME: home } });
      expect(apply.exitCode, apply.stdout).toBe(0);
      expect(laneDbsUnder(home)).toHaveLength(1);

      const attestationPath = join(root, "attestation.json");
      writeFileSync(attestationPath, attestationDocument());
      const activate = runCli([
        "store", "activate", "--harness", root, "--manifest", manifestPath,
        "--operator", "fix-operator", "--attestation", attestationPath,
      ], { cwd: root, env: { HOME: home } });
      expect(activate.exitCode, activate.stdout).toBe(0);

      const retired = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(retired.exitCode, retired.stdout).toBe(0);
      const retiredEnvelope = JSON.parse(retired.stdout) as {
        data: { authorityState: string; discardedInputs: Array<{ kind: string }> };
      };
      expect(retiredEnvelope.data.authorityState).toBe("active");
      expect(retiredEnvelope.data.discardedInputs.map((row) => row.kind).sort()).toEqual([
        "iteration-index", "project-register", "status",
      ]);
      expect(existsSync(join(root, "store.db"))).toBe(true);

      // Both producers state the two-case rule and name the apply step of the ladder. see packages/engine/src/domains/workflow/status.ts
      for (const text of [migrateRefusal.message ?? "", `${migrationRequired!.message} ${migrationRequired!.recovery ?? ""}`]) {
        expect(text.toLowerCase()).toContain("execution-only");
        expect(text).toContain("--apply --manifest");
        expect(text).toMatch(/store activate .*--manifest/);
        expect(text).toContain("store init --discard-legacy");
        expect(text.toLowerCase()).toContain("project register");
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the retired refusal targets the explicitly selected root on every advertised step", () => {
    const a = fixtureTree();
    const b = fixtureTree();
    const spacedParent = mkdtempSync(join(tmpdir(), "migrate-cli-two-root-"));
    const spaced = join(spacedParent, "root with space");
    cpSync(V1_FIXTURE, spaced, { recursive: true });
    identifyFixture(spaced);
    try {
      for (const [root, other] of [[a, b], [b, a], [spaced, a]] as const) {
        const result = runCli(["migrate", "--path", root]);
        const envelope = envelopeOf(result, "refused", "migrate.verb-retired");
        const structured = JSON.parse(result.stdout) as { next?: string[][] };
        expect(structured.next).toHaveLength(4);
        for (const argv of structured.next!) {
          const index = argv.indexOf("--harness");
          expect(index).toBeGreaterThan(-1);
          expect(argv[index + 1]).toBe(root);
        }
        // The message renders the same steps shell-quoted for the selected root. see packages/commands/src/envelope.ts
        expect(envelope.message).toContain(root);
        expect(envelope.message).not.toContain(other);
        if (root === spaced) expect(envelope.message).toContain(`'${spaced}'`);

        // The engine's v1 status diagnostic carries the same selected root on
        // every step (migrate/apply/activate/discard).
        // see packages/engine/src/domains/workflow/status.ts
        const statusViolation = validateStatusV2(join(root, "status.json")).violations.find(
          (entry) => entry.code === "status.migration-required",
        );
        expect(statusViolation?.message).toContain(`--harness '${root}'`);
        expect(statusViolation?.message).not.toContain(other);
        expect(String(statusViolation?.fix ?? "")).toContain(`--harness '${root}'`);

        // The recovery points at those steps and prints no command without the
        // selected harness: at most the first statically provable migrate step.
        // see packages/commands/src/families/coordination-checks.ts
        const recovery = (structured as { details?: { recovery?: string } }).details?.recovery ?? "";
        expect(recovery).toContain("mstar store migrate --harness ");
        expect(recovery).toContain("follow the remaining Next steps");
        expect(recovery.match(/\bmstar\b/g) ?? []).toHaveLength(1);
        for (const unbound of ["mstar store migrate --apply", "mstar store activate ", "mstar store init "]) {
          expect(recovery).not.toContain(unbound);
        }
        const recoveryLine = envelope.message.slice(
          envelope.message.indexOf("Recovery:"),
          envelope.message.indexOf("Next:"),
        );
        expect(recoveryLine).toContain("mstar store migrate --harness ");
        expect(recoveryLine.match(/\bmstar\b/g) ?? []).toHaveLength(1);
        for (const unbound of ["mstar store migrate --apply", "mstar store activate ", "mstar store init "]) {
          expect(recoveryLine).not.toContain(unbound);
        }
      }
    } finally {
      rmSync(spacedParent, { recursive: true, force: true });
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });

  test("an unreadable or directory legacy input refuses before any lane exists", () => {
    const root = mkdtempSync(join(tmpdir(), "migrate-cli-preflight-"));
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-preflight-home-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
      writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-preflight-${process.pid}\n`);
      writeFileSync(join(root, "status.json"), JSON.stringify({ version: 1, updated_at: "2026-08-19", plans: [] }));
      // A DIRECTORY where the snapshot file must be: enumerable, unreadable as input. see packages/commands/src/families/store.ts
      mkdirSync(join(root, "workflows", "wf-legacy", "snapshot.json"), { recursive: true });

      const refused = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(refused.exitCode).toBe(1);
      const envelope = JSON.parse(refused.stdout) as { status: string; code: string; details?: { reason?: string } };
      expect(envelope).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
      expect(envelope.details?.reason).toBe("discard-legacy-preflight-failed");
      // The preflight runs BEFORE the lane: nothing was published or created. see packages/commands/src/families/store.ts
      expect(laneDbsUnder(home)).toEqual([]);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, "status.json"))).toBe(true);
      expect(existsSync(join(root, "workflows", "wf-legacy", "snapshot.json"))).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a bootstrap interrupted after its last input moved resumes from the staged ledger", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-last-move-home-"));
    try {
      // First attempt: the retirement directory cannot be created, so the
      // command publishes the lane and the staged store, then stops before any
      // move. That is the anchor this fixture continues from.
      // see packages/engine/src/application/store-activation.ts
      writeFileSync(join(root, "retired-legacy"), "not a directory");
      const failed = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(failed.exitCode).toBe(1);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("staged:started");
      const lanes = laneDbsUnder(home);
      expect(lanes).toHaveLength(1);

      // Advance the fixture to the crash window the review names: the lane and
      // the staged anchor exist, the LAST (only) input has moved, and the file
      // set is empty. Only the staged ledger remembers the bootstrap.
      // see packages/engine/src/kernel/store-db.ts
      rmSync(join(root, "retired-legacy"), { force: true });
      const original = join(root, "status.json");
      const bytes = readFileSync(original);
      const laneDb = new DatabaseSync(lanes[0]!, { readOnly: true });
      let laneEpoch = 0;
      try {
        const row = laneDb.prepare("select authority_epoch from collaboration_meta where id = 1").get() as { authority_epoch?: number };
        laneEpoch = Number(row.authority_epoch);
      } finally {
        laneDb.close();
      }
      const archived = join(root, "retired-legacy", String(laneEpoch), "status.json");
      mkdirSync(dirname(archived), { recursive: true });
      renameSync(original, archived);
      const store = new DatabaseSync(join(root, "store.db"));
      try {
        // The failed attempt already recorded this input's ledger row; finish
        // exactly the move it would have performed. see packages/engine/src/kernel/store-db.ts
        const updated = store.prepare(
          "update legacy_input_retirement set to_path = ?, sha256 = ?, state = 'moved', moved_at = ? where from_path = ?",
        ).run(archived, createHash("sha256").update(bytes).digest("hex"), "2026-12-04T00:00:00.000Z", original);
        expect(Number(updated.changes)).toBe(1);
      } finally {
        store.close();
      }
      expect(existsSync(original)).toBe(false);

      const retried = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(retried.exitCode, retried.stdout).toBe(0);
      const envelope = JSON.parse(retried.stdout) as { data: { authorityState: string; discardedInputs: Array<{ kind: string }> } };
      expect(envelope.data.authorityState).toBe("active");
      expect(envelope.data.discardedInputs.map((row) => row.kind)).toEqual(["status"]);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("active:complete");
      expect(laneDbsUnder(home)).toHaveLength(1);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("a retry retires a newly appearing execution-era input before activation", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-new-input-home-"));
    try {
      writeFileSync(join(root, "retired-legacy"), "not a directory");
      const failed = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(failed.exitCode).toBe(1);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("staged:started");

      // Simulate the interrupted attempt's last move, then let a NEW workflow
      // snapshot appear before the retry. The retry must retire it too.
      // see packages/engine/src/application/store-activation.ts
      rmSync(join(root, "retired-legacy"), { force: true });
      const original = join(root, "status.json");
      const bytes = readFileSync(original);
      const lanes = laneDbsUnder(home);
      expect(lanes).toHaveLength(1);
      const laneDb = new DatabaseSync(lanes[0]!, { readOnly: true });
      let laneEpoch = 0;
      try {
        const row = laneDb.prepare("select authority_epoch from collaboration_meta where id = 1").get() as { authority_epoch?: number };
        laneEpoch = Number(row.authority_epoch);
      } finally {
        laneDb.close();
      }
      const archived = join(root, "retired-legacy", String(laneEpoch), "status.json");
      mkdirSync(dirname(archived), { recursive: true });
      renameSync(original, archived);
      const store = new DatabaseSync(join(root, "store.db"));
      try {
        store.prepare(
          "update legacy_input_retirement set to_path = ?, sha256 = ?, state = 'moved', moved_at = ? where from_path = ?",
        ).run(archived, createHash("sha256").update(bytes).digest("hex"), "2026-12-04T00:00:00.000Z", original);
      } finally {
        store.close();
      }
      const lateSnapshot = join(root, "workflows", "wf-late", "snapshot.json");
      mkdirSync(dirname(lateSnapshot), { recursive: true });
      writeFileSync(lateSnapshot, JSON.stringify({ schema_version: 1, id: "wf-late" }));

      const retried = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(retried.exitCode, retried.stdout).toBe(0);
      const envelope = JSON.parse(retried.stdout) as { data: { authorityState: string; discardedInputs: Array<{ kind: string }> } };
      expect(envelope.data.authorityState).toBe("active");
      expect(envelope.data.discardedInputs.map((row) => row.kind).sort()).toEqual(["status", "workflow-snapshot"]);
      expect(existsSync(lateSnapshot)).toBe(false);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("active:complete");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("an interrupted execution-only retirement keeps its staged store and resumes on retry", () => {
    const root = fixtureTree();
    const home = mkdtempSync(join(tmpdir(), "migrate-cli-retry-home-"));
    try {
      // A regular file where the retirement directory must be created makes the
      // move fail after the fresh lane was published. see packages/engine/src/application/store-activation.ts
      writeFileSync(join(root, "retired-legacy"), "not a directory");

      const failed = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(failed.exitCode).toBe(1);
      expect(laneDbsUnder(home)).toHaveLength(1);
      // The staged store plus its started marker are the retry anchor. see packages/engine/src/kernel/store-db.ts
      expect(existsSync(join(root, "store.db"))).toBe(true);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("staged:started");
      expect(existsSync(join(root, "status.json"))).toBe(true);

      rmSync(join(root, "retired-legacy"), { force: true });
      const retried = runCli(["store", "init", "--discard-legacy", "--harness", root], { cwd: root, env: { HOME: home } });
      expect(retried.exitCode, retried.stdout).toBe(0);
      const envelope = JSON.parse(retried.stdout) as { data: { authorityState: string; discardedInputs: unknown[] } };
      expect(envelope.data.authorityState).toBe("active");
      expect(envelope.data.discardedInputs).toHaveLength(1);
      expect(existsSync(join(root, "status.json"))).toBe(false);
      expect(laneDbsUnder(home)).toHaveLength(1);
      expect(stagedMarkerOf(join(root, "store.db"))).toBe("active:complete");
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
});

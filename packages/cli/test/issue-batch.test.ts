/**
 * CLI `mstar issue batch` — a refusal's JSON envelope carries the failing
 * item's index/op/issueId, the diagnostic contract the engine decorates.
 *
 * Runs the real CLI entry as a subprocess (`runCli`); the assertion is on the
 * serialized envelope, not on a family-internal return value.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureCollaborationAuthority, initializeStore } from "@mstar-harness/engine";
import { runCli, writeFixtureRepoId } from "./harness";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function makeHarness(): Promise<{ root: string; harness: string }> {
  const root = mkdtempSync(join(tmpdir(), "mstar-issue-batch-cli-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  await initializeStore({ harnessDir: harness }).then((handle) => handle.close());
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, harness };
}

const capture = {
  projectId: "proj-a",
  title: "Unscoped finding",
  kind: "bug",
  severity: "high",
  impact: "users see a failure",
  acceptance: "failure no longer reproduces",
  sourceIdentity: "qc/review.md",
  rootCauseKey: "missing-null-check",
  acceptanceKey: "null-guard-present",
  occurrenceKey: "batch-cli-1",
  sourceKind: "qc",
  location: "packages/engine/src/store-db.ts:10",
  observedBehavior: "throws on empty path",
  evidence: ["stack: TypeError"],
  discoveredAt: "2026-09-18T10:00:00.000Z",
};

describe("mstar issue batch CLI", () => {
  test("a semantic refusal names the failing item in the JSON envelope", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const manifest = join(root, "batch.json");
    writeFileSync(
      manifest,
      `${JSON.stringify(
        {
          version: 1,
          operations: [
            { op: "add", capture },
            { op: "triage", id: "I-999999", triage: { reason: "missing issue" }, expect: 1 },
          ],
        },
        null,
        2,
      )}\n`,
    );

    const refused = runCli(["issue", "batch", "--file", manifest, "--actor", "project-manager", "--harness", harness], {
      cwd: root,
      env: { MSTAR_CLI_ENTRY: undefined },
    });

    expect(refused.exitCode).toBe(1);
    expect(JSON.parse(refused.stdout) as Record<string, unknown>).toMatchObject({
      status: "refused",
      code: "issue.not-found",
      details: { index: 1, op: "triage", issueId: "I-999999" },
    });
  });

  // A structurally invalid manifest is refused by the engine, so it is a domain
  // refusal (exit 1) that reports every failure; exit 2 is adapter usage only.
  test("an invalid manifest exits 1 with one details.errors entry per failure", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const manifest = join(root, "batch.json");
    writeFileSync(manifest, `${JSON.stringify({ version: 1, operations: [{ op: "delete", id: "I-000001" }] })}\n`);

    const refused = runCli(["issue", "batch", "--file", manifest, "--actor", "project-manager", "--harness", harness], {
      cwd: root,
      env: { MSTAR_CLI_ENTRY: undefined },
    });

    expect(refused.exitCode).toBe(1);
    expect(JSON.parse(refused.stdout) as Record<string, unknown>).toMatchObject({
      status: "refused",
      code: "issue.invalid-payload",
      details: {
        errors: [
          expect.objectContaining({ index: 0, op: "delete", path: "operations[0].op", code: "issue.invalid-payload" }),
        ],
      },
    });
  });
});

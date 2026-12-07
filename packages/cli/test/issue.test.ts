/**
 * CLI `mstar issue` — subprocess tests against the built bundle (plan C4).
 *
 * Exercises Bun shebang launch and explicit Node invocation. Does not test
 * field forwarding or source strings.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { writeFixtureRepoId } from "./harness";

const CLI_ROOT = resolve(import.meta.dir, "..");
const BUNDLE = join(CLI_ROOT, "dist/mstar-harness.js");
const NODE_BIN = process.env.NODE_BIN ?? "node";
// The declared Node floor, read from the engine manifest at runtime: no test
// pins the floor value, and package.json stays the sole version authority.
type EngineManifest = { engines?: { node?: string } };
const engineManifest = JSON.parse(
  readFileSync(resolve(CLI_ROOT, "..", "engine", "package.json"), "utf8"),
) as EngineManifest;
const declaredNodeFloor = (engineManifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
const belowFloorNodeVersion = `${Number.parseInt(declaredNodeFloor.split(".")[0]!, 10) - 1}.0.0`;


interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  argv: string[];
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function cliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === "MSTAR_HARNESS_DIR" || key === "MSTAR_CONTROL_ROOT" || key === "SDD_DIR") continue;
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function runBundle(launcher: "shebang" | "node", args: string[], cwd: string, extra: { nodeArgs?: string[] } = {}): RunResult {
  const argv = launcher === "node" ? [NODE_BIN, ...(extra.nodeArgs ?? []), BUNDLE, ...args] : [BUNDLE, ...args];
  const proc = spawnSync(argv[0]!, argv.slice(1), {
    cwd,
    env: cliEnv(),
    encoding: "utf8",
  });
  return { exitCode: proc.status, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "", argv };
}

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

// see packages/commands/src/families/issue.ts (refusal recovery): the first `mstar` invocation is the repair this test executes.
function advertisedInvocation(recovery: string): string[] {
  const start = recovery.indexOf("mstar ");
  if (start < 0) throw new Error(`recovery names no mstar invocation: ${recovery}`);
  const rest = recovery.slice(start);
  const end = recovery[start - 1] === "`" ? rest.indexOf("`") : rest.search(/[;.]\s/);
  const argv = (end < 0 ? rest : rest.slice(0, end)).trim().split(/\s+/)
    .map((token) => token.replace(/`/g, "").replace(/[,.;]+$/, ""));
  if (argv.some((token) => /^<.*>$/.test(token))) throw new Error(`recovery advertises an unbound placeholder: ${recovery}`);
  return argv.slice(1);
}

function capturePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    projectId: "proj-a",
    title: "Unscoped finding",
    kind: "bug",
    severity: "high",
    impact: "users see a failure",
    acceptance: "failure no longer reproduces",
    sourceIdentity: "qc/review.md",
    rootCauseKey: "missing-null-check",
    acceptanceKey: "null-guard-present",
    occurrenceKey: "run-1",
    sourceKind: "qc",
    location: "packages/engine/src/store-db.ts:10",
    observedBehavior: "throws on empty path",
    evidence: ["stack: TypeError"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
    ...overrides,
  };
}

async function makeHarness(): Promise<{ root: string; harness: string }> {
  const root = mkdtempSync(join(tmpdir(), "mstar-issue-cli-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  await initializeStore({ harnessDir: harness }).then((h) => h.close());
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, harness };
}

describe("mstar issue CLI bundle", () => {
  test("the built bundle carries the Node shebang", () => {
    expect(existsSync(BUNDLE)).toBe(true);
    chmodSync(BUNDLE, 0o755);
    expect(readFileSync(BUNDLE, "utf8").startsWith("#!/usr/bin/env node")).toBe(true);
  });

  test("schema output discloses required and conditional issue payload fields", () => {
    const schema = runBundle("shebang", ["schema", "CaptureInput"], process.cwd());
    expect(schema.exitCode).toBe(0);
    const parsed = jsonOf(schema).data as { type: string; fields: Array<{ name: string; required: boolean; type: string }> };
    expect(parsed.type).toBe("CaptureInput");
    expect(parsed.fields).toContainEqual(expect.objectContaining({ name: "projectId", required: true, type: "string" }));
    const closureSchema = runBundle("shebang", ["schema", "ClosureEvidence"], process.cwd());
    expect(closureSchema.exitCode).toBe(0);
    const closurePayload = jsonOf(closureSchema).data as {
      fields: Array<{ name: string; required: boolean; requiredWhen?: string[] }>;
    };
    const closureFields = closurePayload.fields;
    expect(closureFields.find((field) => field.name === "references")).toMatchObject({
      required: false,
      requiredWhen: ["resolved", "obsolete"],
      minItems: 1,
      atLeastOneNonblank: true,
    });
    expect(closureFields.find((field) => field.name === "canonicalIssueId")).toMatchObject({
      required: false,
      requiredWhen: ["duplicate", "superseded"],
    });
    expect(closureFields.find((field) => field.name === "scope")).toMatchObject({
      required: false,
      requiredWhen: ["waived"],
    });
    expect(closureFields.find((field) => field.name === "alignmentRef")).toMatchObject({
      required: false,
      requiredWhen: ["resolved", "waived"],
    });
    const reopenSchema = runBundle("shebang", ["schema", "IssueReopen"], process.cwd());
    expect(reopenSchema.exitCode).toBe(0);
    expect((jsonOf(reopenSchema).data as { fields: Array<{ name: string; required: boolean; nonblankWhenPresent?: boolean }> }).fields)
      .toContainEqual(expect.objectContaining({ name: "reason", required: true, nonblankWhenPresent: true }));
    const commandSchema = runBundle("shebang", ["schema", "--command", "issue.reopen"], process.cwd());
    expect(commandSchema.exitCode).toBe(0);
    const descriptor = (jsonOf(commandSchema).data as { descriptor: { requirements: Array<Record<string, unknown>> } }).descriptor;
    expect(descriptor.requirements).toContainEqual(expect.objectContaining({
      name: "expect",
      tokenKind: "revision",
    }));
    const reopenHelp = runBundle("shebang", ["issue", "reopen", "--help"], process.cwd());
    expect(`${reopenHelp.stdout}${reopenHelp.stderr}`).toContain("Exact current issue revision from `mstar issue");
  });


  test("reopen is terminal-only, CAS guarded, and preserves the prior closure note", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const captureFile = join(root, "capture.json");
    writeJson(captureFile, capturePayload());
    const added = runBundle("node", [
      "issue", "add", "--file", captureFile, "--operation-id", "reopen-seed",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(added.exitCode).toBe(0);
    const created = jsonOf(added).data as { issueId: string; revision: number };

    const closeFile = join(root, "close.json");
    writeJson(closeFile, {
      reason: "acceptance verified",
      references: ["qa/reopen-run.md"],
      alignmentRef: "QA gate: Approve",
    });
    const closed = runBundle("node", [
      "issue", "close", "--id", created.issueId, "--disposition", "resolved", "--file", closeFile,
      "--expect", String(created.revision), "--operation-id", "reopen-close",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(closed.exitCode).toBe(0);
    const closeReceipt = jsonOf(closed).data as { revision: number };

    const reopenFile = join(root, "reopen.json");
    writeJson(reopenFile, { reason: "new evidence requires investigation" });
    const args = [
      "issue", "reopen", "--id", created.issueId, "--file", reopenFile,
      "--expect", String(closeReceipt.revision), "--operation-id", "reopen-once",
      "--actor", "project-manager", "--harness", harness,
    ];
    const reopened = runBundle("node", args, root);
    expect(reopened.exitCode).toBe(0);
    expect(jsonOf(reopened).data).toMatchObject({ issueId: created.issueId, revision: closeReceipt.revision + 1, created: false });
    const replay = runBundle("node", args, root);
    expect(replay.exitCode).toBe(0);
    expect(jsonOf(replay).data).toEqual(jsonOf(reopened).data);

    const operationConflict = runBundle("node", [
      "issue", "reopen", "--id", created.issueId,
      "--payload", JSON.stringify({ reason: "different request on reserved key" }),
      "--expect", String(closeReceipt.revision), "--operation-id", "reopen-once",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(operationConflict.exitCode).toBe(1);
    expect(jsonOf(operationConflict)).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    const conflictRecovery = (jsonOf(operationConflict).details as { recovery?: string } | undefined)?.recovery ?? "";
    expect(conflictRecovery).toContain("--operation-id");

    const closeIdConflict = runBundle("node", [
      "issue", "reopen", "--id", created.issueId,
      "--payload", JSON.stringify({ reason: "different command reserved the id" }),
      "--expect", String(closeReceipt.revision), "--operation-id", "reopen-close",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(closeIdConflict.exitCode).toBe(1);
    expect(jsonOf(closeIdConflict)).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    const closeIdRecovery = (jsonOf(closeIdConflict).details as { recovery?: string } | undefined)?.recovery ?? "";
    expect(closeIdRecovery).toContain("--operation-id");

    const shown = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect(shown.exitCode).toBe(0);
    const detail = jsonOf(shown).data as {
      disposition: string; closedAt: string | null; closureNote: string; revision: number;
      transitions: Array<{ fromDisposition: string; toDisposition: string; reason: string }>;
    };
    expect(detail).toMatchObject({
      disposition: "open",
      closedAt: null,
      closureNote: "acceptance verified",
      revision: closeReceipt.revision + 1,
    });
    expect(detail.transitions).toHaveLength(2);
    expect(detail.transitions[1]).toMatchObject({
      fromDisposition: "resolved",
      toDisposition: "open",
      reason: "new evidence requires investigation",
    });

    const openRefusal = runBundle("node", [
      "issue", "reopen", "--id", created.issueId, "--payload", JSON.stringify({ reason: "duplicate attempt" }),
      "--expect", String(detail.revision), "--operation-id", "reopen-open",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(openRefusal.exitCode).toBe(1);
    expect(jsonOf(openRefusal)).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    const openDetails = jsonOf(openRefusal).details as { helpRoute?: string; recovery?: string };
    expect(openDetails.helpRoute).toBe("mstar issue reopen --help");
    const openRepair = runBundle("node", [...advertisedInvocation(openDetails.recovery ?? ""), "--harness", harness], root);
    expect(openRepair.exitCode, openRepair.stdout).toBe(0);

    const stale = runBundle("node", [
      "issue", "reopen", "--id", created.issueId, "--payload", JSON.stringify({ reason: "stale attempt" }),
      "--expect", String(closeReceipt.revision), "--operation-id", "reopen-stale",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(stale.exitCode).toBe(1);
    expect(jsonOf(stale)).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    const staleRepair = runBundle("node", [
      ...advertisedInvocation((jsonOf(stale).details as { recovery?: string } | undefined)?.recovery ?? ""), "--harness", harness,
    ], root);
    expect(staleRepair.exitCode, staleRepair.stdout).toBe(0);
    const finalShow = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect((jsonOf(finalShow).data as { revision: number }).revision).toBe(detail.revision);
  });
  // The budget covers ~11 bundle spawns; the default 5s bound kills the case
  // on a loaded CI shard (reproduced at 5.08s under CPU contention) — same
  // reason the reopen case above declares 30s.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  test("obsolete closes a removed subject end to end: show, list, export, reopen", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const captureFile = join(root, "obsolete-capture.json");
    writeJson(captureFile, capturePayload({ occurrenceKey: "obsolete-run", rootCauseKey: "obsolete-cause" }));
    const added = runBundle("node", [
      "issue", "add", "--file", captureFile, "--operation-id", "obsolete-seed",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(added.exitCode).toBe(0);
    const created = jsonOf(added).data as { issueId: string; revision: number };

    // Removing the subject is not a fix: a missing reference is refused, and the
    // refusal names the exact command that satisfies it.
    const noEvidenceFile = join(root, "obsolete-empty.json");
    writeJson(noEvidenceFile, { reason: "subject removed" });
    const refused = runBundle("node", [
      "issue", "close", "--id", created.issueId, "--disposition", "obsolete", "--file", noEvidenceFile,
      "--expect", String(created.revision), "--operation-id", "obsolete-missing-evidence",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(refused.exitCode).toBe(1);
    expect(jsonOf(refused)).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    const refusedDetails = jsonOf(refused).details as { errors?: Array<{ path?: string }>; disposition?: string };
    expect(refusedDetails.errors?.map((entry) => entry.path)).toContain("references");
    expect(refusedDetails.disposition).toBe("obsolete");

    const closeFile = join(root, "obsolete-close.json");
    writeJson(closeFile, {
      reason: "subject removed from the tree",
      references: ["commit abc1234 deletes packages/engine/src/gone.ts"],
    });
    const closed = runBundle("node", [
      "issue", "close", "--id", created.issueId, "--disposition", "obsolete", "--file", closeFile,
      "--expect", String(created.revision), "--operation-id", "obsolete-close",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(closed.exitCode).toBe(0);
    const closeReceipt = jsonOf(closed).data as { revision: number };

    // The disposition and its evidence are rendered verbatim.
    const shown = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    const detail = jsonOf(shown).data as {
      disposition: string; closureNote: string;
      transitions: Array<{ toDisposition: string; evidence: { references: string[] } }>;
    };
    expect(detail.disposition).toBe("obsolete");
    expect(detail.closureNote).toBe("subject removed from the tree");
    expect(detail.transitions[0]).toMatchObject({ toDisposition: "obsolete" });
    expect(detail.transitions[0]?.evidence.references).toEqual(["commit abc1234 deletes packages/engine/src/gone.ts"]);

    // `list --disposition obsolete` answers it; `resolved` does not claim it.
    const listed = runBundle("node", ["issue", "list", "--disposition", "obsolete", "--harness", harness], root);
    expect(jsonOf(listed).data).toMatchObject({ items: [expect.objectContaining({ id: created.issueId, disposition: "obsolete" })] });
    const resolvedList = runBundle("node", ["issue", "list", "--disposition", "resolved", "--harness", harness], root);
    expect((jsonOf(resolvedList).data as { items: unknown[] }).items).toEqual([]);
    const exported = runBundle("node", ["issue", "export", "--id", created.issueId, "--harness", harness], root);
    expect((jsonOf(exported).data as { disposition: string }).disposition).toBe("obsolete");

    // Reopen stays available.
    const reopenFile = join(root, "obsolete-reopen.json");
    writeJson(reopenFile, { reason: "the subject returned" });
    const reopened = runBundle("node", [
      "issue", "reopen", "--id", created.issueId, "--file", reopenFile,
      "--expect", String(closeReceipt.revision), "--operation-id", "obsolete-reopen",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(reopened.exitCode).toBe(0);
    const afterReopen = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect((jsonOf(afterReopen).data as { disposition: string }).disposition).toBe("open");
  });

  test("unknown schema type is a usage refusal that names the rejected selector", () => {
    const result = runBundle("shebang", ["schema", "HandofffEvidence"], process.cwd());
    expect(result.exitCode).toBe(2);
    const response = jsonOf(result);
    expect(response.status).toBe("usage");
    expect(response.details).toMatchObject({ selectors: ["type"] });
  });

  // The case spawns the built bundle seven times; the default 5s bound fails
  // under loaded shard contention without an assertion or product failure.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  test("link creates a relation against an existing issue at the reviewed revision", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const firstFile = join(root, "issue.json");
    writeJson(firstFile, capturePayload());
    const created = runBundle("shebang", [
      "issue", "add", "--file", firstFile, "--operation-id", "link-setup-1", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(created.exitCode).toBe(0);
    expect((jsonOf(created).data as { issueId?: string }).issueId).toBe("I-000001");

    const secondFile = join(root, "second-issue.json");
    writeJson(secondFile, capturePayload({ rootCauseKey: "second-finding", occurrenceKey: "run-2" }));
    const second = runBundle("shebang", [
      "issue", "add", "--file", secondFile, "--operation-id", "link-setup-2", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(second.exitCode).toBe(0);
    expect((jsonOf(second).data as { issueId?: string }).issueId).toBe("I-000002");

    const shown = runBundle("shebang", ["issue", "show", "--id", "I-000001", "--harness", harness], root);
    expect(shown.exitCode).toBe(0);
    const expectedRevision = String((jsonOf(shown).data as { revision: number }).revision);
    const file = join(root, "link.json");
    writeJson(file, { relation: "related", issueId: "I-000002" });
    const result = runBundle("shebang", [
      "issue", "link", "--id", "I-000001", "--file", file, "--expect", expectedRevision,
      "--operation-id", "link-related", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(result.exitCode).toBe(0);
    expect(jsonOf(result).status).toBe("ok");
    expect(jsonOf(result).data).toMatchObject({ revision: Number(expectedRevision) + 1 });
    const stale = runBundle("shebang", [
      "issue", "link", "--id", "I-000001", "--file", file, "--expect", expectedRevision,
      "--operation-id", "link-stale-revision", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(stale.exitCode).toBe(1);
    expect(jsonOf(stale)).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    const staleRepair = runBundle("node", [
      ...advertisedInvocation((jsonOf(stale).details as { recovery?: string } | undefined)?.recovery ?? ""), "--harness", harness,
    ], root);
    expect(staleRepair.exitCode, staleRepair.stdout).toBe(0);
    const replay = runBundle("shebang", [
      "issue", "link", "--id", "I-000001", "--file", file, "--expect", expectedRevision,
      "--operation-id", "link-related", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(replay.exitCode).toBe(0);
    expect(jsonOf(replay).data).toEqual(jsonOf(result).data);
    const afterStale = runBundle("shebang", ["issue", "show", "--id", "I-000001", "--harness", harness], root);
    expect(afterStale.exitCode).toBe(0);
    expect(jsonOf(afterStale).data).toMatchObject({ revision: Number(expectedRevision) + 1 });
  });

  test("capture reports every missing payload field in one refusal", async () => {
    const { root } = await makeHarness();
    const file = join(root, "incomplete.json");
    writeJson(file, { title: "only supplied field" });
    const result = runBundle(
      "bun-shebang",
      ["issue", "add", "--file", file, "--operation-id", "capture-incomplete", "--actor", "project-manager"],
      root,
    );
    expect(result.exitCode).toBe(1);
    const body = jsonOf(result);
    expect(body.status).toBe("refused");
    const errors = (body.details as { paths?: string[] } | undefined)?.paths ?? [];
    for (const field of [
      "projectId", "kind", "severity", "impact", "acceptance", "sourceIdentity", "rootCauseKey", "acceptanceKey",
      "occurrenceKey", "sourceKind", "location", "observedBehavior", "evidence", "discoveredAt",
    ]) {
      expect(errors).toContain(`payload.${field}`);
    }
  });

  test("unscoped capture with no plan, both launchers", async () => {
    for (const launcher of ["bun-shebang", "node"] as const) {
      const { root, harness } = await makeHarness();
      const file = join(root, "capture.json");
      writeJson(file, capturePayload());
      const result = runBundle(
        launcher,
        [
          "issue",
          "add",
          "--file",
          file,
          "--operation-id",
          "cap-1",
          "--actor",
          "project-manager",
          "--harness",
          harness,
        ],
        root,
      );
      const launched = result.argv[0];
      expect(launched === BUNDLE || launched === NODE_BIN || (typeof launched === "string" && launched.endsWith("node"))).toBe(true);
      expect(result.argv.join(" ")).not.toMatch(/sqlite-transport|bun:sqlite/i);
      expect(result.exitCode).toBe(0);
      const body = jsonOf(result);
      expect(body.status).toBe("ok");
      expect(body.data !== null && typeof body.data === "object" && "created" in body.data && body.data.created === true).toBe(true);
      expect(body.data !== null && typeof body.data === "object" && "issueId" in body.data && body.data.issueId === "I-000001").toBe(true);
    }
  });

  test("repeat occurrence appends on a distinct observation", async () => {
    const { root, harness } = await makeHarness();
    const first = join(root, "cap.json");
    writeJson(first, capturePayload());
    const add = runBundle("shebang", [
      "issue",
      "add",
      "--file",
      first,
      "--operation-id",
      "cap-1",
      "--actor",
      "project-manager",
      "--harness",
      harness,
    ], root);
    expect(add.exitCode).toBe(0);
    const issueId = (jsonOf(add).data as { issueId: string }).issueId;
    const occ = join(root, "occ.json");
    writeJson(
      occ,
      capturePayload({
        occurrenceKey: "run-2",
        discoveredAt: "2026-09-18T11:00:00.000Z",
        observedBehavior: "still throws on empty path",
      }),
    );
    const second = runBundle("node", [
      "issue",
      "occurrence",
      "--id",
      issueId,
      "--file",
      occ,
      "--operation-id",
      "occ-2",
      "--actor",
      "project-manager",
      "--harness",
      harness,
    ], root);
    expect(second.exitCode).toBe(0);
    const shown = runBundle("shebang", ["issue", "show", "--id", issueId, "--harness", harness], root);
    expect(shown.exitCode).toBe(0);
    const detail = jsonOf(shown).data as { occurrences: unknown[] };
    expect(detail.occurrences).toHaveLength(2);
  });

  test("closure requires valid evidence, and actor-only close resolves the issue", async () => {
    const { root, harness } = await makeHarness();
    const file = join(root, "cap.json");
    writeJson(file, capturePayload());
    const add = runBundle("node", [
      "issue", "add", "--file", file, "--operation-id", "cap-1", "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(add.exitCode).toBe(0);
    const created = jsonOf(add).data as { issueId: string; revision: number };
    const evidence = join(root, "close.json");
    writeJson(evidence, {
      reason: "acceptance met",
      references: ["qa/run.md"],
      alignmentRef: "QA gate: Approve — qa/run.md",
    });
    const noAuthority = join(root, "close-no-authority.json");
    writeJson(noAuthority, { reason: "acceptance met", references: ["qa/run.md"] });
    const incomplete = runBundle("node", [
      "issue", "close", "--id", created.issueId, "--file", noAuthority,
      "--expect", String(created.revision), "--operation-id", "close-no-authority",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(incomplete.exitCode).toBe(1);
    expect(jsonOf(incomplete).status).toBe("refused");
    const incompleteErrors = (jsonOf(incomplete).details as { errors?: Array<{ path?: string }> } | undefined)?.errors ?? [];
    expect(incompleteErrors.map((entry) => entry.path)).toContain("alignmentRef");
    const unchanged = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect(jsonOf(unchanged).data).toMatchObject({ disposition: "open", revision: created.revision });

    const ok = runBundle("node", [
      "issue", "close", "--id", created.issueId, "--file", evidence,
      "--expect", String(created.revision), "--operation-id", "close-actor-only",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(ok.exitCode).toBe(0);
    expect(jsonOf(ok).status).toBe("ok");
    const after = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect(jsonOf(after).data).toMatchObject({ disposition: "resolved" });
    const resolved = jsonOf(after).data as { transitions: Array<{ evidence: { alignmentRef: string } }> };
    expect(resolved.transitions[0]?.evidence.alignmentRef).toBe("QA gate: Approve — qa/run.md");
  });

  test("removed session and execution options are rejected as unknown options", async () => {
    const { root, harness } = await makeHarness();
    const file = join(root, "cap.json");
    writeJson(file, capturePayload());
    for (const option of ["--session", "--execution"]) {
      const result = runBundle("node", [
        "issue", "add", "--file", file, "--operation-id", `unknown-${option.slice(2)}`,
        "--actor", "project-manager", option, "unused", "--harness", harness,
      ], root);
      expect(result.exitCode).toBe(2);
      const usage = jsonOf(result);
      expect(usage.code).toBe("command.invalid-input");
      const diagnostics = (usage.details as { diagnostics?: Array<{ expected?: string; received?: string }> } | undefined)?.diagnostics ?? [];
      expect(diagnostics).toContainEqual(expect.objectContaining({ expected: "recognized option", received: option }));
    }
  });
  test("triage still enforces the capture-seat actor check", async () => {
    const { root, harness } = await makeHarness();
    const file = join(root, "cap.json");
    writeJson(file, capturePayload());
    const add = runBundle("node", [
      "issue", "add", "--file", file, "--operation-id", "actor-seat-seed",
      "--actor", "project-manager", "--harness", harness,
    ], root);
    expect(add.exitCode).toBe(0);
    const created = jsonOf(add).data as { issueId: string; revision: number };
    const triageFile = join(root, "triage.json");
    writeJson(triageFile, { reason: "reclassify", severity: "low" });
    const refused = runBundle("node", [
      "issue", "triage", "--id", created.issueId, "--file", triageFile,
      "--expect", String(created.revision), "--operation-id", "actor-seat-invalid",
      "--actor", "toString", "--harness", harness,
    ], root);
    expect(refused.exitCode).toBe(1);
    expect(jsonOf(refused).code).toBe("issue.scope-refused");
    const shown = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect(jsonOf(shown).data).toMatchObject({ severity: "high", revision: created.revision });
  });


  test("leaf capture is refused while an unscoped permitted capture succeeds", async () => {
    const { root, harness } = await makeHarness();
    const file = join(root, "cap.json");
    writeJson(file, capturePayload());
    const leaf = runBundle("node", [
      "issue",
      "add",
      "--file",
      file,
      "--operation-id",
      "cap-leaf",
      "--actor",
      "qc-specialist",
      "--harness",
      harness,
    ], root);
    expect(leaf.exitCode).toBe(1);
    expect(jsonOf(leaf).code).toBe("issue.scope-refused");
    const empty = runBundle("shebang", ["issue", "list", "--harness", harness], root);
    expect(jsonOf(empty).data).toMatchObject({ total: 0 });
    const ok = runBundle("shebang", [
      "issue",
      "add",
      "--file",
      file,
      "--operation-id",
      "cap-pm",
      "--actor",
      "project-manager",
      "--harness",
      harness,
    ], root);
    expect(ok.exitCode).toBe(0);
    expect(jsonOf(ok).data).toMatchObject({ created: true, issueId: "I-000001" });
  });


  test("CLI envelope exit behavior: success 0, domain 1, usage 2", async () => {
    const { root, harness } = await makeHarness();
    const missing = runBundle("shebang", ["issue", "show", "--id", "I-999999", "--harness", harness], root);
    expect(missing.exitCode).toBe(1);
    expect(jsonOf(missing).status).not.toBe("ok");
    const usage = runBundle("node", ["issue", "add", "--unknown-flag"], root);
    expect(usage.exitCode).toBe(2);
    expect(jsonOf(usage).status).not.toBe("ok");
    expect(jsonOf(usage).code).toBe("command.invalid-input");
  });

  test("invalid enum and argument handling", async () => {
    const { root, harness } = await makeHarness();
    const listed = runBundle("shebang", ["issue", "list", "--kind", "not-a-kind", "--harness", harness], root);
    expect(listed.exitCode).toBe(2);
    expect(jsonOf(listed).code).toBe("command.invalid-input");
    const add = runBundle("node", ["issue", "add", "--harness", harness, "--actor", "project-manager", "--operation-id", "x"], root);
    expect(add.exitCode).toBe(2);
    expect(jsonOf(add)).toMatchObject({
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      details: {
        helpRoute: expect.any(String),
        recovery: expect.any(String),
        diagnostics: expect.arrayContaining([expect.objectContaining({ path: expect.any(String), code: expect.any(String) })]),
      },
    });
  });

  test("below-floor Node refuses with actionable upgrade guidance", async () => {
    const { root, harness } = await makeHarness();
    const preload = join(root, "below-floor.mjs");
    writeFileSync(
      preload,
      `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${belowFloorNodeVersion}" } });\n`,
    );
    const result = runBundle(
      "node",
      ["issue", "list", "--harness", harness],
      root,
      { nodeArgs: ["--import", `file://${preload}`] },
    );
    expect(result.exitCode).toBe(1);
    const body = jsonOf(result);
    expect(body.status).not.toBe("ok");
    expect(body.code).toBe("store.runtime-unsupported");
    // The refusal names the runtime it refused and the declared floor; the
    // floor value comes from the manifest, so no version literal is restated.
    expect(String(body.message)).toContain("Node");
    expect(String(body.message)).toContain(declaredNodeFloor);
    expect(String(body.message)).toMatch(/nodejs\.org|upgrade/i);
  });

  test("malformed numeric list filters refuse as usage before store access", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-issue-limit-"));
    roots.push(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    for (const args of [
      ["--limit", "1x"],
      ["--offset", "1x"],
      ["--limit", "0"],
    ] as const) {
      const result = runBundle("node", ["issue", "list", ...args, "--harness", harness], root);
      expect(result.exitCode).toBe(2);
      expect(jsonOf(result).status).not.toBe("ok");
      expect(jsonOf(result).code).toBe("command.invalid-input");
      expect(existsSync(join(harness, "store.db"))).toBe(false);
    }
  });

  test("wrong-typed optional triage field refuses usage and mutates nothing", async () => {
    const { root, harness } = await makeHarness();
    const file = join(root, "cap.json");
    writeJson(file, capturePayload());
    const add = runBundle("node", [
      "issue",
      "add",
      "--file",
      file,
      "--operation-id",
      "cap-1",
      "--actor",
      "project-manager",
      "--harness",
      harness,
    ], root);
    expect(add.exitCode).toBe(0);
    const created = jsonOf(add).data as { issueId: string; revision: number };
    const triageFile = join(root, "triage.json");
    writeJson(triageFile, { reason: "tighten severity", severity: 123 });
    const result = runBundle("node", [
      "issue",
      "triage",
      "--id",
      created.issueId,
      "--file",
      triageFile,
      "--expect",
      String(created.revision),
      "--operation-id",
      "triage-bad",
      "--actor",
      "project-manager",
      "--harness",
      harness,
    ], root);
    expect(result.exitCode).toBe(1);
    expect(jsonOf(result).status).toBe("refused");
    const shown = runBundle("node", ["issue", "show", "--id", created.issueId, "--harness", harness], root);
    expect(shown.exitCode).toBe(0);
    expect((jsonOf(shown).data as { revision: number }).revision).toBe(created.revision);
  });

  test("missing native sqlite capability refuses with actionable guidance", async () => {
    const { root, harness } = await makeHarness();
    const preload = join(root, "no-sqlite.mjs");
    writeFileSync(
      preload,
      `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "node:sqlite") {
      return { shortCircuit: true, url: "data:text/javascript,export const DatabaseSync = undefined;" };
    }
    return nextResolve(specifier, context);
  },
});
`,
    );
    const result = runBundle(
      "node",
      ["issue", "list", "--harness", harness],
      root,
      { nodeArgs: ["--import", `file://${preload}`] },
    );
    expect(result.exitCode).toBe(1);
    const body = jsonOf(result);
    expect(body.status).not.toBe("ok");
    expect(body.code).toBe("store.runtime-unsupported");
    expect(String(body.message)).toMatch(/node:sqlite/);
    expect(String(body.message)).toMatch(/nodejs\.org|bun\.sh|upgrade/i);
  });


  test("unrelated --help does not open SQLite", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-issue-help-"));
    roots.push(root);
    for (const launcher of ["bun-shebang", "node"] as const) {
      const result = runBundle(launcher, ["path", "resolve", "--help"], root);
      expect(result.exitCode).toBe(0);
      expect(existsSync(join(root, "store.db"))).toBe(false);
      expect(existsSync(join(root, ".mstar", "store.db"))).toBe(false);
      expect(result.stdout + result.stderr).not.toMatch(/node:sqlite/);
    }
  });

  test("issue --help lists the frozen verb family without opening a store", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-issue-family-help-"));
    roots.push(root);
    const result = runBundle("shebang", ["issue", "--help"], root);
    expect(result.exitCode).toBe(0);
    for (const verb of ["add", "list", "show", "occurrence", "triage", "close", "waive", "duplicate", "supersede", "link", "export"]) {
      expect(result.stdout).toContain(verb);
    }
    expect(existsSync(join(root, "store.db"))).toBe(false);
  });
});

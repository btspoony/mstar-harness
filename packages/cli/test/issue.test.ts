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
const declaredNodeFloor = (
  (JSON.parse(readFileSync(resolve(CLI_ROOT, "..", "engine", "package.json"), "utf8")) as { engines?: { node?: string } }).engines?.node ?? ""
).replace(/^>=\s*/, "").trim();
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
  const proc = spawnSync(argv[0]!, argv.slice(1), { cwd, env: cliEnv(), encoding: "utf8" });
  return { exitCode: proc.status, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "", argv };
}

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function writeJson(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function advertisedInvocation(recovery: string): string[] {
  const start = recovery.indexOf("mstar ");
  if (start < 0) throw new Error(`recovery names no mstar invocation: ${recovery}`);
  const rest = recovery.slice(start);
  const end = recovery[start - 1] === "`" ? rest.indexOf("`") : rest.search(/[;.]\s/);
  const argv = (end < 0 ? rest : rest.slice(0, end)).trim().split(/\s+/).map((t) => t.replace(/`/g, "").replace(/[,.;]+$/, ""));
  if (argv.some((t) => /^<.*>$/.test(t))) throw new Error(`recovery advertises an unbound placeholder: ${recovery}`);
  return argv.slice(1);
}

const capturePayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: "Unscoped finding", kind: "bug", severity: "high", impact: "users see a failure",
  acceptance: "failure no longer reproduces", sourceIdentity: "qc/review.md", rootCauseKey: "missing-null-check",
  acceptanceKey: "null-guard-present", occurrenceKey: "run-1", sourceKind: "qc",
  location: "packages/engine/src/store-db.ts:10", observedBehavior: "throws on empty path",
  evidence: ["stack: TypeError"], discoveredAt: "2026-09-18T10:00:00.000Z", ...overrides,
});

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

function writeCaptureAndAdd(
  root: string,
  harness: string,
  operationId: string,
  overrides: Record<string, unknown> = {},
  launcher: "shebang" | "node" = "node",
  actor = "pm",
): { result: RunResult; file: string } {
  const file = join(root, `capture-${operationId}.json`);
  writeJson(file, capturePayload(overrides));
  const result = runBundle(launcher, ["issue", "add", "--file", file, "--operation-id", operationId, "--actor", actor, "--harness", harness], root);
  return { result, file };
}

const showIssue = (root: string, harness: string, id: string, launcher: "shebang" | "node" = "node") =>
  runBundle(launcher, ["issue", "show", "--id", id, "--harness", harness], root);

describe("mstar issue CLI bundle", () => {
  test("bundle shebang, schema output, help, and unknown schema refusal", { timeout: 30_000 }, () => {
    expect(existsSync(BUNDLE)).toBe(true);
    chmodSync(BUNDLE, 0o755);
    expect(readFileSync(BUNDLE, "utf8").startsWith("#!/usr/bin/env node")).toBe(true);

    const schema = jsonOf(runBundle("shebang", ["schema", "CaptureInput"], process.cwd())).data as { type: string; fields: Array<{ name: string; required: boolean; type: string }> };
    expect(schema.type).toBe("CaptureInput");
    expect(schema.fields.find((f) => f.name === "projectId")).toBeUndefined();
    expect(schema.fields).toContainEqual(expect.objectContaining({ name: "title", required: true, type: "string" }));

    const closureFields = (jsonOf(runBundle("shebang", ["schema", "ClosureEvidence"], process.cwd())).data as { fields: Array<{ name: string; required: boolean; requiredWhen?: string[] }> }).fields;
    expect(closureFields.find((f) => f.name === "references")).toMatchObject({ required: false, requiredWhen: ["resolved", "obsolete"], minItems: 1, atLeastOneNonblank: true });
    expect(closureFields.find((f) => f.name === "canonicalIssueId")).toMatchObject({ required: false, requiredWhen: ["duplicate", "superseded"] });
    expect(closureFields.find((f) => f.name === "scope")).toMatchObject({ required: false, requiredWhen: ["waived"] });
    expect(closureFields.find((f) => f.name === "alignmentRef")).toMatchObject({ required: false, requiredWhen: ["resolved", "waived"] });

    expect((jsonOf(runBundle("shebang", ["schema", "IssueReopen"], process.cwd())).data as { fields: Array<Record<string, unknown>> }).fields).toContainEqual(expect.objectContaining({ name: "reason", required: true, nonblankWhenPresent: true }));
    expect((jsonOf(runBundle("shebang", ["schema", "--command", "issue.reopen"], process.cwd())).data as { descriptor: { requirements: Array<Record<string, unknown>> } }).descriptor.requirements).toContainEqual(expect.objectContaining({ name: "expect", tokenKind: "revision" }));
    const reopenHelp = runBundle("shebang", ["issue", "reopen", "--help"], process.cwd());
    expect(`${reopenHelp.stdout}${reopenHelp.stderr}`).toContain("Exact current issue revision from `mstar issue");

    const unknown = runBundle("shebang", ["schema", "HandofffEvidence"], process.cwd());
    expect(unknown.exitCode).toBe(2);
    expect(jsonOf(unknown)).toMatchObject({ status: "usage", details: { selectors: ["type"] } });

    const helpRoot = mkdtempSync(join(tmpdir(), "mstar-issue-help-"));
    roots.push(helpRoot);
    for (const launcher of ["shebang", "node"] as const) {
      const res = runBundle(launcher, ["harness", "paths", "--help"], helpRoot);
      expect(res.exitCode).toBe(0);
      expect(existsSync(join(helpRoot, "store.db"))).toBe(false);
      expect(existsSync(join(helpRoot, ".mstar", "store.db"))).toBe(false);
      expect(res.stdout + res.stderr).not.toMatch(/node:sqlite/);
    }
    const familyHelp = runBundle("shebang", ["issue", "--help"], helpRoot);
    expect(familyHelp.exitCode).toBe(0);
    for (const verb of ["add", "list", "show", "occurrence", "triage", "close", "waive", "duplicate", "supersede", "link", "export"]) {
      expect(familyHelp.stdout).toContain(verb);
    }
    expect(existsSync(join(helpRoot, "store.db"))).toBe(false);
  });

  test("reopen is terminal-only, CAS guarded, and preserves the prior closure note", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const { result: added } = writeCaptureAndAdd(root, harness, "reopen-seed");
    expect(added.exitCode).toBe(0);
    const created = jsonOf(added).data as { issueId: string; revision: number };

    const closeFile = join(root, "close.json");
    writeJson(closeFile, { reason: "acceptance verified", references: ["qa/reopen-run.md"], alignmentRef: "QA gate: Approve" });
    const closed = runBundle("node", ["issue", "close", "--id", created.issueId, "--disposition", "resolved", "--file", closeFile, "--expect", String(created.revision), "--operation-id", "reopen-close", "--actor", "pm", "--harness", harness], root);
    expect(closed.exitCode).toBe(0);
    const closeRev = (jsonOf(closed).data as { revision: number }).revision;

    const reopenFile = join(root, "reopen.json");
    writeJson(reopenFile, { reason: "new evidence requires investigation" });
    const args = ["issue", "reopen", "--id", created.issueId, "--file", reopenFile, "--expect", String(closeRev), "--operation-id", "reopen-once", "--actor", "pm", "--harness", harness];
    const reopened = runBundle("node", args, root);
    expect(reopened.exitCode).toBe(0);
    expect(jsonOf(reopened).data).toMatchObject({ issueId: created.issueId, revision: closeRev + 1, created: false });
    expect(jsonOf(runBundle("node", args, root)).data).toEqual(jsonOf(reopened).data);

    for (const [opId, reason] of [["reopen-once", "different request on reserved key"], ["reopen-close", "different command reserved the id"]] as const) {
      const conflict = runBundle("node", ["issue", "reopen", "--id", created.issueId, "--payload", JSON.stringify({ reason }), "--expect", String(closeRev), "--operation-id", opId, "--actor", "pm", "--harness", harness], root);
      expect(conflict.exitCode).toBe(1);
      expect(jsonOf(conflict)).toMatchObject({ status: "refused", code: "store.operation-conflict" });
      expect((jsonOf(conflict).details as { recovery?: string } | undefined)?.recovery ?? "").toContain("--operation-id");
    }

    const detail = jsonOf(showIssue(root, harness, created.issueId)).data as { disposition: string; closedAt: string | null; closureNote: string; revision: number; transitions: Array<{ fromDisposition: string; toDisposition: string; reason: string }> };
    expect(detail).toMatchObject({ disposition: "open", closedAt: null, closureNote: "acceptance verified", revision: closeRev + 1 });
    expect(detail.transitions).toHaveLength(2);
    expect(detail.transitions[1]).toMatchObject({ fromDisposition: "resolved", toDisposition: "open", reason: "new evidence requires investigation" });

    const openRefusal = runBundle("node", ["issue", "reopen", "--id", created.issueId, "--payload", JSON.stringify({ reason: "duplicate attempt" }), "--expect", String(detail.revision), "--operation-id", "reopen-open", "--actor", "pm", "--harness", harness], root);
    expect(openRefusal.exitCode).toBe(1);
    expect(jsonOf(openRefusal)).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    const openDetails = jsonOf(openRefusal).details as { helpRoute?: string; recovery?: string };
    expect(openDetails.helpRoute).toBe("mstar issue reopen --help");
    expect(runBundle("node", [...advertisedInvocation(openDetails.recovery ?? ""), "--harness", harness], root).exitCode).toBe(0);

    const stale = runBundle("node", ["issue", "reopen", "--id", created.issueId, "--payload", JSON.stringify({ reason: "stale attempt" }), "--expect", String(closeRev), "--operation-id", "reopen-stale", "--actor", "pm", "--harness", harness], root);
    expect(stale.exitCode).toBe(1);
    expect(jsonOf(stale)).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    expect(runBundle("node", [...advertisedInvocation((jsonOf(stale).details as { recovery?: string } | undefined)?.recovery ?? ""), "--harness", harness], root).exitCode).toBe(0);
    expect((jsonOf(showIssue(root, harness, created.issueId)).data as { revision: number }).revision).toBe(detail.revision);
  });

  test("obsolete closes a removed subject end to end: show, list, export, reopen", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const { result: added } = writeCaptureAndAdd(root, harness, "obsolete-seed", { occurrenceKey: "obsolete-run", rootCauseKey: "obsolete-cause" });
    expect(added.exitCode).toBe(0);
    const created = jsonOf(added).data as { issueId: string; revision: number };

    const noEvidenceFile = join(root, "obsolete-empty.json");
    writeJson(noEvidenceFile, { reason: "subject removed" });
    const refused = runBundle("node", ["issue", "close", "--id", created.issueId, "--disposition", "obsolete", "--file", noEvidenceFile, "--expect", String(created.revision), "--operation-id", "obsolete-missing-evidence", "--actor", "pm", "--harness", harness], root);
    expect(refused.exitCode).toBe(1);
    expect(jsonOf(refused)).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    const refusedDetails = jsonOf(refused).details as { errors?: Array<{ path?: string }>; disposition?: string };
    expect(refusedDetails.errors?.map((e) => e.path)).toContain("references");
    expect(refusedDetails.disposition).toBe("obsolete");

    const closeFile = join(root, "obsolete-close.json");
    writeJson(closeFile, { reason: "subject removed from the tree", references: ["commit abc1234 deletes packages/engine/src/gone.ts"] });
    const closed = runBundle("node", ["issue", "close", "--id", created.issueId, "--disposition", "obsolete", "--file", closeFile, "--expect", String(created.revision), "--operation-id", "obsolete-close", "--actor", "pm", "--harness", harness], root);
    expect(closed.exitCode).toBe(0);
    const closeRev = (jsonOf(closed).data as { revision: number }).revision;

    const detail = jsonOf(showIssue(root, harness, created.issueId)).data as { disposition: string; closureNote: string; transitions: Array<{ toDisposition: string; evidence: { references: string[] } }> };
    expect(detail).toMatchObject({ disposition: "obsolete", closureNote: "subject removed from the tree" });
    expect(detail.transitions[0]?.evidence.references).toEqual(["commit abc1234 deletes packages/engine/src/gone.ts"]);
    expect(jsonOf(runBundle("node", ["issue", "list", "--disposition", "obsolete", "--harness", harness], root)).data).toMatchObject({ items: [expect.objectContaining({ id: created.issueId, disposition: "obsolete" })] });
    expect((jsonOf(runBundle("node", ["issue", "list", "--disposition", "resolved", "--harness", harness], root)).data as { items: unknown[] }).items).toEqual([]);
    expect((jsonOf(runBundle("node", ["issue", "export", "--id", created.issueId, "--harness", harness], root)).data as { disposition: string }).disposition).toBe("obsolete");

    const reopenFile = join(root, "obsolete-reopen.json");
    writeJson(reopenFile, { reason: "the subject returned" });
    expect(runBundle("node", ["issue", "reopen", "--id", created.issueId, "--file", reopenFile, "--expect", String(closeRev), "--operation-id", "obsolete-reopen", "--actor", "pm", "--harness", harness], root).exitCode).toBe(0);
    expect((jsonOf(showIssue(root, harness, created.issueId)).data as { disposition: string }).disposition).toBe("open");
  });

  test("link, occurrence, closure evidence, and actor checks in one harness", { timeout: 45_000 }, async () => {
    const { root, harness } = await makeHarness();
    const incompleteFile = join(root, "incomplete.json");
    writeJson(incompleteFile, { title: "only supplied field" });
    const incomplete = runBundle("shebang", ["issue", "add", "--file", incompleteFile, "--operation-id", "capture-incomplete", "--actor", "pm"], root);
    expect(incomplete.exitCode).toBe(1);
    const incompletePaths = (jsonOf(incomplete).details as { paths?: string[] } | undefined)?.paths ?? [];
    for (const field of ["kind", "severity", "impact", "acceptance", "sourceIdentity", "rootCauseKey", "acceptanceKey", "occurrenceKey", "sourceKind", "location", "observedBehavior", "evidence", "discoveredAt"]) {
      expect(incompletePaths).toContain(`payload.${field}`);
    }

    const { result: leaf, file: firstFile } = writeCaptureAndAdd(root, harness, "cap-leaf", {}, "node", "qc-specialist");
    expect(leaf.exitCode).toBe(1);
    expect(jsonOf(leaf).code).toBe("issue.scope-refused");
    expect(jsonOf(runBundle("shebang", ["issue", "list", "--harness", harness], root)).data).toMatchObject({ total: 0 });

    for (const option of ["--session", "--execution"]) {
      const res = runBundle("node", ["issue", "add", "--file", firstFile, "--operation-id", `unknown-${option.slice(2)}`, "--actor", "pm", option, "unused", "--harness", harness], root);
      expect(res.exitCode).toBe(2);
      expect(jsonOf(res).code).toBe("command.invalid-input");
      expect((jsonOf(res).details as { diagnostics?: Array<{ expected?: string; received?: string }> } | undefined)?.diagnostics ?? []).toContainEqual(expect.objectContaining({ expected: "recognized option", received: option }));
    }

    const first = runBundle("shebang", ["issue", "add", "--file", firstFile, "--operation-id", "link-setup-1", "--actor", "pm", "--harness", harness], root);
    expect(first.exitCode).toBe(0);
    expect(jsonOf(first).data).toMatchObject({ created: true, issueId: "I-000001" });
    expect(first.argv.join(" ")).not.toMatch(/sqlite-transport|bun:sqlite/i);
    const { result: second } = writeCaptureAndAdd(root, harness, "link-setup-2", { rootCauseKey: "second-finding", occurrenceKey: "run-2" }, "shebang");
    expect(second.exitCode).toBe(0);
    expect((jsonOf(second).data as { issueId?: string }).issueId).toBe("I-000002");

    const occFile = join(root, "occ.json");
    writeJson(occFile, capturePayload({ occurrenceKey: "run-occ-2", discoveredAt: "2026-09-18T11:00:00.000Z", observedBehavior: "still throws on empty path" }));
    expect(runBundle("node", ["issue", "occurrence", "--id", "I-000001", "--file", occFile, "--operation-id", "occ-2", "--actor", "pm", "--harness", harness], root).exitCode).toBe(0);
    expect((jsonOf(showIssue(root, harness, "I-000001", "shebang")).data as { occurrences: unknown[] }).occurrences).toHaveLength(2);

    const revBeforeLink = String((jsonOf(showIssue(root, harness, "I-000001", "shebang")).data as { revision: number }).revision);
    const linkFile = join(root, "link.json");
    writeJson(linkFile, { relation: "related", issueId: "I-000002" });
    const linkArgs = ["issue", "link", "--id", "I-000001", "--file", linkFile, "--expect", revBeforeLink, "--operation-id", "link-related", "--actor", "pm", "--harness", harness];
    const linked = runBundle("shebang", linkArgs, root);
    expect(linked.exitCode).toBe(0);
    expect(jsonOf(linked).data).toMatchObject({ revision: Number(revBeforeLink) + 1 });
    const stale = runBundle("shebang", ["issue", "link", "--id", "I-000001", "--file", linkFile, "--expect", revBeforeLink, "--operation-id", "link-stale-revision", "--actor", "pm", "--harness", harness], root);
    expect(stale.exitCode).toBe(1);
    expect(jsonOf(stale)).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    expect(runBundle("node", [...advertisedInvocation((jsonOf(stale).details as { recovery?: string } | undefined)?.recovery ?? ""), "--harness", harness], root).exitCode).toBe(0);
    expect(jsonOf(runBundle("shebang", linkArgs, root)).data).toEqual(jsonOf(linked).data);

    const revAfterLink = Number(revBeforeLink) + 1;
    const badActorFile = join(root, "triage-bad-actor.json");
    writeJson(badActorFile, { reason: "reclassify", severity: "low" });
    const badActor = runBundle("node", ["issue", "triage", "--id", "I-000001", "--file", badActorFile, "--expect", String(revAfterLink), "--operation-id", "actor-seat-invalid", "--actor", "toString", "--harness", harness], root);
    expect(badActor.exitCode).toBe(1);
    expect(jsonOf(badActor).code).toBe("issue.scope-refused");
    const badTypeFile = join(root, "triage-bad-type.json");
    writeJson(badTypeFile, { reason: "tighten severity", severity: 123 });
    const badType = runBundle("node", ["issue", "triage", "--id", "I-000001", "--file", badTypeFile, "--expect", String(revAfterLink), "--operation-id", "triage-bad", "--actor", "pm", "--harness", harness], root);
    expect(badType.exitCode).toBe(1);
    expect(jsonOf(badType).status).toBe("refused");
    expect(jsonOf(showIssue(root, harness, "I-000001")).data).toMatchObject({ severity: "high", revision: revAfterLink });

    const noAuthClose = join(root, "close-no-authority.json");
    writeJson(noAuthClose, { reason: "acceptance met", references: ["qa/run.md"] });
    const refusedClose = runBundle("node", ["issue", "close", "--id", "I-000001", "--file", noAuthClose, "--expect", String(revAfterLink), "--operation-id", "close-no-authority", "--actor", "pm", "--harness", harness], root);
    expect(refusedClose.exitCode).toBe(1);
    expect(((jsonOf(refusedClose).details as { errors?: Array<{ path?: string }> } | undefined)?.errors ?? []).map((e) => e.path)).toContain("alignmentRef");
    const okClose = join(root, "close-ok.json");
    writeJson(okClose, { reason: "acceptance met", references: ["qa/run.md"], alignmentRef: "QA gate: Approve — qa/run.md" });
    expect(runBundle("node", ["issue", "close", "--id", "I-000001", "--file", okClose, "--expect", String(revAfterLink), "--operation-id", "close-actor-only", "--actor", "pm", "--harness", harness], root).exitCode).toBe(0);
    const closedDetail = jsonOf(showIssue(root, harness, "I-000001")).data as { disposition: string; transitions: Array<{ evidence: { alignmentRef: string } }> };
    expect(closedDetail.disposition).toBe("resolved");
    expect(closedDetail.transitions[0]?.evidence.alignmentRef).toBe("QA gate: Approve — qa/run.md");
  });

  test("node launcher capture, exit codes, invalid args, numeric filters, and runtime capability checks", { timeout: 30_000 }, async () => {
    const { root, harness } = await makeHarness();
    const { result: added } = writeCaptureAndAdd(root, harness, "cap-node", {}, "node");
    expect(added.exitCode).toBe(0);
    expect(jsonOf(added).data).toMatchObject({ created: true, issueId: "I-000001" });

    const missing = runBundle("shebang", ["issue", "show", "--id", "I-999999", "--harness", harness], root);
    expect(missing.exitCode).toBe(1);
    expect(jsonOf(missing).status).not.toBe("ok");
    const unknownFlag = runBundle("node", ["issue", "add", "--unknown-flag"], root);
    expect(unknownFlag.exitCode).toBe(2);
    expect(jsonOf(unknownFlag).code).toBe("command.invalid-input");
    const badKind = runBundle("shebang", ["issue", "list", "--kind", "not-a-kind", "--harness", harness], root);
    expect(badKind.exitCode).toBe(2);
    expect(jsonOf(badKind).code).toBe("command.invalid-input");
    const missingPayload = runBundle("node", ["issue", "add", "--harness", harness, "--actor", "pm", "--operation-id", "x"], root);
    expect(missingPayload.exitCode).toBe(2);
    expect(jsonOf(missingPayload)).toMatchObject({
      status: "usage", code: "command.invalid-input", exitCode: 2,
      details: { helpRoute: expect.any(String), recovery: expect.any(String), diagnostics: expect.arrayContaining([expect.objectContaining({ path: expect.any(String), code: expect.any(String) })]) },
    });

    const emptyRoot = mkdtempSync(join(tmpdir(), "mstar-issue-limit-"));
    roots.push(emptyRoot);
    const emptyHarness = join(emptyRoot, ".mstar");
    mkdirSync(emptyHarness, { recursive: true });
    for (const args of [["--limit", "1x"], ["--offset", "1x"], ["--limit", "0"]] as const) {
      const res = runBundle("node", ["issue", "list", ...args, "--harness", emptyHarness], emptyRoot);
      expect(res.exitCode).toBe(2);
      expect(jsonOf(res).code).toBe("command.invalid-input");
      expect(existsSync(join(emptyHarness, "store.db"))).toBe(false);
    }

    const belowFloor = join(root, "below-floor.mjs");
    writeFileSync(belowFloor, `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${belowFloorNodeVersion}" } });\n`);
    const floorRes = runBundle("node", ["issue", "list", "--harness", harness], root, { nodeArgs: ["--import", `file://${belowFloor}`] });
    expect(floorRes.exitCode).toBe(1);
    const floorBody = jsonOf(floorRes);
    expect(floorBody.code).toBe("store.runtime-unsupported");
    expect(String(floorBody.message)).toContain("Node");
    expect(String(floorBody.message)).toContain(declaredNodeFloor);
    expect(String(floorBody.message)).toMatch(/nodejs\.org|upgrade/i);

    const noSqlite = join(root, "no-sqlite.mjs");
    writeFileSync(noSqlite, `import { registerHooks } from "node:module";\nregisterHooks({ resolve(s, c, n) { return s === "node:sqlite" ? { shortCircuit: true, url: "data:text/javascript,export const DatabaseSync = undefined;" } : n(s, c); } });\n`);
    const sqliteRes = runBundle("node", ["issue", "list", "--harness", harness], root, { nodeArgs: ["--import", `file://${noSqlite}`] });
    expect(sqliteRes.exitCode).toBe(1);
    const sqliteBody = jsonOf(sqliteRes);
    expect(sqliteBody.code).toBe("store.runtime-unsupported");
    expect(String(sqliteBody.message)).toMatch(/node:sqlite/);
    expect(String(sqliteBody.message)).toMatch(/nodejs\.org|bun\.sh|upgrade/i);
  });
});

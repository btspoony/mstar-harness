import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import { registerMergeGateProvider, type MergeGateProvider } from "../src/families/pr.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "pr-steering-gate-"));
  roots.push(root);
  const cwd = path.join(root, "repo");
  mkdirSync(cwd, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
  const harness = path.join(cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const calls: Array<{ argv: readonly string[]; cwd: string }> = [];
  const context: InvocationContext = {
    cwd,
    controlRoot: harness,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) {
        calls.push({ argv: request.argv, cwd: request.cwd });
        return { exitCode: 1, signal: null, stdout: "", stderr: "spawn not expected in provider-stub test" };
      },
      async startView() { throw new Error("unexpected viewer effect"); },
      async openBrowser() { throw new Error("unexpected browser effect"); },
    },
  };
  return { cwd, harness, calls, context };
}

function command(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((definition) => definition.id === id);
  if (found === undefined) throw new Error(`Missing command ${id}`);
  return found;
}

function writeRunLedger(harness: string, id: string, status: "active" | "completed", branch: string): void {
  const dir = path.join(harness, "runs", id);
  mkdirSync(dir, { recursive: true });
  const now = "2026-01-01T00:00:00.000Z";
  writeFileSync(
    path.join(dir, "ledger.json"),
    JSON.stringify({
      version: 1,
      id,
      createdAt: now,
      updatedAt: now,
      base: "abc123",
      target: "main",
      mode: "single",
      plan: null,
      status,
      archived: status === "active" ? null : { outcome: "completed", reason: "done", archivedAt: now },
      tracks: [{ id: "t1", worktree: null, branch, ownedPaths: [], dependsOn: [], status: "active", pr: 7, head: null, landed: null }],
    }, null, 2),
    "utf8",
  );
}

function writeSteeringMemo(harness: string, runId: string, memoId: string, memoStatus: "open" | "resolved"): void {
  const dir = path.join(harness, "evidence", runId, "steering");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${memoId}.md`),
    `---\nmemo_id: ${memoId}\nstatus: ${memoStatus}\n---\n# Memo ${memoId}\n\n## Finding\n\npending\n`,
    "utf8",
  );
}

function stubProvider(head: string, branch: string): MergeGateProvider {
  const branchFacts = { headRefName: branch, headBranch: branch, branch };
  return {
    async resolve() {
      return { ok: true, value: Object.assign({ head, host: "fixture.example", owner: "fix", repo: "ture" }, branchFacts) };
    },
    async threads() {
      return {
        ok: true,
        value: Object.assign(
          { threads: [], hasNextPage: false, endCursor: null, readable: true, headRefOid: head },
          branchFacts,
        ),
      };
    },
  };
}

function recoveryOf(envelope: CommandEnvelope): string {
  return String((envelope.details as Record<string, unknown> | undefined)?.recovery ?? envelope.recovery ?? "");
}

describe("pr merge-gate steering memo gate", () => {
  test("refuses when the active run matching the PR head branch has an open Steering Memo", async () => {
    const { harness, calls, context } = fixture();
    writeRunLedger(harness, "test-run", "active", "feat/steered");
    writeSteeringMemo(harness, "test-run", "memo-alpha", "open");
    registerMergeGateProvider("steering-fixture-branch", stubProvider("abcdef0123456", "feat/steered"));
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "steering-fixture-branch" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.steering-unresolved", exitCode: 1 });
    expect(JSON.stringify(refused.details ?? {})).toContain("memo-alpha");
    expect(recoveryOf(refused)).toMatch(/mstar (?:verify resolve-memo|view decide)/);
    expect(calls).toHaveLength(0);
  });

  test("refuses via explicit --run when the run has an open memo and the branch does not match", async () => {
    const { harness, context } = fixture();
    writeRunLedger(harness, "test-run", "active", "feat/other");
    writeSteeringMemo(harness, "test-run", "memo-explicit", "open");
    registerMergeGateProvider("steering-fixture-explicit", stubProvider("abcdef0123456", "feat/unrelated"));
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "steering-fixture-explicit", run: "test-run" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.steering-unresolved", exitCode: 1 });
    expect(JSON.stringify(refused.details ?? {})).toContain("memo-explicit");
    expect(recoveryOf(refused)).toMatch(/mstar (?:verify resolve-memo|view decide)/);
  });

  test("does not fail when no active run matches the PR head branch", async () => {
    const { harness, context } = fixture();
    writeRunLedger(harness, "test-run", "active", "feat/steered");
    writeSteeringMemo(harness, "test-run", "memo-active-other-branch", "open");
    writeRunLedger(harness, "test-archived", "completed", "feat/release");
    writeSteeringMemo(harness, "test-archived", "memo-archived-run", "open");
    registerMergeGateProvider("steering-fixture-nomatch", stubProvider("abcdef0123456", "feat/release"));
    const gate = command("pr.merge-gate");

    const allowed = await gate.execute({ pr: "7", provider: "steering-fixture-nomatch" }, context);
    expect(allowed).toMatchObject({ status: "ok", data: { mergeAllowed: true } });
  });

  test("allows merge when the matching active run has no open Steering Memos", async () => {
    const { harness, context } = fixture();
    writeRunLedger(harness, "test-run", "active", "feat/steered");
    writeSteeringMemo(harness, "test-run", "memo-closed", "resolved");
    registerMergeGateProvider("steering-fixture-clean", stubProvider("abcdef0123456", "feat/steered"));
    const gate = command("pr.merge-gate");

    const allowed = await gate.execute({ pr: "7", provider: "steering-fixture-clean" }, context);
    expect(allowed).toMatchObject({ status: "ok", data: { mergeAllowed: true } });
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import { registerMergeGateProvider, type MergeGateProvider } from "../src/families/pr.js";
import type { CommandDefinition, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "pr-explicit-run-gate-"));
  roots.push(root);
  const cwd = path.join(root, "repo");
  mkdirSync(cwd, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
  const harness = path.join(cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: InvocationContext = {
    cwd,
    controlRoot: harness,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() {
        return { exitCode: 1, signal: null, stdout: "", stderr: "spawn not expected in provider-stub test" };
      },
      async startView() { throw new Error("unexpected viewer effect"); },
      async openBrowser() { throw new Error("unexpected browser effect"); },
    },
  };
  return { harness, context };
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

describe("pr merge-gate explicit --run steering lookup", () => {
  test("refuses a nonexistent explicit run instead of skipping the steering gate", async () => {
    const { harness, context } = fixture();
    writeRunLedger(harness, "branch-run", "active", "feat/steered");
    registerMergeGateProvider("explicit-run-missing", stubProvider("abcdef0123456", "feat/steered"));
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "explicit-run-missing", run: "no-such-run" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.run-unreadable", exitCode: 1 });
    expect(refused.status === "ok" ? "" : refused.message).toContain("no-such-run");
    const recovery = refused.status === "ok" ? "" : String(refused.details?.recovery ?? "");
    expect(recovery).toMatch(/mstar run status --run <id>/);
    expect(recovery).toMatch(/mstar run init --id <id>/);
  });

  test("refuses an unreadable explicit run ledger", async () => {
    const { harness, context } = fixture();
    const dir = path.join(harness, "runs", "broken-run");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "ledger.json"), "{ not json", "utf8");
    registerMergeGateProvider("explicit-run-broken", stubProvider("abcdef0123456", "feat/unrelated"));
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "explicit-run-broken", run: "broken-run" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.run-unreadable", exitCode: 1 });
    const recovery = refused.status === "ok" ? "" : String(refused.details?.recovery ?? "");
    expect(recovery).toMatch(/mstar run status --run <id>/);
  });

  test("allows merge when the explicit active run has no open Steering Memos", async () => {
    const { harness, context } = fixture();
    writeRunLedger(harness, "clean-run", "active", "feat/unrelated");
    registerMergeGateProvider("explicit-run-clean", stubProvider("abcdef0123456", "feat/unrelated"));
    const gate = command("pr.merge-gate");

    const allowed = await gate.execute({ pr: "7", provider: "explicit-run-clean", run: "clean-run" }, context);
    expect(allowed).toMatchObject({ status: "ok", data: { mergeAllowed: true } });
  });

  test("refuses fail-closed when a branch-scanned run ledger is unreadable", async () => {
    const { harness, context } = fixture();
    const dir = path.join(harness, "runs", "broken-run");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "ledger.json"), "{ not json", "utf8");
    registerMergeGateProvider("branch-scan-broken", stubProvider("abcdef0123456", "feat/steered"));
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "branch-scan-broken" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.run-unreadable", exitCode: 1 });
    expect(refused.status === "ok" ? "" : refused.message).toContain("broken-run");
  });
});

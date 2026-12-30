import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initRun, runStatus } from "../src/domains/run/index.js";

let tempRoot = "";

afterEach(() => {
  if (tempRoot !== "") rmSync(tempRoot, { recursive: true, force: true });
});

function writeManifest(evidenceDir: string, memos: readonly Record<string, unknown>[]): void {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "manifest.json"), JSON.stringify({ memos }), "utf8");
}

describe("runStatus open memo scope deduplication", () => {
  test("reports the same memo id from different plan evidence scopes", () => {
    tempRoot = mkdtempSync(join(tmpdir(), "mstar-run-status-memo-scope-"));
    const harnessDir = join(tempRoot, "harness");
    initRun({ harnessDir, id: "test-run", base: "abc123", target: "main", mode: "single", plan: null });
    const evidenceDir = join(harnessDir, "evidence", "test-run");
    writeManifest(join(evidenceDir, "plan-a"), [
      { memo_id: "memo-001", status: "open", cp: "CP-A", cp_sha: "sha-a", verdict: "impl-drift", memo_path: "a.md" },
    ]);
    writeManifest(join(evidenceDir, "plan-b"), [
      { memo_id: "memo-001", status: "open", cp: "CP-B", cp_sha: "sha-b", verdict: "impl-drift", memo_path: "b.md" },
    ]);

    const status = runStatus(harnessDir, "test-run");
    const matches = status.verification.openMemos.filter((memo) => memo.memoId === "memo-001");
    expect(matches).toHaveLength(2);
    expect(matches.map((memo) => memo.cp).sort()).toEqual(["CP-A", "CP-B"]);
  });
});

// see packages/cli/test/planboard-cli.test.ts
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bindRemoteAuthority } from "@mstar-harness/engine/collaboration";
import { captureIssue, closeIssue } from "@mstar-harness/engine/application/issue";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeCollaborationStore, initializeStore, resolveCollaborationLocation, type CaptureInput, type StoreContext } from "@mstar-harness/engine/kernel";
import { createRemoteScope, REMOTE_IDS } from "../../engine/src/remote-scope.fixture.js";
import { z } from "zod";
import { runCli, writeFixtureRepoId } from "./harness";

const reportSchema = z.object({
  status: z.string(),
  exitCode: z.number(),
  data: z.object({
    path: z.string().nullable(),
    reviewAfter: z.string().nullable(),
    captured: z.array(z.object({ line: z.number(), issueId: z.string(), reason: z.string() })),
    candidates: z.array(z.object({ line: z.number(), candidate: z.string(), evidence: z.string() })),
    codes: z.array(z.string()),
    findings: z.array(z.object({ code: z.string(), line: z.number().nullable(), storeCode: z.string().optional() })),
  }),
});
const usageSchema = z.object({ status: z.string(), code: z.string(), exitCode: z.number(), message: z.string() });
const report = (stdout: string) => reportSchema.parse(JSON.parse(stdout));

function captureInput(rootCauseKey: string): CaptureInput {
  return {
    title: "Planboard CLI fixture",
    kind: "bug",
    severity: "medium",
    impact: "the board points at nothing",
    acceptance: "the board points at a live issue",
    sourceIdentity: "guides/implementation-notes.md",
    rootCauseKey,
    acceptanceKey: `${rootCauseKey}-accepted`,
    occurrenceKey: `${rootCauseKey}-run`,
    sourceKind: "qc",
    location: "packages/engine/src/planboard.ts:1",
    observedBehavior: "a stale pointer",
    evidence: ["planboard cli fixture"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
  };
}

function storeRevision(target: string | StoreContext): number {
  const context = typeof target === "string" ? { harnessDir: join(target, ".mstar") } : target;
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath, { readOnly: true });
  try {
    return (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
  } finally {
    db.close();
  }
}

function harnessState(harness: string): string {
  const board = join(harness, "planboard.md");
  return JSON.stringify({ files: readdirSync(harness).sort(), board: existsSync(board) ? readFileSync(board, "utf8") : null });
}

function fixtureRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  mkdirSync(join(root, ".mstar"), { recursive: true });
  return root;
}

const HOME = mkdtempSync(join(tmpdir(), "mstar-planboard-cli-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME, { recursive: true, force: true });
});

function runPlanboardCheckUnchanged(cwd: string, harness: string, revTarget: string | StoreContext) {
  const before = harnessState(harness);
  const revision = storeRevision(revTarget);
  const result = runCli(["iteration", "planboard"], { cwd, env: { HOME } });
  expect(result.exitCode).toBe(0);
  expect(harnessState(harness)).toBe(before);
  expect(storeRevision(revTarget)).toBe(revision);
  return report(result.stdout).data;
}

describe("mstar planboard check", () => {
  test("absent board returns clean exit-0 report and writes nothing", async () => {
    const root = fixtureRoot("mstar-planboard-cli-");
    const harness = join(root, ".mstar");
    try {
      await initializeStore({ harnessDir: harness }).then((handle) => handle.close());
      await ensureCollaborationAuthority({ harnessDir: harness });
      const data = runPlanboardCheckUnchanged(root, harness, root);
      expect(data).toEqual({
        path: null,
        reviewAfter: null,
        captured: [],
        candidates: [],
        codes: ["malformed", "stale", "missing", "overdue", "unverified"],
        findings: [],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("each finding class and all together exit 0 and write nothing", async () => {
    const root = fixtureRoot("mstar-planboard-cli-");
    const harness = join(root, ".mstar");
    try {
      await initializeStore({ harnessDir: harness }).then((handle) => handle.close());
      await ensureCollaborationAuthority({ harnessDir: harness });
      const store = { harnessDir: harness };
      const open = await captureIssue(store, captureInput("cli-open"), { operationId: "cli-capture-open", actor: "pm" });
      const closed = await captureIssue(store, captureInput("cli-closed"), { operationId: "cli-capture-closed", actor: "pm" });
      await closeIssue(
        store,
        closed.issueId,
        "resolved",
        { reason: "accepted", references: ["qa/run.md"], alignmentRef: "QA gate: Approve" },
        { operationId: "cli-close-closed", actor: "pm", expectedRevision: closed.revision },
      );

      for (const one of [
        { board: "review_after: 2026-01-01\n## Captured\n- [ ] I-000001 \u2014 todo\n", code: "malformed", line: 3 },
        { board: `review_after: 2099-01-01\n## Captured\n- ${closed.issueId} \u2014 closed\n`, code: "stale", line: 3 },
        { board: "review_after: 2099-01-01\n## Captured\n- I-999999 \u2014 absent\n", code: "missing", line: 3 },
        { board: "review_after: 2020-01-01\n## Candidates\n- ? a candidate \u2014 docs/specs/example.md\n", code: "overdue", line: 3 },
      ]) {
        writeFileSync(join(harness, "planboard.md"), one.board);
        expect(runPlanboardCheckUnchanged(root, harness, root).findings).toEqual([{ code: one.code, line: one.line }]);
      }

      writeFileSync(
        join(harness, "planboard.md"),
        [
          "review_after: 2020-01-01", "", "## Captured",
          `- ${open.issueId} \u2014 still open`,
          `- ${closed.issueId} \u2014 already closed`,
          "- I-999999 \u2014 never captured",
          "- [ ] I-000001 \u2014 a checkbox is not a pointer",
          "", "## Candidates",
          "- ? an overdue candidate \u2014 docs/specs/example.md",
        ].join("\n"),
      );
      const combined = runPlanboardCheckUnchanged(root, harness, root);
      expect(combined.findings).toEqual([
        { code: "stale", line: 5 },
        { code: "missing", line: 6 },
        { code: "malformed", line: 7 },
        { code: "overdue", line: 10 },
      ]);
      expect(combined.captured).toEqual([
        { line: 4, issueId: open.issueId, reason: "still open" },
        { line: 5, issueId: closed.issueId, reason: "already closed" },
        { line: 6, issueId: "I-999999", reason: "never captured" },
      ]);
      expect(combined.candidates).toEqual([{ line: 10, candidate: "an overdue candidate", evidence: "docs/specs/example.md" }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.each([
    {
      name: "remote store without observation reports unverified + malformed + overdue",
      setup: async () => {
        const fixture = createRemoteScope(HOME, "planboard-cli-joint");
        await bindRemoteAuthority(fixture.context(), fixture.batch(fixture.publish()));
        return {
          root: fixture.repo,
          harness: fixture.harness,
          revTarget: fixture.context() as string | StoreContext,
          board: [
            "review_after: 2020-01-01", "", "## Captured",
            `- ${REMOTE_IDS.issueRef} \u2014 an issue this store cannot answer for`,
            "- [ ] I-000001 \u2014 a checkbox is not a pointer",
            "", "## Candidates",
            "- ? an overdue candidate \u2014 docs/specs/example.md",
          ].join("\n"),
          expectedFindings: [
            { code: "unverified", line: 4 },
            { code: "malformed", line: 5 },
            { code: "overdue", line: 8 },
          ],
          expectedCaptured: [{ line: 4, issueId: REMOTE_IDS.issueRef, reason: "an issue this store cannot answer for" }],
          expectedCandidates: [{ line: 8, candidate: "an overdue candidate", evidence: "docs/specs/example.md" }],
        };
      },
    },
    {
      name: "staged local lane reports every issue line as unverified",
      setup: async () => {
        const root = fixtureRoot("mstar-planboard-cli-refused-");
        const harness = join(root, ".mstar");
        await initializeCollaborationStore(resolveCollaborationLocation({ harnessDir: harness }));
        return {
          root,
          harness,
          revTarget: root as string | StoreContext,
          board: "review_after: 2099-01-01\n## Captured\n- I-000001 \u2014 first\n- I-000002 \u2014 second\n",
          expectedFindings: [
            { code: "unverified", line: 3 },
            { code: "unverified", line: 4 },
          ],
          expectedCaptured: [
            { line: 3, issueId: "I-000001", reason: "first" },
            { line: 4, issueId: "I-000002", reason: "second" },
          ],
          expectedCandidates: [],
        };
      },
    },
  ])("$name", async ({ setup }) => {
    const fx = await setup();
    try {
      writeFileSync(join(fx.harness, "planboard.md"), fx.board);
      const data = runPlanboardCheckUnchanged(fx.root, fx.harness, fx.revTarget);
      expect(data.findings.map(({ code, line }) => ({ code, line }))).toEqual(fx.expectedFindings);
      for (const finding of data.findings.filter((f) => f.code === "unverified")) {
        expect(finding.storeCode).toMatch(/^remote\.|^collaboration\./);
      }
      expect(data.captured).toEqual(fx.expectedCaptured);
      expect(data.candidates).toEqual(fx.expectedCandidates);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("unresolved harness refuses without reading stray board; malformed args exit 2", () => {
    const stray = mkdtempSync(join(tmpdir(), "mstar-planboard-cli-noharness-"));
    const repo = fixtureRoot("mstar-planboard-cli-usage-");
    try {
      writeFileSync(join(stray, "planboard.md"), "review_after: 2099-01-01\n## Captured\n- I-000001 \u2014 stray\n");
      const before = readFileSync(join(stray, "planboard.md"), "utf8");
      const refused = runCli(["iteration", "planboard"], { cwd: stray, env: { HOME } });
      expect(refused.exitCode).toBe(1);
      const parsed = usageSchema.parse(JSON.parse(refused.stdout));
      expect(parsed).toMatchObject({ status: "refused", code: "planboard.harness-unresolved", exitCode: 1 });
      expect(parsed.message).toContain("--harness");
      expect(readFileSync(join(stray, "planboard.md"), "utf8")).toBe(before);

      for (const args of [["iteration", "planboard", "verify"], ["iteration", "planboard", "--unknown", "x"]]) {
        const result = runCli(args, { cwd: repo, env: { HOME } });
        expect(result.exitCode).toBe(2);
        expect(usageSchema.parse(JSON.parse(result.stdout)).status).toBe("usage");
      }
    } finally {
      rmSync(stray, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

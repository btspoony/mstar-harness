import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, openCollaborationStore, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "../domains/collaboration/collaboration-remote.js";
import {
  completeSnapshot,
  createRemoteScope,
  partialSnapshot,
  positiveCheck,
  REMOTE_IDS,
  submission,
} from "../remote-scope.fixture.js";
import { IssueError, captureIssue, closeIssue, type CaptureInput, type MutationContext } from "./issue-use-cases.js";
import { remoteIssueRead } from "../domains/collaboration/collaboration-remote-read.js";
import {
  PLANBOARD_FILE,
  checkPlanboard,
  parsePlanboard,
  setRemoteIssueReadForTest,
  type PlanboardFinding,
} from "./planboard.js";
import type { StoreContext } from "../kernel/store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-planboard-test-"));
const HOME = join(ROOT, "home");
mkdirSync(HOME);

let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function board(harnessDir: string, text: string): StoreContext {
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(join(harnessDir, PLANBOARD_FILE), text);
  return { harnessDir };
}

const codes = (findings: readonly PlanboardFinding[]) => findings.map((f) => f.code);
const pairs = (findings: readonly PlanboardFinding[]) => findings.map(({ code, line }) => ({ code, line }));
const triples = (findings: readonly PlanboardFinding[]) =>
  findings.map(({ code, line, issueId, storeCode }) => ({ code, line, issueId, storeCode }));
const parse = (lines: readonly string[]) => parsePlanboard(lines.join("\n"));

describe("planboard grammar", () => {
  test("parses well-formed boards, stable issue refs, ADR records, and bare issue evidence", () => {
    const parsed = parse([
      "review_after: 2026-12-10",
      "",
      "## Captured",
      "",
      "- I-000001 \u2014 unblocks the cutover",
      "- I-000002 \u2014 ordering reason",
      `- ${REMOTE_IDS.issueRef} \u2014 adopted finding`,
      "",
      "## Candidates",
      "",
      "- ? planboard gate \u2014 docs/adr/implemented/architecture/2026-11-26-retire-project-roadmap.md",
      "- ? another candidate \u2014 I-000004",
      "- ? adr record \u2014 2026-11-26-retire-project-roadmap",
      "",
    ]);
    expect(parsed.findings).toEqual([]);
    expect(parsed.reviewAfter).toBe("2026-12-10");
    expect(parsed.issues).toEqual([
      { line: 5, id: "I-000001", reason: "unblocks the cutover" },
      { line: 6, id: "I-000002", reason: "ordering reason" },
      { line: 7, id: REMOTE_IDS.issueRef, reason: "adopted finding" },
    ]);
    expect(parsed.candidates.map((entry) => entry.line)).toEqual([11, 12, 13]);
  });

  test.each([
    ["checkbox line", ["review_after: 2026-12-10", "## Captured", "- [ ] I-000001 \u2014 todo"], [{ code: "malformed", line: 3 }], undefined],
    ["second issue id", ["review_after: 2026-12-10", "## Captured", "- I-000001 \u2014 unblocks I-000002"], [{ code: "malformed", line: 3 }], undefined],
    ["candidate without evidence", ["review_after: 2026-12-10", "## Candidates", "- ? unnamed candidate"], [{ code: "malformed", line: 3 }], undefined],
    ["empty candidate evidence", ["review_after: 2026-12-10", "## Candidates", "- ? unnamed \u2014 "], [{ code: "malformed", line: 3 }], undefined],
    ["candidate prose evidence", ["review_after: 2026-12-10", "## Candidates", "- ? a candidate \u2014 not evidence"], [{ code: "malformed", line: 3 }], undefined],
    ["whitespace candidate text", ["review_after: 2026-12-10", "## Candidates", "- ?    \u2014 docs/specs/example.md"], [{ code: "malformed", line: 3 }], undefined],
    ["candidate second issue id", ["review_after: 2026-12-10", "## Candidates", "- ? I-000001 \u2014 I-000002"], [{ code: "malformed", line: 3 }], undefined],
    ["evidence prose prefix", ["review_after: 2026-12-10", "## Candidates", "- ? a candidate \u2014 see I-000001 for context"], [{ code: "malformed", line: 3 }], { candidates: [] }],
    ["evidence prose suffix", ["review_after: 2026-12-10", "## Candidates", "- ? a candidate \u2014 I-000001 and more"], [{ code: "malformed", line: 3 }], { candidates: [] }],
    ["evidence path prose", ["review_after: 2026-12-10", "## Candidates", "- ? a candidate \u2014 per docs/specs/a.md, plus"], [{ code: "malformed", line: 3 }], { candidates: [] }],
    ["evidence trailing punctuation", ["review_after: 2026-12-10", "## Candidates", "- ? ok \u2014 I-000001;"], [{ code: "malformed", line: 3 }], undefined],
    ["unknown heading closes section", ["review_after: 2026-12-10", "## Captured", "## History", "- I-000001 \u2014 mislaid pointer"], [{ code: "malformed", line: 3 }, { code: "malformed", line: 4 }], { issues: [] }],
    ["repeated section", ["review_after: 2026-12-10", "## Captured", "## Captured"], [{ code: "malformed", line: 3 }], undefined],
    ["issue under Candidates", ["review_after: 2026-12-10", "## Candidates", "- I-000001 \u2014 wrong section"], [{ code: "malformed", line: 3 }], undefined],
    ["candidate under Captured", ["review_after: 2026-12-10", "## Captured", "- ? candidate \u2014 docs/specs/example.md"], [{ code: "malformed", line: 3 }], undefined],
    ["status/history line", ["review_after: 2026-12-10", "## Captured", "status: delivered on 2026-11-01"], [{ code: "malformed", line: 3 }], undefined],
    ["missing review_after", ["## Captured", "- I-000001 \u2014 order"], [{ code: "malformed", line: null }], undefined],
    ["unparsable review_after", ["review_after: 2026-13-40", "## Candidates", "- ? c \u2014 docs/specs/example.md"], [{ code: "malformed", line: null }], undefined],
    ["duplicate review_after", ["review_after: 2026-01-01", "review_after: 2026-12-11", "## Candidates", "- ? a candidate \u2014 docs/specs/example.md"], [{ code: "malformed", line: null }], { reviewAfter: null }],
    ["review_after after heading", ["## Captured", "review_after: 2026-01-01"], [{ code: "malformed", line: null }], { reviewAfter: null }],
  ] as const)("malformed grammar: %s", (_label, lines, expectedFindings, extra) => {
    const parsed = parse(lines);
    expect(pairs(parsed.findings)).toEqual([...expectedFindings]);
    if (extra && "candidates" in extra) expect(parsed.candidates).toEqual([...extra.candidates]);
    if (extra && "issues" in extra) expect(parsed.issues).toEqual([...extra.issues]);
    if (extra && "reviewAfter" in extra) expect(parsed.reviewAfter).toBe(extra.reviewAfter);
  });

  test("a 21st entry in a section is malformed and the first twenty are kept", () => {
    const entries = Array.from({ length: 21 }, (_, index) => `- I-${String(index + 1).padStart(6, "0")} \u2014 order ${index}`);
    const parsed = parse(["review_after: 2026-12-10", "## Captured", ...entries]);
    expect(parsed.issues).toHaveLength(20);
    expect(pairs(parsed.findings)).toEqual([{ code: "malformed", line: 23 }]);
  });
});

async function bindRemote(name: string, snapshot?: "complete" | "partial" | "closed") {
  const fixture = createRemoteScope(ROOT, name);
  const commit = fixture.publish();
  const context = fixture.context();
  await bindRemoteAuthority(context, fixture.batch(commit));
  if (snapshot !== undefined) {
    const check = positiveCheck();
    const base = snapshot === "partial" ? partialSnapshot(check) : completeSnapshot(check);
    const body = snapshot === "closed"
      ? {
        ...base,
        issues: base.issues.map((issue) =>
          issue.mstar === null ? issue : { ...issue, mstar: { ...issue.mstar, fields: { ...issue.mstar.fields, disposition: "resolved" } } },
        ),
      }
      : base;
    await ingestRemoteObservation(context, submission(commit, check, body, 0));
  }
  return context;
}

describe("planboard findings against a store", () => {
  test("absent and empty boards are clean; clean boards still report pointers", async () => {
    const absentDir = join(ROOT, "absent", ".mstar");
    mkdirSync(absentDir, { recursive: true });
    expect(await checkPlanboard({ harnessDir: absentDir })).toEqual({
      path: null, reviewAfter: null, captured: [], candidates: [], findings: [],
    });

    const emptyCtx = board(join(ROOT, "empty", ".mstar"), "review_after: 2099-01-01\n");
    expect(await checkPlanboard(emptyCtx)).toEqual({
      path: join(emptyCtx.harnessDir, PLANBOARD_FILE), reviewAfter: "2099-01-01", captured: [], candidates: [], findings: [],
    });

    const futureCtx = board(join(ROOT, "future", ".mstar"), [
      "review_after: 2099-01-01", "## Candidates", "- ? a candidate \u2014 docs/specs/example.md",
    ].join("\n"));
    expect((await checkPlanboard(futureCtx, { today: "2026-06-01" })).findings).toEqual([]);

    const context = await liveStore("pointers");
    const open = await captureIssue(context, captureInput("pointers-open"), mutation("capture-pointing"));
    board(context.harnessDir, [
      "review_after: 2099-01-01", "## Captured", `- ${open.issueId} \u2014 the order the PM intends`,
      "## Candidates", "- ? a later candidate \u2014 docs/specs/example.md",
    ].join("\n"));
    const result = await checkPlanboard(context, { today: "2026-06-01" });
    expect(result.findings).toEqual([]);
    expect(result.captured).toEqual([{ line: 3, issueId: open.issueId, reason: "the order the PM intends" }]);
    expect(result.candidates).toEqual([{ line: 5, candidate: "a later candidate", evidence: "docs/specs/example.md" }]);
  });

  test("malformed line is unread, refused store yields unverified per line, and invalid dates decide no overdue", async () => {
    const malformed = board(join(ROOT, "malformed", ".mstar"), ["review_after: 2099-01-01", "## Captured", "- [ ] I-000001 \u2014 todo"].join("\n"));
    expect(pairs((await checkPlanboard(malformed)).findings)).toEqual([{ code: "malformed", line: 3 }]);

    const refused = board(join(ROOT, "refused", ".mstar"), [
      "review_after: 2099-01-01", "## Captured", "- I-000001 \u2014 first", "- I-000002 \u2014 second",
    ].join("\n"));
    const refusedResult = await checkPlanboard(refused);
    expect(codes(refusedResult.findings)).toEqual(["unverified", "unverified"]);
    expect(refusedResult.findings.map((f) => f.line)).toEqual([3, 4]);
    for (const finding of refusedResult.findings) expect(finding.storeCode).toMatch(/^collaboration\./);

    const badDates: Array<[string, readonly string[]]> = [
      ["baddate", ["review_after: not-a-date", "## Candidates", "- ? a candidate \u2014 docs/specs/example.md"]],
      ["duplicate", ["review_after: 2020-01-01", "review_after: 2020-01-02", "## Candidates", "- ? a candidate \u2014 docs/specs/example.md"]],
      ["misplaced", ["## Candidates", "review_after: 2020-01-01", "- ? a candidate \u2014 docs/specs/example.md"]],
    ];
    for (const [name, text] of badDates) {
      const result = await checkPlanboard(board(join(ROOT, name, ".mstar"), text.join("\n")), { today: "2026-06-01" });
      expect(codes(result.findings)).toEqual(["malformed"]);
      expect(result.reviewAfter).toBeNull();
    }
  });

  test("open, stale and missing issue lines report the right finding, and overdue follows `review_after`", async () => {
    const context = await liveStore("live");
    const open = await captureIssue(context, captureInput("planboard-open"), mutation("capture-open"));
    const closed = await captureIssue(context, captureInput("planboard-closed"), mutation("capture-closed"));
    await closeIssue(
      context,
      closed.issueId,
      "resolved",
      { reason: "accepted", references: ["qa/run.md"], alignmentRef: "QA gate: Approve" },
      { ...mutation("close-closed"), expectedRevision: closed.revision },
    );
    board(context.harnessDir, [
      "review_after: 2026-01-01", "", "## Captured",
      `- ${open.issueId} \u2014 still open`,
      `- ${closed.issueId} \u2014 already closed`,
      "- I-999999 \u2014 never captured", "", "## Candidates",
      "- ? an overdue candidate \u2014 docs/specs/example.md",
    ].join("\n"));
    expect(pairs((await checkPlanboard(context, { today: "2026-06-01" })).findings)).toEqual([
      { code: "stale", line: 5 },
      { code: "missing", line: 6 },
      { code: "overdue", line: 9 },
    ]);
  });

  test("a stable reference resolves against the local store that holds it", async () => {
    const context = await liveStore("local-ref");
    const captured = await captureIssue(context, captureInput("local-ref-open"), mutation("capture-local-ref"));
    const store = await openCollaborationStore(context, "read");
    const issueRef = (() => {
      try {
        return (store.db.prepare("select issue_ref from issues where id = ?").get(captured.issueId) as { issue_ref: string }).issue_ref;
      } finally {
        store.close();
      }
    })();
    board(context.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${issueRef} \u2014 written in remote mode, read locally`].join("\n"));
    expect((await checkPlanboard(context)).findings).toEqual([]);

    board(context.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${REMOTE_IDS.secondIssueRef} \u2014 not in this lane`].join("\n"));
    expect(pairs((await checkPlanboard(context)).findings)).toEqual([{ code: "missing", line: 3 }]);
  });

  test("a lane-level refusal answers every issue line from one read", async () => {
    const context = await liveStore("lane-once");
    const first = await captureIssue(context, captureInput("lane-a"), mutation("capture-lane-a"));
    const second = await captureIssue(context, captureInput("lane-b"), mutation("capture-lane-b"));
    board(context.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${first.issueId} \u2014 first`, `- ${second.issueId} \u2014 second`].join("\n"));
    const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      db.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      db.close();
    }
    expect((await checkPlanboard(context)).findings.map(({ code, line, storeCode }) => ({ code, line, storeCode }))).toEqual([
      { code: "unverified", line: 3, storeCode: "collaboration.not-active" },
      { code: "unverified", line: 4, storeCode: "collaboration.not-active" },
    ]);
  });

  test("a remote lane-level refusal answers every line from one open, without a per-id reopen", async () => {
    const context = await bindRemote("planboard-remote-once");
    board(context.harnessDir, [
      "review_after: 2099-01-01", "## Captured",
      `- ${REMOTE_IDS.issueRef} \u2014 first`,
      `- ${REMOTE_IDS.secondIssueRef} \u2014 second`,
      "- I-000001 \u2014 third, a display id no remote snapshot addresses",
    ].join("\n"));
    const findings = (await checkPlanboard(context)).findings;
    expect(pairs(findings)).toEqual([
      { code: "unverified", line: 3 },
      { code: "unverified", line: 4 },
      { code: "unverified", line: 5 },
    ]);
    const unique = new Set(findings.map((f) => f.storeCode));
    expect(unique.size).toBe(1);
    expect([...unique][0]).toMatch(/^remote\.|^collaboration\./);
  }, { timeout: 30_000 });

  test("a remote board line reports open, missing, and stale from the admitted snapshot", async () => {
    const context = await bindRemote("planboard-remote", "complete");
    board(context.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${REMOTE_IDS.issueRef} \u2014 open in the admitted snapshot`].join("\n"));
    expect((await checkPlanboard(context)).findings).toEqual([]);
    board(context.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${REMOTE_IDS.secondIssueRef} \u2014 absent from this snapshot`].join("\n"));
    expect(pairs((await checkPlanboard(context)).findings)).toEqual([{ code: "missing", line: 3 }]);

    const closedCtx = await bindRemote("planboard-refixture", "closed");
    board(closedCtx.harnessDir, ["review_after: 2099-01-01", "## Captured", `- ${REMOTE_IDS.issueRef} \u2014 delivered already`].join("\n"));
    const findings = (await checkPlanboard(closedCtx)).findings;
    expect(pairs(findings)).toEqual([{ code: "stale", line: 3 }]);
    expect(findings[0]!.issueId).toBe(REMOTE_IDS.issueRef);
  }, { timeout: 30_000 });

  test("a remote per-id refusal answers only its own line and the loop keeps resolving", async () => {
    const context = await bindRemote("planboard-remote-per-id", "partial");
    board(context.harnessDir, [
      "review_after: 2099-01-01", "## Captured",
      `- ${REMOTE_IDS.issueRef} \u2014 blocks on the declared stream gap`,
      "- I-000001 \u2014 a display id no remote snapshot addresses",
    ].join("\n"));
    expect(triples((await checkPlanboard(context)).findings)).toEqual([
      { code: "unverified", line: 3, issueId: REMOTE_IDS.issueRef, storeCode: "collaboration.observation-incomplete" },
      { code: "unverified", line: 4, issueId: "I-000001", storeCode: "issue.scope-refused" },
    ]);
  }, { timeout: 30_000 });

  test("a per-id refusal is followed by lines the admitted snapshot does resolve", async () => {
    const context = await bindRemote("planboard-remote-after-refusal", "complete");
    const refusal = new IssueError("issue.ambiguous-identity", "the observer's identity does not own this issue");
    setRemoteIssueReadForTest((view, id) => {
      if (id === "I-000001") throw refusal;
      return remoteIssueRead(view, id);
    });
    try {
      board(context.harnessDir, [
        "review_after: 2099-01-01", "## Captured",
        "- I-000001 \u2014 a per-id refusal no later line may inherit",
        `- ${REMOTE_IDS.issueRef} \u2014 open in the admitted snapshot`,
        "- mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc \u2014 a reference the snapshot lacks",
      ].join("\n"));
      expect(triples((await checkPlanboard(context)).findings)).toEqual([
        { code: "unverified", line: 3, issueId: "I-000001", storeCode: "issue.ambiguous-identity" },
        { code: "missing", line: 5, issueId: "mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc", storeCode: undefined },
      ]);
    } finally {
      setRemoteIssueReadForTest(undefined);
    }
  }, { timeout: 30_000 });

  test("a lane-level refusal raised inside the per-id loop answers the remaining lines", async () => {
    const context = await bindRemote("planboard-remote-lane-in-loop");
    board(context.harnessDir, [
      "review_after: 2099-01-01", "## Captured",
      "- I-000001 \u2014 a display id, answered on its own line before the lane refusal",
      `- ${REMOTE_IDS.issueRef} \u2014 a reference read that requires an observation`,
      "- I-000002 \u2014 a display id, which would refuse on its own rule if it were read",
    ].join("\n"));
    expect(triples((await checkPlanboard(context)).findings)).toEqual([
      { code: "unverified", line: 3, issueId: "I-000001", storeCode: "issue.scope-refused" },
      { code: "unverified", line: 4, issueId: REMOTE_IDS.issueRef, storeCode: "remote.unavailable" },
      { code: "unverified", line: 5, issueId: "I-000002", storeCode: "remote.unavailable" },
    ]);
  }, { timeout: 30_000 });
});

function captureInput(rootCauseKey: string): CaptureInput {
  return {
    title: "Planboard fixture issue",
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
    evidence: ["planboard fixture"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
  };
}

const mutation = (operationId: string): MutationContext => ({ operationId, actor: "pm" });

async function liveStore(name: string): Promise<StoreContext> {
  const checkoutRoot = join(ROOT, name);
  mkdirSync(checkoutRoot, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${basename(checkoutRoot)}.git`], { cwd: checkoutRoot });
  execFileSync("git", ["config", `url.${checkoutRoot}.insteadOf`, `https://github.com/acme/${basename(checkoutRoot)}.git`], { cwd: checkoutRoot });
  writeFileSync(join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");
  const context: StoreContext = { harnessDir: join(checkoutRoot, ".mstar") };
  mkdirSync(context.harnessDir, { recursive: true });
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
  return context;
}

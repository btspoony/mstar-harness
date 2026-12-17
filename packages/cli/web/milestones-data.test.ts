/** see packages/cli/web/milestones-data.test.ts - The host's envelope handling for repository Milestones: a degraded read is its own arm, never a flattened null, and every request stays repository-scoped without `/api/projects`. */
import { describe, expect, test } from "bun:test";
import type { MilestoneRead } from "@mstar-harness/engine/kernel";

import {
  MILESTONES_PATH,
  MILESTONE_WRITE_PATH,
  applyMilestoneFollowUp,
  milestoneWriteFollowUp,
  milestoneWriteStarted,
  readMilestones,
  writeMilestone,
  type MilestonePageState,
} from "./milestones-data";

const projection = {
  observed: true,
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const partialObservation = {
  scope: { kind: "query" as const, key: "milestones:repository" },
  completeness: "partial" as const,
  asOf: "2026-11-21T00:00:00.000Z",
  authority: { repoKey: "github.com/acme/repo", mode: "local" as const, storeId: "store-a", epoch: 1 },
  revision: 3,
  code: "collaboration.observation-incomplete",
};

const milestoneRead = (over: Partial<MilestoneRead> = {}): MilestoneRead => ({
  milestones: [
    {
      milestoneId: "9f2c4a10",
      name: "Release the shared layer",
      effortSessions: 12,
      status: "active",
      ordinal: 0,
      revision: 2,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-02T00:00:00.000Z",
      totalIssues: 10,
      openIssues: 4,
      resolvedIssues: 6,
      otherRetiredIssues: 0,
    },
  ],
  issues: [
    { id: "I-000870", title: "Tone disagrees", acceptance: "", disposition: "open", revision: 1, milestoneId: "9f2c4a10" },
  ],
  unassignedIssues: 3,
  ...over,
});

/** see packages/engine/src/application/store-read.ts - the standalone milestone view's envelope. */
const milestonesEnvelope = (data: MilestoneRead, extra: Record<string, unknown> = {}) => ({
  data,
  projection,
  storeRevision: 41,
  collaboration: null,
  execution: null,
  ...extra,
});

const okFetch = (data: MilestoneRead, extra: Record<string, unknown> = {}, seen?: string[]) =>
  (async (input: string | URL | Request) => {
    seen?.push(String(input));
    return new Response(JSON.stringify(milestonesEnvelope(data, extra)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;

describe("the repository milestone read", () => {
  test("the read asks the bare repository milestone route", async () => {
    const seen: string[] = [];
    const result = await readMilestones(okFetch(milestoneRead(), {}, seen));
    expect(result.status).toBe("ready");
    expect(seen).toEqual([MILESTONES_PATH]);
    expect(seen[0]).not.toContain("project=");
    expect(seen[0]).not.toContain("?");
  });

  test("a populated read resolves the populated arm and the store revision", async () => {
    const result = await readMilestones(okFetch(milestoneRead()));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.storeRevision).toBe(41);
    expect(result.milestones.kind).toBe("populated");
    if (result.milestones.kind !== "populated") return;
    expect(result.milestones.value.milestones.map((milestone) => milestone.name)).toEqual(["Release the shared layer"]);
    expect(result.milestones.value.unassignedIssues).toBe(3);
  });

  test("an empty milestone set is the empty arm, not an absence", async () => {
    const ok = okFetch(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 }));
    expect(await readMilestones(ok)).toMatchObject({ status: "ready", milestones: { kind: "empty" } });
  });

  test("a degraded read keeps the store's refusal as an error", async () => {
    const degraded = (async () =>
      new Response(
        JSON.stringify({ error: { code: "collaboration.not-initialized", message: "the milestone read could not be completed" } }),
        { status: 503, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;
    expect(await readMilestones(degraded)).toMatchObject({
      status: "error",
      message: "the milestone read could not be completed",
    });
  });

  test("a required collaboration gap is a failure, never an empty board", async () => {
    const gapped = okFetch(milestoneRead(), { collaboration: partialObservation });
    expect(await readMilestones(gapped)).toMatchObject({ status: "error" });
  });

  test("a refusal is a failure, not an absence", async () => {
    const refused = (async () =>
      new Response(JSON.stringify({ error: { code: "store.not-active", message: "the store is staged" } }), {
        status: 503,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    expect(await readMilestones(refused)).toEqual({ status: "error", message: "the store is staged" });
  });
});

describe("the repository milestone write channel", () => {
  /** see packages/cli/web/milestones-data.test.ts - A fetch that records the request and answers one settled response. */
  const recording = (answer: { status: number; body: unknown }) => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
      });
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };

  test("the create write posts the verb, input, revision and operation id without projectId", async () => {
    const write = recording({ status: 200, body: { data: { milestoneId: "m-new", revision: 1 } } });
    const result = await writeMilestone(write.fetchImpl, {
      verb: "create",
      input: { name: "New milestone", effortSessions: null, ordinal: 1 },
      operationId: "op-1",
      expectedStoreRevision: 41,
    });
    expect(result.status).toBe("ok");
    expect(write.calls[0]).toEqual({
      url: MILESTONE_WRITE_PATH,
      method: "POST",
      body: {
        verb: "create",
        input: { name: "New milestone", effortSessions: null, ordinal: 1 },
        operationId: "op-1",
        expectedStoreRevision: 41,
      },
    });
    expect("projectId" in (write.calls[0]?.body ?? {})).toBe(false);
  });

  test("a stale observation is refused with the store's own revision-conflict, never a silent success", async () => {
    const write = recording({
      status: 500,
      body: { error: { code: "milestone.revision-conflict", message: "[milestone.revision-conflict] the store moved" } },
    });
    const result = await writeMilestone(write.fetchImpl, {
      verb: "update",
      milestoneId: "9f2c4a10",
      patch: { name: "Renamed" },
      operationId: "op-2",
      expectedStoreRevision: 12,
    });
    expect(result).toMatchObject({ status: "refused", code: "milestone.revision-conflict" });
    if (result.status !== "refused") return;
    expect(result.message).toContain("milestone.revision-conflict");
    expect("projectId" in (write.calls[0]?.body ?? {})).toBe(false);
  });

  test("a transport failure is its own code, so a retry can keep its operation id", async () => {
    const failing = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const result = await writeMilestone(failing, {
      verb: "remove",
      milestoneId: "9f2c4a10",
      operationId: "op-3",
      expectedStoreRevision: 12,
    });
    expect(result).toMatchObject({ status: "refused", code: "transport-error" });
  });

  test("an assignment carries the issue's own revision beside the store revision, with no projectId", async () => {
    const write = recording({ status: 200, body: { data: { changed: true } } });
    await writeMilestone(write.fetchImpl, {
      verb: "assign",
      issueId: "I-000870",
      milestoneId: "9f2c4a10",
      issueRevision: 3,
      operationId: "op-4",
      expectedStoreRevision: 41,
    });
    expect(write.calls[0]?.body).toMatchObject({
      verb: "assign",
      issueId: "I-000870",
      milestoneId: "9f2c4a10",
      issueRevision: 3,
      expectedStoreRevision: 41,
    });
    expect("projectId" in (write.calls[0]?.body ?? {})).toBe(false);
  });
});

describe("the page's conflict policy (the production re-read and draft rules)", () => {
  const accepted = { status: "ok" as const, receipt: null };

  test("an accepted write re-reads the milestones and CLEARS the draft", () => {
    expect(milestoneWriteFollowUp({ verb: "update" }, accepted)).toEqual({
      reloadOverview: true,
      refreshIssues: false,
      keepDraft: false,
      refusal: null,
      retainOperation: false,
    });
  });

  test("a revision conflict re-reads the milestones and KEEPS the typed draft", () => {
    const conflict = milestoneWriteFollowUp(
      { verb: "update" },
      { status: "refused", code: "milestone.revision-conflict", message: "[milestone.revision-conflict] moved" },
    );
    expect(conflict.reloadOverview).toBe(true);
    expect(conflict.keepDraft).toBe(true);
    expect(conflict.refusal).toContain("milestone.revision-conflict");
    expect(conflict.retainOperation).toBe(false);
  });

  test("an input refusal neither re-reads nor drops the draft", () => {
    const refused = milestoneWriteFollowUp(
      { verb: "create" },
      { status: "refused", code: "milestone.invalid-input", message: "[milestone.invalid-input] bad name" },
    );
    expect(refused.reloadOverview).toBe(false);
    expect(refused.keepDraft).toBe(true);
    expect(refused.refusal).toContain("invalid-input");
  });

  test("an ambiguous transport failure keeps the operation for a replay and does not re-read", () => {
    const ambiguous = milestoneWriteFollowUp(
      { verb: "create" },
      { status: "refused", code: "transport-error", message: "unreachable" },
    );
    expect(ambiguous.reloadOverview).toBe(false);
    expect(ambiguous.retainOperation).toBe(true);
    expect(ambiguous.keepDraft).toBe(true);
  });

  test("the page-state transition performs the follow-up: reload, refresh, verdict, operation", () => {
    const start: MilestonePageState = {
      overviewReloadToken: 3,
      issuesRefreshToken: 1,
      writes: { busy: false, refusal: null, keepDraft: undefined },
      operationPending: false,
    };
    const inFlight = milestoneWriteStarted(start);
    expect(inFlight).toMatchObject({ writes: { busy: true, refusal: null, keepDraft: undefined }, operationPending: true });

    const conflict = applyMilestoneFollowUp(
      inFlight,
      milestoneWriteFollowUp(
        { verb: "update" },
        { status: "refused", code: "milestone.revision-conflict", message: "[milestone.revision-conflict] moved" },
      ),
    );
    expect(conflict.overviewReloadToken).toBe(start.overviewReloadToken + 1);
    expect(conflict.issuesRefreshToken).toBe(start.issuesRefreshToken);
    expect(conflict.writes).toEqual({ busy: false, refusal: "[milestone.revision-conflict] moved", keepDraft: true });
    expect(conflict.operationPending).toBe(false);

    const acceptedUpdate = applyMilestoneFollowUp(inFlight, milestoneWriteFollowUp({ verb: "update" }, accepted));
    expect(acceptedUpdate.overviewReloadToken).toBe(start.overviewReloadToken + 1);
    expect(acceptedUpdate.writes).toEqual({ busy: false, refusal: null, keepDraft: false });
    expect(acceptedUpdate.operationPending).toBe(false);

    const refused = applyMilestoneFollowUp(
      inFlight,
      milestoneWriteFollowUp({ verb: "create" }, { status: "refused", code: "milestone.invalid-input", message: "bad name" }),
    );
    expect(refused.overviewReloadToken).toBe(start.overviewReloadToken);
    expect(refused.issuesRefreshToken).toBe(start.issuesRefreshToken);
    expect(refused.writes).toEqual({ busy: false, refusal: "bad name", keepDraft: true });
    expect(refused.operationPending).toBe(false);

    const ambiguous = applyMilestoneFollowUp(
      inFlight,
      milestoneWriteFollowUp({ verb: "create" }, { status: "refused", code: "transport-error", message: "unreachable" }),
    );
    expect(ambiguous.overviewReloadToken).toBe(start.overviewReloadToken);
    expect(ambiguous.writes.keepDraft).toBe(true);
    expect(ambiguous.operationPending).toBe(true);

    const assigned = applyMilestoneFollowUp(inFlight, milestoneWriteFollowUp({ verb: "assign" }, accepted));
    expect(assigned.issuesRefreshToken).toBe(start.issuesRefreshToken + 1);
    expect(assigned.overviewReloadToken).toBe(start.overviewReloadToken + 1);
  });

  test("only an assignment refreshes the issues list/picker", () => {
    expect(milestoneWriteFollowUp({ verb: "assign" }, accepted).refreshIssues).toBe(true);
    for (const verb of ["create", "update", "remove"] as const) {
      expect(milestoneWriteFollowUp({ verb }, accepted).refreshIssues).toBe(false);
    }
    expect(
      milestoneWriteFollowUp({ verb: "assign" }, { status: "refused", code: "milestone.revision-conflict", message: "moved" })
        .refreshIssues,
    ).toBe(true);
    expect(
      milestoneWriteFollowUp({ verb: "assign" }, { status: "refused", code: "milestone.invalid-input", message: "bad" })
        .refreshIssues,
    ).toBe(false);
  });
});

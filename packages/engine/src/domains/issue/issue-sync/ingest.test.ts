import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../../../kernel/collaboration-identity.js";
import { initializeCollaborationStore } from "../../../kernel/collaboration-store.js";
import { busyTimeoutMs, connect, type StoreDb } from "../../../kernel/store-db.js";
import { readItem } from "../issue-sync.js";
import { ingestRecords, type IngestContext } from "./ingest.js";
import type { LinearFacetMapping as IngestMapping } from "../../../kernel/mstarc.js";
import { encodeMarker } from "./marker.js";
import type { ProviderItem } from "./provider.js";
import { planItem, reconcileWith, recordResults, selectPushCandidates, type PushContext } from "./push.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-ingest-test-"));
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

const REPO = "acme/widgets";
const AUTHOR = "Ada Lovelace <ada@example.com>";
const UPDATED = "2026-11-19T12:00:00.000Z";

async function openedStore(name: string): Promise<{ db: StoreDb; close: () => void }> {
  const harnessDir = mkdtempSync(join(ROOT, name));
  const checkoutRoot = join(harnessDir, "checkout");
  mkdirSync(checkoutRoot, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Ingest Test"], { cwd: checkoutRoot });
  execFileSync("git", ["config", "user.email", "ingest@example.test"], { cwd: checkoutRoot });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${basename(harnessDir)}.git`], {
    cwd: checkoutRoot,
  });
  execFileSync(
    "git",
    ["config", `url.${checkoutRoot}.insteadOf`, `https://github.com/acme/${basename(harnessDir)}.git`],
    { cwd: checkoutRoot },
  );
  writeFileSync(join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=mirror\n");
  const location = resolveCollaborationLocation({ harnessDir, checkoutRoot });
  await initializeCollaborationStore(location);
  const flip = new DatabaseSync(location.dbPath);
  try {
    flip.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    flip.close();
  }
  const db = await connect(location.dbPath, "write", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  db.exec("begin immediate");
  return {
    db,
    close: () => {
      try {
        db.exec("commit");
      } finally {
        db.close();
      }
    },
  };
}

function fixtureIssueRef(id: string): string {
  return `mstar:issue:00000000-0000-4000-8000-${id.replace(/\D/g, "").padStart(12, "0").slice(-12)}`;
}

function addIssue(db: StoreDb, id: string): void {
  db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
      " values (?, ?, 'bug', 'high', 'open', 'impact body', 'acceptance body', 'now', 'now', ?, ?)",
  ).run(id, "Issue " + id, "sync-issue-" + id, fixtureIssueRef(id));
}

function ingestContext(overrides: Partial<IngestContext> = {}): IngestContext {
  return { identity: { repo: REPO, author: AUTHOR }, ...overrides };
}

function pushContext(): PushContext {
  return { identity: { repo: REPO, author: AUTHOR } };
}

function marker(localId: string, overrides: { repo?: string; author?: string } = {}): string {
  return encodeMarker({ repo: overrides.repo ?? REPO, localId, author: overrides.author ?? AUTHOR });
}

function record(externalId: string, description: string, overrides: Partial<ProviderItem> = {}): ProviderItem {
  return {
    externalId,
    title: "remote title",
    description,
    state: "Todo",
    priority: "2",
    labels: ["bug"],
    updatedAt: UPDATED,
    url: "https://linear.app/acme/issue/" + externalId,
    ...overrides,
  };
}

function pushRow(db: StoreDb, localId: string) {
  return readItem(db, { direction: "push", localId });
}

function pushAndRecord(
  db: StoreDb,
  localId: string,
  externalId: string,
  mapping?: IngestMapping,
): ProviderItem {
  const push = { ...pushContext(), ...(mapping === undefined ? {} : { mapping }) };
  const candidate = selectPushCandidates(db).find((entry) => entry.localId === localId)!;
  const outcome = planItem(db, push, candidate);
  if (outcome.outcome !== "planned") throw new Error("expected a plan for " + localId);
  recordResults(db, push, [{ localId, outcome: "confirmed", externalId }]);
  const payload = outcome.plan.payload;
  return {
    externalId,
    title: payload.title,
    description: payload.description,
    state: payload.state,
    priority: String(payload.priority),
    labels: [...(payload.labels ?? [])],
    updatedAt: UPDATED,
    url: "https://linear.app/acme/issue/" + externalId,
  };
}

describe("ingestRecords", () => {
  test("an exact marker on an existing local issue associates it, writing the ledger only", async () => {
    const { db, close } = await openedStore("associate");
    try {
      addIssue(db, "I-000801");
      const before = db.prepare("select title, updated_at from issues where id = 'I-000801'").get();
      const report = ingestRecords(db, ingestContext(), [record("LIN-1", "body\n\n" + marker("I-000801"))]);
      expect(report.associated).toEqual([
        { localId: "I-000801", externalId: "LIN-1", url: "https://linear.app/acme/issue/LIN-1" },
      ]);
      expect(report.drift).toEqual([]);
      expect(pushRow(db, "I-000801")).toMatchObject({
        itemState: "applied",
        externalId: "LIN-1",
        lastRemoteUpdatedAt: UPDATED,
      });
      // why: No local issue was created, updated or closed.
      expect(db.prepare("select title, updated_at from issues where id = 'I-000801'").get()).toEqual(before);
      expect((db.prepare("select count(*) as n from issues").get() as { n: number }).n).toBe(1);
    } finally {
      close();
    }
  });

  test("remote content equal to the last confirmed payload is associated without drift", async () => {
    const { db, close } = await openedStore("no-drift");
    try {
      addIssue(db, "I-000811");
      const pushed = pushAndRecord(db, "I-000811", "LIN-11");
      const report = ingestRecords(db, ingestContext(), [pushed]);
      expect(report.drift).toEqual([]);
      expect(report.associated).toHaveLength(1);
      expect(pushRow(db, "I-000811")).toMatchObject({ itemState: "applied", externalId: "LIN-11" });
    } finally {
      close();
    }
  });

  test("remote content that differs from the last pushed payload is reported as drift", async () => {
    const { db, close } = await openedStore("drift");
    try {
      addIssue(db, "I-000821");
      const pushed = pushAndRecord(db, "I-000821", "LIN-21");
      const hashBefore = pushRow(db, "I-000821")!.lastRequestHash;
      const edited = { ...pushed, title: "edited in Linear", updatedAt: "2026-11-19T13:00:00.000Z" };
      const report = ingestRecords(db, ingestContext(), [edited]);
      expect(report.associated).toEqual([]);
      expect(report.drift).toHaveLength(1);
      expect(report.drift[0]!.localId).toBe("I-000821");
      expect(report.drift[0]!.cause).toContain("differs from the payload mstar last pushed");
      // why: Association is still recorded, and the local proof is not rewritten.
      const after = pushRow(db, "I-000821")!;
      expect(after).toMatchObject({ itemState: "applied", externalId: "LIN-21" });
      expect(after.lastRequestHash).toBe(hashBefore);
      expect(after.lastRemoteUpdatedAt).toBe("2026-11-19T13:00:00.000Z");
    } finally {
      close();
    }
  });

  test("another author's marker in the same repository is foreign: reported, never written", async () => {
    const { db, close } = await openedStore("foreign");
    try {
      addIssue(db, "I-000831");
      const report = ingestRecords(db, ingestContext(), [
        record("LIN-31", "body\n\n" + marker("I-000831", { author: "Bo <bo@example.test>" })),
      ]);
      expect(report.foreign).toHaveLength(1);
      expect(report.foreign[0]!.cause).toContain("Bo <bo@example.test>");
      expect(report.associated).toEqual([]);
      expect(pushRow(db, "I-000831")).toBeNull();
    } finally {
      close();
    }
  });

  test("a marker naming an unknown local issue is an orphan: reported, never written", async () => {
    const { db, close } = await openedStore("orphan");
    try {
      const report = ingestRecords(db, ingestContext(), [record("LIN-41", "body\n\n" + marker("I-999999"))]);
      expect(report.orphan).toHaveLength(1);
      expect(report.orphan[0]!.localId).toBe("I-999999");
      expect(report.orphan[0]!.cause).toContain("does not hold");
      expect(pushRow(db, "I-999999")).toBeNull();
    } finally {
      close();
    }
  });

  test("an unmarked, a legacy-marked and another repository's issue are all unmanaged", async () => {
    const { db, close } = await openedStore("unmanaged");
    try {
      addIssue(db, "I-000841");
      const report = ingestRecords(db, ingestContext(), [
        record("LIN-51", "## Impact\n\nno marker at all"),
        record("LIN-52", "body\n\n<!-- mstar-sync: acme/ENG/store-alpha/I-000841 -->"),
        record("LIN-53", "body\n\n" + marker("I-000841", { repo: "acme/other" })),
      ]);
      expect(report.unmanaged.map((entry) => entry.externalId)).toEqual(["LIN-51", "LIN-52", "LIN-53"]);
      expect(report.unmanaged[2]!.cause).toContain("acme/other");
      expect(report.associated).toEqual([]);
      expect(pushRow(db, "I-000841")).toBeNull();
    } finally {
      close();
    }
  });

  test("a second remote issue claiming one local issue is reported instead of overwriting the identity", async () => {
    const { db, close } = await openedStore("conflict");
    try {
      addIssue(db, "I-000851");
      const pushed = pushAndRecord(db, "I-000851", "LIN-61");
      const second = { ...pushed, externalId: "LIN-62" };
      const report = ingestRecords(db, ingestContext(), [pushed, second]);
      expect(report.associated.map((entry) => entry.externalId)).toEqual(["LIN-61"]);
      expect(report.drift.map((entry) => entry.externalId)).toEqual(["LIN-62"]);
      expect(report.drift[0]!.cause).toContain("two remote issues claim one local issue");
      // why: The recorded identity is the one mstar confirmed, not the later claim.
      expect(pushRow(db, "I-000851")!.externalId).toBe("LIN-61");
    } finally {
      close();
    }
  });

  test("a rejected claim does not move the ledger watermark", async () => {
    const { db, close } = await openedStore("conflict-no-write");
    try {
      addIssue(db, "I-000852");
      const pushed = pushAndRecord(db, "I-000852", "LIN-61");
      const before = pushRow(db, "I-000852")!;
      expect(before).toMatchObject({ itemState: "applied", externalId: "LIN-61" });

      // why: A second remote issue carrying the same marker is the identity conflict;
      // it is reported, and NOTHING about it is recorded - not even a revision.
      const second = { ...pushed, externalId: "LIN-62", updatedAt: "2026-11-20T09:00:00.000Z" };
      const report = ingestRecords(db, ingestContext(), [second]);
      expect(report.drift).toHaveLength(1);
      expect(report.drift[0]!.cause).toContain("Nothing was written");
      const after = pushRow(db, "I-000852")!;
      expect(after).toEqual(before);
    } finally {
      close();
    }
  });

  test("re-ingesting the same record is an idempotent no-op", async () => {
    // why: The reported defect: the first ingest opens the cycle and records the
    // identity, and the second reused that claim receipt with a different request
    // (the identity was already on the row), so the ledger refused it as an
    // operation conflict and the whole run aborted.
    const { db, close } = await openedStore("ingest-repeat");
    try {
      addIssue(db, "I-000871");
      const first = record("LIN-81", "body\n\n" + marker("I-000871"));
      const opening = ingestRecords(db, ingestContext(), [first]);
      expect(opening.associated).toHaveLength(1);
      expect(opening.drift).toEqual([]);
      const settled = pushRow(db, "I-000871")!;
      const second = ingestRecords(db, ingestContext(), [first]);
      expect(second.associated).toHaveLength(1);
      expect(second.drift).toEqual([]);
      expect(pushRow(db, "I-000871")).toEqual(settled);
    } finally {
      close();
    }
  });

  test("a marker naming an existing repository issue associates in repository scope", async () => {
    const { db, close } = await openedStore("ingest-repository-scope");
    try {
      addIssue(db, "I-000872");
      const report = ingestRecords(db, ingestContext(), [record("LIN-82", "body\n\n" + marker("I-000872"))]);
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000872"]);
      expect(report.orphan).toEqual([]);
      expect(pushRow(db, "I-000872")).toMatchObject({ itemState: "applied", externalId: "LIN-82" });
    } finally {
      close();
    }
  });

  test("an association the ledger row cannot take is reported, and the run continues", async () => {
    // why: A released create lands in `failed`; the remote request it was released for
    // may still arrive. That is the operator's call to make with --adopt, not a
    // whole-run abort that would also drop the next record.
    const { db, close } = await openedStore("ingest-failed-row");
    try {
      addIssue(db, "I-000873");
      addIssue(db, "I-000874");
      const push = pushContext();
      const candidate = selectPushCandidates(db).find((entry) => entry.localId === "I-000873")!;
      planItem(db, push, candidate);
      recordResults(db, push, [{ localId: "I-000873", outcome: "ambiguous", cause: "connection closed" }]);
      reconcileWith(db, push, [], { release: new Set(["I-000873"]) });
      expect(pushRow(db, "I-000873")!.itemState).toBe("failed");

      const report = ingestRecords(db, ingestContext(), [
        record("LIN-83", "body\n\n" + marker("I-000873")),
        record("LIN-84", "body\n\n" + marker("I-000874")),
      ]);
      expect(report.drift).toHaveLength(1);
      expect(report.drift[0]!.localId).toBe("I-000873");
      expect(report.drift[0]!.cause).toContain("--adopt");
      // why: The released row keeps its state, and the next record still associates.
      expect(pushRow(db, "I-000873")).toMatchObject({ itemState: "failed", externalId: null });
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000874"]);
    } finally {
      close();
    }
  });

  test("a human label added to an otherwise unchanged remote record is not drift", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts: remoteHash hashes only the
    // kind-facet labels, so a label a human added in Linear no longer reads as
    // mstar's payload having changed (the drift this test pins).
    const { db, close } = await openedStore("owned-labels-human");
    try {
      addIssue(db, "I-000881");
      const pushed = pushAndRecord(db, "I-000881", "LIN-71");
      const report = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: [...pushed.labels, "needs-triage"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(report.drift).toEqual([]);
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000881"]);
      expect(pushRow(db, "I-000881")).toMatchObject({ itemState: "applied", externalId: "LIN-71" });
    } finally {
      close();
    }
  });

  test("a changed or removed own kind label is still drift", async () => {
    const { db, close } = await openedStore("owned-labels-kind");
    try {
      addIssue(db, "I-000882");
      const pushed = pushAndRecord(db, "I-000882", "LIN-72");
      const changed = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["risk"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(changed.associated).toEqual([]);
      expect(changed.drift.map((entry) => entry.localId)).toEqual(["I-000882"]);
      expect(changed.drift[0]!.cause).toContain("differs from the payload mstar last pushed");

      // see packages/engine/src/domains/issue/issue-sync/ingest.ts: the own label disappearing
      // is the same defect as it changing.
      const removed = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["needs-triage"], updatedAt: "2026-11-19T14:00:00.000Z" },
      ]);
      expect(removed.associated).toEqual([]);
      expect(removed.drift.map((entry) => entry.localId)).toEqual(["I-000882"]);
    } finally {
      close();
    }
  });

  test("a human label differing from the owned one only by case is not drift", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts: ownership is compared
    // exactly, so a human `BUG` beside mstar's `bug` stays a human label instead
    // of being folded into the owned one and reading as a changed payload.
    const { db, close } = await openedStore("owned-labels-case");
    try {
      addIssue(db, "I-000883");
      const pushed = pushAndRecord(db, "I-000883", "LIN-73");
      expect(pushed.labels).toEqual(["bug"]);
      const report = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["bug", "BUG"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(report.drift).toEqual([]);
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000883"]);
    } finally {
      close();
    }
  });

  test("a human label naming ANOTHER kind is not drift, but mstar's own kind label still is", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts remoteHash: `push.ts` writes
    // exactly one label, the local row's kind facet, so a human `risk` beside
    // mstar's `bug` is a label mstar never wrote - not a changed payload.
    const { db, close } = await openedStore("owned-labels-other-kind");
    try {
      addIssue(db, "I-000884");
      const pushed = pushAndRecord(db, "I-000884", "LIN-74");
      expect(pushed.labels).toEqual(["bug"]);

      const human = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["bug", "risk"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(human.drift).toEqual([]);
      expect(human.associated.map((entry) => entry.localId)).toEqual(["I-000884"]);

      // The owned label itself changing is still the drift this check exists for.
      // see packages/engine/src/domains/issue/issue-sync/ingest.ts remoteHash
      const changed = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["risk"], updatedAt: "2026-11-19T14:00:00.000Z" },
      ]);
      expect(changed.associated).toEqual([]);
      expect(changed.drift.map((entry) => entry.localId)).toEqual(["I-000884"]);
    } finally {
      close();
    }
  });

  test("a kind-facet remap reads mstar's own label by its mapped name", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts remoteHash: the owned label is
    // the row's kind through the mapping, so a remapped facet does not make an
    // unchanged remote look like drift.
    const { db, close } = await openedStore("owned-labels-remap");
    try {
      addIssue(db, "I-000885");
      const mapping = { disposition: {}, kind: { bug: "Defect" }, severity: {} };
      const pushed = pushAndRecord(db, "I-000885", "LIN-75", mapping);
      expect(pushed.labels).toEqual(["Defect"]);

      const report = ingestRecords(db, ingestContext({ mapping }), [
        { ...pushed, labels: ["Defect", "risk"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(report.drift).toEqual([]);
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000885"]);
    } finally {
      close();
    }
  });

  test("a local kind change reports drift for an untouched remote, and an unchanged one associates", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts remoteHash: the owned label is
    // read from the LOCAL kind, so a local kind change means an mstar-owned field
    // moved and the next push is owed - drift, deliberately, even though the
    // remote never changed. Leaving the local kind alone keeps the association.
    const { db, close } = await openedStore("owned-labels-local-kind");
    try {
      addIssue(db, "I-000886");
      const pushed = pushAndRecord(db, "I-000886", "LIN-76");

      const unchanged = ingestRecords(db, ingestContext(), [
        { ...pushed, updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(unchanged.drift).toEqual([]);
      expect(unchanged.associated.map((entry) => entry.localId)).toEqual(["I-000886"]);

      db.prepare("update issues set kind = 'risk' where id = 'I-000886'").run();
      const moved = ingestRecords(db, ingestContext(), [
        { ...pushed, updatedAt: "2026-11-19T14:00:00.000Z" },
      ]);
      expect(moved.associated).toEqual([]);
      expect(moved.drift.map((entry) => entry.localId)).toEqual(["I-000886"]);
    } finally {
      close();
    }
  });

  test("a previously-owned label the correction has not applied yet reports drift", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts ownedLabels + labelsConverged:
    // mstar wrote `risk`, the local kind moved to `bug`, so the pending push will
    // add `bug` and remove `risk`. Until that push lands the ledger still records
    // `risk`, and a remote carrying only `risk` no longer matches the label the
    // push would write now - drift, not a silent association.
    const { db, close } = await openedStore("owned-labels-stale");
    try {
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
          " values (?, ?, 'risk', 'high', 'open', 'impact body', 'acceptance body', 'now', 'now', ?, ?)",
      ).run("I-000887", "Issue I-000887", "sync-issue-I-000887", fixtureIssueRef("I-000887"));
      const pushed = pushAndRecord(db, "I-000887", "LIN-77");
      expect(pushed.labels).toEqual(["risk"]);

      // The local kind moves; no corrective push has been confirmed yet.
      // see packages/engine/src/domains/issue/issue-sync/ingest.ts ownedLabels
      db.prepare("update issues set kind = 'bug' where id = 'I-000887'").run();
      const stale = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["risk"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(stale.associated).toEqual([]);
      expect(stale.drift.map((entry) => entry.localId)).toEqual(["I-000887"]);
    } finally {
      close();
    }
  });

  test("a remote carrying the last pushed label set still associates", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts labelsConverged: the recorded
    // label and the label the push would write now agree, so the record carries
    // exactly mstar's own label set and nothing drifts.
    const { db, close } = await openedStore("owned-labels-converged");
    try {
      addIssue(db, "I-000888");
      const pushed = pushAndRecord(db, "I-000888", "LIN-78");
      const report = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["bug", "needs-triage"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(report.drift).toEqual([]);
      expect(report.associated.map((entry) => entry.localId)).toEqual(["I-000888"]);
    } finally {
      close();
    }
  });

  test("an uncertain push without a request hash reports drift for a stale or missing owned label", async () => {
    // see docs/specs/architecture/collaboration-authority.md — an ambiguous update clears the request hash but retains the label
    // ownership. Ingest must still compare the remote's owned labels against the
    // current kind instead of associating on the absent hash.
    const { db, close } = await openedStore("uncertain-retained-labels");
    try {
      addIssue(db, "I-000889");
      const pushed = pushAndRecord(db, "I-000889", "LIN-79");
      db.prepare("update issues set kind = 'risk' where id = 'I-000889'").run();
      const push = pushContext();
      const candidate = selectPushCandidates(db).find((entry) => entry.localId === "I-000889")!;
      expect(planItem(db, push, candidate).outcome).toBe("planned");
      const [ambiguous] = recordResults(db, push, [
        { localId: "I-000889", outcome: "ambiguous", cause: "connection closed" },
      ]);
      expect(ambiguous).toMatchObject({ outcome: "unconfirmed" });
      expect(pushRow(db, "I-000889")).toMatchObject({ lastRequestHash: null });
      expect(pushRow(db, "I-000889")!.lastKindLabels).toEqual(["bug", "risk"]);

      const stale = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["bug"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(stale.associated).toEqual([]);
      expect(stale.drift.map((entry) => entry.localId)).toEqual(["I-000889"]);

      const missing = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["needs-triage"], updatedAt: "2026-11-19T14:00:00.000Z" },
      ]);
      expect(missing.associated).toEqual([]);
      expect(missing.drift.map((entry) => entry.localId)).toEqual(["I-000889"]);

      const converged = ingestRecords(db, ingestContext(), [
        { ...pushed, labels: ["risk"], updatedAt: "2026-11-19T15:00:00.000Z" },
      ]);
      expect(converged.drift).toEqual([]);
      expect(converged.associated.map((entry) => entry.localId)).toEqual(["I-000889"]);
    } finally {
      close();
    }
  });

  test("an empty retained label set falls back to the current kind label when checking drift", async () => {
    const { db, close } = await openedStore("empty-retained-labels");
    try {
      addIssue(db, "I-000890");
      const remote = record("LIN-90", "body\n\n" + marker("I-000890"));
      const first = ingestRecords(db, ingestContext(), [remote]);
      expect(first.associated.map((entry) => entry.localId)).toEqual(["I-000890"]);
      expect(pushRow(db, "I-000890")).toMatchObject({ lastRequestHash: null });
      expect(pushRow(db, "I-000890")!.lastKindLabels).toEqual([]);

      const missing = ingestRecords(db, ingestContext(), [
        { ...remote, labels: ["risk"], updatedAt: "2026-11-19T13:00:00.000Z" },
      ]);
      expect(missing.associated).toEqual([]);
      expect(missing.drift.map((entry) => entry.localId)).toEqual(["I-000890"]);
      expect(missing.drift[0]!.cause).toContain("differs from the payload mstar last pushed");
    } finally {
      close();
    }
  });

  test("a first ingest with no ledger row and an unconverged owned label reports drift without writing the ledger", async () => {
    // see packages/engine/src/domains/issue/issue-sync/ingest.ts associate: an unconverged first association claims nothing was rewritten locally.
    const { db, close } = await openedStore("first-ingest-drift");
    try {
      addIssue(db, "I-000891");
      const report = ingestRecords(db, ingestContext(), [
        record("LIN-91", "body\n\n" + marker("I-000891"), { labels: [] }),
      ]);
      expect(report.associated).toEqual([]);
      expect(report.drift.map((entry) => entry.localId)).toEqual(["I-000891"]);
      expect(report.drift[0]!.cause).toContain("nothing was rewritten locally");
      expect(report.drift[0]!.cause).toContain("does not carry the mstar-owned kind label");
      expect(report.drift[0]!.cause).toContain("no prior push record");
      expect(report.drift[0]!.cause).toContain("issue-sync pending");
      expect(report.drift[0]!.cause).not.toContain("last pushed");
      expect(pushRow(db, "I-000891")).toBeNull();
    } finally {
      close();
    }
  });

  test("records are independent: one unmanaged issue does not stop the association of the next", async () => {
    const { db, close } = await openedStore("mixed");
    try {
      addIssue(db, "I-000861");
      const report = ingestRecords(db, ingestContext(), [
        record("LIN-71", "no marker"),
        record("LIN-72", "body\n\n" + marker("I-000861")),
      ]);
      expect(report.unmanaged).toHaveLength(1);
      expect(report.associated).toHaveLength(1);
    } finally {
      close();
    }
  });
});

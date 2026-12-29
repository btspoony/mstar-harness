import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../../../kernel/collaboration-identity.js";
import { initializeCollaborationStore } from "../../../kernel/collaboration-store.js";
import { busyTimeoutMs, connect, type StoreDb } from "../../../kernel/sqlite-runtime.js";
import { markApplied, planItem, readItem, SyncError } from "../issue-sync.js";
import { ingestRecords } from "./ingest.js";
import { encodeMarker } from "./marker.js";
import { requestHash } from "./push.js";
import type { NativeIssueRecord, NativeMilestoneRecord } from "./provider.js";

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

const UPDATED = "2026-11-19T12:00:00.000Z";
const BUNDLE = { uri: "file:///tmp/smoke-bundle.tar.gz", sha256: "c".repeat(64) };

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
  execFileSync("git", ["config", `url.${checkoutRoot}.insteadOf`, `https://github.com/acme/${basename(harnessDir)}.git`], {
    cwd: checkoutRoot,
  });
  writeFileSync(join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");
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

function addIssue(db: StoreDb, id: string, title = "Issue " + id): void {
  db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
      " values (?, ?, 'bug', 'high', 'open', 'local impact', 'local acceptance', 'now', 'now', ?, ?)",
  ).run(id, title, "sync-issue-" + id, fixtureIssueRef(id));
}

function bodyFor(localId: string, overrides: { title?: string; bundle?: boolean; body?: string } = {}): string {
  const marker = encodeMarker({ localId, ...(overrides.bundle ? { bundle: BUNDLE } : {}) });
  return "## Impact\n\nremote impact\n\n## Acceptance\n\nremote acceptance\n\n" + marker;
}

function issueRecord(externalId: string, overrides: Partial<NativeIssueRecord> = {}): NativeIssueRecord {
  return {
    kind: "issue",
    externalId,
    title: "Remote issue " + externalId,
    body: "no marker here",
    state: "open",
    updatedAt: UPDATED,
    url: `https://github.com/acme/widgets/issues/${externalId}`,
    ...overrides,
  };
}

function milestoneRecord(externalId: string, overrides: Partial<NativeMilestoneRecord> = {}): NativeMilestoneRecord {
  return {
    kind: "milestone",
    externalId,
    name: "Milestone " + externalId,
    state: "open",
    updatedAt: UPDATED,
    ...overrides,
  };
}

function cacheRow(db: StoreDb, identityKey: string) {
  return db
    .prepare(
      "select id, title, kind, severity, disposition, impact, acceptance, provider, external_id, url, updated_at, revision, milestone_id from issues where identity_key = ?",
    )
    .get(identityKey) as
    | {
        id: string;
        title: string;
        kind: string;
        severity: string;
        disposition: string;
        impact: string;
        acceptance: string;
        provider: string;
        external_id: string;
        url: string | null;
        updated_at: string;
        revision: number;
        milestone_id: string | null;
      }
    | undefined;
}

describe("native issue cache import", () => {
  test("an unmarked native issue is cached and reported unmanaged without touching local issues", async () => {
    const { db, close } = await openedStore("cache-issue");
    try {
      addIssue(db, "I-000101");
      const report = ingestRecords(db, { provider: "github" }, [issueRecord("9001")]);
      expect(report.cached).toHaveLength(1);
      expect(report.unmanaged).toHaveLength(1);
      expect(report.unmanaged[0]!.cause).toContain("no mstar:issue marker");
      const cached = cacheRow(db, "github:9001");
      expect(cached).toMatchObject({
        title: "Remote issue 9001",
        kind: "request",
        severity: "medium",
        disposition: "open",
        impact: "no marker here",
        provider: "github",
        external_id: "9001",
        url: "https://github.com/acme/widgets/issues/9001",
      });
      expect(cached?.id).toMatch(/^I-\d{6}$/);
      const local = db.prepare("select provider, title, impact from issues where id = 'I-000101'").get();
      expect(local).toEqual({ provider: "local", title: "Issue I-000101", impact: "local impact" });
    } finally {
      close();
    }
  });

  test("re-ingesting updates the cached row and maps native state to disposition", async () => {
    const { db, close } = await openedStore("cache-update");
    try {
      ingestRecords(db, { provider: "linear" }, [issueRecord("LIN-1", { state: "Todo" })]);
      const first = cacheRow(db, "linear:LIN-1")!;
      const report = ingestRecords(db, { provider: "linear" }, [
        issueRecord("LIN-1", {
          title: "Renamed remotely",
          body: "## Impact\n\nnew impact\n\n## Acceptance\n\nnew acceptance",
          state: "Done",
          updatedAt: "2026-11-20T12:00:00.000Z",
          url: "https://linear.app/acme/issue/LIN-1",
        }),
      ]);
      expect(report.cached).toHaveLength(1);
      expect(report.cached[0]!.localId).toBe(first.id);
      const updated = cacheRow(db, "linear:LIN-1")!;
      expect(updated).toMatchObject({
        id: first.id,
        title: "Renamed remotely",
        disposition: "resolved",
        impact: "new impact",
        acceptance: "new acceptance",
        url: "https://linear.app/acme/issue/LIN-1",
        updated_at: "2026-11-20T12:00:00.000Z",
        revision: first.revision + 1,
      });
    } finally {
      close();
    }
  });

  test("an explicit provider that differs from the bound provider is refused before caching", async () => {
    const { db, close } = await openedStore("cache-provider-mismatch");
    try {
      let thrown: unknown;
      try {
        ingestRecords(db, { provider: "github" }, [issueRecord("9001", { provider: "linear" })]);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(SyncError);
      expect(thrown instanceof SyncError ? thrown.code : null).toBe("sync.invalid-input");
      expect(cacheRow(db, "linear:9001")).toBeUndefined();
      expect(cacheRow(db, "github:9001")).toBeUndefined();
    } finally {
      close();
    }
  });

  test("an older record is ignored and an equal record does not bump the cached revision", async () => {
    const { db, close } = await openedStore("cache-timestamps");
    try {
      ingestRecords(db, { provider: "github" }, [issueRecord("9001", { updatedAt: "2026-11-20T12:00:00.000Z" })]);
      const current = cacheRow(db, "github:9001")!;
      const older = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Stale title", updatedAt: "2026-11-19T12:00:00.000Z" }),
      ]);
      expect(older.cached).toEqual([]);
      expect(cacheRow(db, "github:9001")).toMatchObject({ title: current.title, revision: current.revision });
      ingestRecords(db, { provider: "github" }, [issueRecord("9001", { updatedAt: "2026-11-20T12:00:00.000Z" })]);
      expect(cacheRow(db, "github:9001")?.revision).toBe(current.revision);
    } finally {
      close();
    }
  });

  test("a cache row never mutates a provider=local row on an identity collision", async () => {
    const { db, close } = await openedStore("cache-local-collision");
    try {
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
          " values ('I-000201', 'Local title', 'bug', 'high', 'open', 'local impact', 'local acceptance', 'now', 'now', 'github:9001', ?)",
      ).run(fixtureIssueRef("I-000201"));
      const report = ingestRecords(db, { provider: "github" }, [issueRecord("9001", { title: "Remote title" })]);
      expect(report.cached).toEqual([]);
      expect(report.drift).toHaveLength(1);
      expect(report.drift[0]!.cause).toContain("belongs to a local issue");
      expect(db.prepare("select provider, title, impact from issues where id = 'I-000201'").get()).toEqual({
        provider: "local",
        title: "Local title",
        impact: "local impact",
      });
    } finally {
      close();
    }
  });
});

describe("marker association and drift", () => {
  test("a marker associates the local ledger row, keeps the bundle pointer readable, and reports drift", async () => {
    const { db, close } = await openedStore("associate");
    try {
      addIssue(db, "I-000101");
      const pushedBody = bodyFor("I-000101", { bundle: true });
      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: null,
        remoteUpdatedAt: null,
        requestHash: requestHash({ title: "Issue I-000101", body: pushedBody, state: "open" }),
        target: "create",
        operationId: "plan-I-000101",
      });
      const associated = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", {
          title: "Issue I-000101",
          body: pushedBody,
          state: "open",
        }),
      ]);
      expect(associated.associated).toHaveLength(1);
      expect(associated.associated[0]).toMatchObject({
        localId: "I-000101",
        externalId: "9001",
        bundle: BUNDLE,
      });
      expect(associated.drift).toHaveLength(0);
      expect(readItem(db, { direction: "push", localId: "I-000101" })).toMatchObject({
        itemState: "applied",
        externalId: "9001",
        lastRemoteUpdatedAt: UPDATED,
      });
      const cached = cacheRow(db, "github:9001")!;
      expect(cached.acceptance).toContain(BUNDLE.uri);
      expect(cached.acceptance).toContain(BUNDLE.sha256);
      expect(cached.impact).toBe("remote impact");

      const drift = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", {
          title: "Edited remotely",
          body: bodyFor("I-000101", { bundle: true }),
          state: "open",
        }),
      ]);
      expect(drift.drift).toHaveLength(1);
      expect(drift.drift[0]!.cause).toContain("differs from the payload mstar last confirmed");
      expect(db.prepare("select title from issues where id = 'I-000101'").get()).toEqual({ title: "Issue I-000101" });
    } finally {
      close();
    }
  });

  test("a mismatching read reports drift and does not confirm the pending payload", async () => {
    const { db, close } = await openedStore("pending-mismatch");
    try {
      addIssue(db, "I-000101");
      const plannedBody = bodyFor("I-000101");
      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: null,
        remoteUpdatedAt: null,
        requestHash: requestHash({ title: "Issue I-000101", body: plannedBody, state: "open" }),
        target: "create",
        operationId: "plan-pending-mismatch",
      });
      const mismatched = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Different title", body: plannedBody, state: "open" }),
      ]);
      expect(mismatched.associated).toEqual([]);
      expect(mismatched.drift).toHaveLength(1);
      expect(readItem(db, { direction: "push", localId: "I-000101" })).toMatchObject({
        itemState: "pending",
        externalId: null,
      });
      const matched = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body: plannedBody, state: "open" }),
      ]);
      expect(matched.associated).toHaveLength(1);
      expect(matched.drift).toEqual([]);
      expect(readItem(db, { direction: "push", localId: "I-000101" })).toMatchObject({
        itemState: "applied",
        externalId: "9001",
      });
    } finally {
      close();
    }
  });

  test("a confirmed push payload matching the remote body associates without drift", async () => {
    const { db, close } = await openedStore("converged");
    try {
      addIssue(db, "I-000101");
      const body = bodyFor("I-000101");
      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: null,
        remoteUpdatedAt: null,
        requestHash: requestHash({ title: "Issue I-000101", body, state: "open" }),
        target: "create",
        operationId: "plan-converged",
      });
      markApplied(db, { direction: "push", localId: "I-000101", externalId: "9001", operationId: "apply-converged" });
      const report = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body, state: "open" }),
      ]);
      expect(report.associated).toHaveLength(1);
      expect(report.drift).toHaveLength(0);
    } finally {
      close();
    }
  });

  test("a confirmed close or reopen compares canonical open/closed state and reports state drift", async () => {
    const { db, close } = await openedStore("state-drift");
    try {
      addIssue(db, "I-000101");
      const body = bodyFor("I-000101");
      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: "9001",
        remoteUpdatedAt: null,
        requestHash: requestHash({ title: "Issue I-000101", body, state: "closed" }),
        target: "close",
        operationId: "plan-close-101",
      });
      markApplied(db, { direction: "push", localId: "I-000101", externalId: "9001", operationId: "apply-close-101" });
      const closedMatch = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body, state: "closed" }),
      ]);
      expect(closedMatch.associated).toHaveLength(1);
      expect(closedMatch.drift).toEqual([]);
      const reopenedRemotely = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body, state: "open", updatedAt: "2026-11-20T00:00:00.000Z" }),
      ]);
      expect(reopenedRemotely.associated).toEqual([]);
      expect(reopenedRemotely.drift).toHaveLength(1);
      expect(reopenedRemotely.drift[0]!.cause).toContain("differs from the payload mstar last confirmed");

      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: "9001",
        remoteUpdatedAt: null,
        requestHash: requestHash({ title: "Issue I-000101", body, state: "open" }),
        target: "reopen",
        operationId: "plan-reopen-101",
      });
      markApplied(db, { direction: "push", localId: "I-000101", externalId: "9001", operationId: "apply-reopen-101" });
      const openMatch = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body, state: "open", updatedAt: "2026-11-21T00:00:00.000Z" }),
      ]);
      expect(openMatch.associated).toHaveLength(1);
      expect(openMatch.drift).toEqual([]);
      const closedRemotely = ingestRecords(db, { provider: "github" }, [
        issueRecord("9001", { title: "Issue I-000101", body, state: "closed", updatedAt: "2026-11-22T00:00:00.000Z" }),
      ]);
      expect(closedRemotely.associated).toEqual([]);
      expect(closedRemotely.drift).toHaveLength(1);
      expect(closedRemotely.drift[0]!.cause).toContain("differs from the payload mstar last confirmed");
    } finally {
      close();
    }
  });

  test("markers naming unknown issues or conflicting identities are reported as drift", async () => {
    const { db, close } = await openedStore("drift-markers");
    try {
      addIssue(db, "I-000101");
      planItem(db, {
        direction: "push",
        localId: "I-000101",
        externalId: null,
        remoteUpdatedAt: null,
        requestHash: null,
        target: "create",
        operationId: "plan-drift-1",
      });
      markApplied(db, { direction: "push", localId: "I-000101", externalId: "9001", operationId: "apply-drift-1" });
      const report = ingestRecords(db, { provider: "github" }, [
        issueRecord("9002", { body: bodyFor("I-000101") }),
        issueRecord("9003", { body: bodyFor("I-999999") }),
      ]);
      expect(report.associated).toEqual([]);
      expect(report.drift).toHaveLength(2);
      expect(report.drift[0]!.cause).toContain("two remote issues claim one local issue");
      expect(report.drift[1]!.cause).toContain("which this store does not hold");
      expect(readItem(db, { direction: "push", localId: "I-000101" })?.externalId).toBe("9001");
    } finally {
      close();
    }
  });
});

describe("native milestone import", () => {
  test("milestones are cached with stable ids, mapped status, url and free ordinals", async () => {
    const { db, close } = await openedStore("milestones");
    try {
      addIssue(db, "I-000101");
      const report = ingestRecords(db, { provider: "linear" }, [
        milestoneRecord("ms-1", { name: "M1", state: "active", url: "https://linear.app/acme/milestone/ms-1" }),
        milestoneRecord("ms-2", { name: "M2", state: "completed" }),
        milestoneRecord("ms-3", { name: "M3", state: "canceled" }),
        issueRecord("LIN-9", {
          body: bodyFor("I-000101"),
          milestoneId: "ms-1",
          state: "open",
        }),
      ]);
      expect(report.milestones).toHaveLength(3);
      expect(report.milestones[0]).toMatchObject({ externalId: "ms-1", milestoneId: "ms-linear-ms-1", url: "https://linear.app/acme/milestone/ms-1" });
      const rows = db
        .prepare("select milestone_id, name, status, ordinal, provider, external_id, url from milestones order by ordinal")
        .all() as Array<Record<string, unknown>>;
      expect(rows).toEqual([
        { milestone_id: "ms-linear-ms-1", name: "M1", status: "active", ordinal: 0, provider: "linear", external_id: "ms-1", url: "https://linear.app/acme/milestone/ms-1" },
        { milestone_id: "ms-linear-ms-2", name: "M2", status: "delivered", ordinal: 1, provider: "linear", external_id: "ms-2", url: null },
        { milestone_id: "ms-linear-ms-3", name: "M3", status: "dropped", ordinal: 2, provider: "linear", external_id: "ms-3", url: null },
      ]);
      expect(cacheRow(db, "linear:LIN-9")?.milestone_id).toBe("ms-linear-ms-1");

      const cleared = ingestRecords(db, { provider: "linear" }, [
        issueRecord("LIN-9", { body: bodyFor("I-000101"), state: "open", updatedAt: "2026-11-20T12:00:00.000Z" }),
      ]);
      expect(cleared.cached).toHaveLength(1);
      expect(cacheRow(db, "linear:LIN-9")?.milestone_id).toBeNull();

      const second = ingestRecords(db, { provider: "linear" }, [
        milestoneRecord("ms-2", { name: "M2 renamed", state: "closed", url: "https://linear.app/acme/milestone/ms-2" }),
        milestoneRecord("ms-4", { name: "M1", state: "planned" }),
      ]);
      expect(second.milestones).toHaveLength(2);
      const updated = db
        .prepare("select milestone_id, name, status, ordinal, url from milestones where external_id = 'ms-2'")
        .get() as Record<string, unknown>;
      expect(updated).toEqual({
        milestone_id: "ms-linear-ms-2",
        name: "M2 renamed",
        status: "delivered",
        ordinal: 1,
        url: "https://linear.app/acme/milestone/ms-2",
      });
      const collided = db
        .prepare("select milestone_id, name, ordinal from milestones where external_id = 'ms-4'")
        .get() as Record<string, unknown>;
      expect(collided.milestone_id).toBe("ms-linear-ms-4");
      expect(collided.name).toBe("M1 (linear:ms-4)");
      expect(collided.ordinal).toBe(3);
    } finally {
      close();
    }
  });
});

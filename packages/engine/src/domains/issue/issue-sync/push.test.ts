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
import type { Disposition, IssueKind } from "../../../kernel/contracts.js";
import { readItem } from "../issue-sync.js";
import { decodeMarker, encodeMarker } from "./marker.js";
import {
  planItem,
  recordResults,
  requestHash,
  selectPushCandidates,
  type PushContext,
  type PushPlan,
} from "./push.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-push-test-"));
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

async function openedStore(name: string): Promise<{ db: StoreDb; close: () => void }> {
  const harnessDir = mkdtempSync(join(ROOT, name));
  const checkoutRoot = join(harnessDir, "checkout");
  mkdirSync(checkoutRoot, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Push Test"], { cwd: checkoutRoot });
  execFileSync("git", ["config", "user.email", "push@example.test"], { cwd: checkoutRoot });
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

function addIssue(
  db: StoreDb,
  id: string,
  overrides: Partial<{ disposition: Disposition; title: string; kind: IssueKind }> = {},
): void {
  db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
      " values (?, ?, ?, 'high', ?, 'impact body', 'acceptance body', 'now', 'now', ?, ?)",
  ).run(
    id,
    overrides.title ?? "Issue " + id,
    overrides.kind ?? "bug",
    overrides.disposition ?? "open",
    "sync-issue-" + id,
    fixtureIssueRef(id),
  );
}

const BUNDLE = { uri: "file:///tmp/smoke-bundle.tar.gz", sha256: "b".repeat(64) };

function context(overrides: Partial<PushContext> = {}): PushContext {
  return { provider: "github", ...overrides };
}

function row(db: StoreDb, localId: string) {
  return readItem(db, { direction: "push", localId });
}

function candidate(db: StoreDb, localId: string) {
  const found = selectPushCandidates(db).find((item) => item.localId === localId);
  if (found === undefined) throw new Error("not a push candidate: " + localId);
  return found;
}

function plan(db: StoreDb, ctx: PushContext, localId: string): PushPlan {
  const outcome = planItem(db, ctx, candidate(db, localId));
  if (outcome.outcome !== "planned") throw new Error("expected a plan, got " + JSON.stringify(outcome));
  return outcome.plan;
}

describe("selectPushCandidates", () => {
  test("only local captures are candidates; imported provider rows never echo back", async () => {
    const { db, close } = await openedStore("candidates");
    try {
      addIssue(db, "I-000901");
      addIssue(db, "I-000902");
      db.prepare("update issues set provider = 'github', external_id = '9001' where id = 'I-000902'").run();
      expect(selectPushCandidates(db).map((entry) => entry.localId)).toEqual(["I-000901"]);
    } finally {
      close();
    }
  });

  test("a record a cross-authority move froze is not a candidate, a published row is not a freeze", async () => {
    const { db, close } = await openedStore("candidates-frozen");
    try {
      addIssue(db, "I-000901");
      addIssue(db, "I-000902");
      for (const [operationId, issueId, phase] of [
        ["move-frozen", "I-000901", "switched"],
        ["move-done", "I-000902", "published"],
      ] as const) {
        db.prepare(
          "insert into issue_moves(operation_id, role, request_hash, issue_ref, source_issue_id, source_authority, destination_authority, actor, reason, phase, payload_json, staged_counts, source_store_id, source_epoch, created_at, updated_at, route)" +
            " values (?, 'source', 'hash', ?, ?, 'local', 'github.com/acme/other', 'pm', 'move', ?, '{}', '{}', 'store-1', 1, 'now', 'now', 'local-remote')",
        ).run(operationId, fixtureIssueRef(issueId), issueId, phase);
      }
      expect(selectPushCandidates(db).map((entry) => entry.localId)).toEqual(["I-000902"]);
    } finally {
      close();
    }
  });
});

describe("planItem", () => {
  test("create carries a human-readable body ending with the marker and records a pending row", async () => {
    const { db, close } = await openedStore("plan-create");
    try {
      addIssue(db, "I-000901");
      const planned = plan(db, context(), "I-000901");
      expect(planned).toMatchObject({ localId: "I-000901", action: "create", externalId: null });
      expect(planned.marker).toBe("<!-- mstar:issue id=I-000901 -->");
      expect(planned.body).toContain("## Impact\n\nimpact body");
      expect(planned.body).toContain("## Acceptance\n\nacceptance body");
      expect(planned.body.split("\n").at(-1)).toBe(planned.marker);
      expect(planned.requestHash).toBe(requestHash({ title: planned.title, body: planned.body, state: "open" }));
      expect(decodeMarker(planned.body)).toEqual({ localId: "I-000901" });
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", externalId: null, pendingTarget: "create" });
    } finally {
      close();
    }
  });

  test("--bundle appends the bundle pointer and changes the skip hash", async () => {
    const { db, close } = await openedStore("plan-bundle");
    try {
      addIssue(db, "I-000901");
      const bundled = plan(db, context({ bundle: BUNDLE }), "I-000901");
      expect(bundled.bundle).toEqual(BUNDLE);
      expect(bundled.marker).toBe(`<!-- mstar:issue id=I-000901 bundle=${BUNDLE.uri} sha256=${BUNDLE.sha256} -->`);
      expect(bundled.body.split("\n").at(-1)).toBe(bundled.marker);
      expect(decodeMarker(bundled.body)).toEqual({ localId: "I-000901", bundle: BUNDLE });
      const plainBody = bundled.body.replace(bundled.marker, encodeMarker({ localId: "I-000901" }));
      expect(bundled.requestHash).not.toBe(requestHash({ title: bundled.title, body: plainBody, state: "open" }));
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", pendingTarget: "create" });
    } finally {
      close();
    }
  });

  test("unchanged confirmed items skip, edited items update, and terminal items close", async () => {
    const { db, close } = await openedStore("plan-transitions");
    try {
      addIssue(db, "I-000901");
      addIssue(db, "I-000902");
      const create = plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      const unchanged = planItem(db, context(), candidate(db, "I-000901"));
      expect(unchanged).toEqual({ outcome: "skipped", localId: "I-000901", reason: "unchanged" });

      db.prepare("update issues set title = 'Edited title' where id = 'I-000901'").run();
      const update = plan(db, context(), "I-000901");
      expect(update).toMatchObject({ action: "update", externalId: "GH-1" });
      expect(update.requestHash).not.toBe(create.requestHash);

      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      db.prepare("update issues set disposition = 'resolved' where id = 'I-000901'").run();
      const close = plan(db, context(), "I-000901");
      expect(close).toMatchObject({ action: "close", externalId: "GH-1" });
      expect(close.body.split("\n").at(-1)).toBe(close.marker);
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unchanged",
      });
    } finally {
      close();
    }
  });

  test("an unconfirmed create residue never plans a duplicate create", async () => {
    const { db, close } = await openedStore("plan-residue");
    try {
      addIssue(db, "I-000901");
      const first = plan(db, context(), "I-000901");
      expect(plan(db, context(), "I-000901")).toEqual(first);
      db.prepare("update issues set title = 'Changed before confirmation' where id = 'I-000901'").run();
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unconfirmed-create",
      });
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", externalId: null });
    } finally {
      close();
    }
  });

  test("an ambiguous create skips pending unchanged until ingest establishes identity", async () => {
    const { db, close } = await openedStore("plan-ambiguous-create");
    try {
      addIssue(db, "I-000901");
      const first = plan(db, context(), "I-000901");
      const outcomes = recordResults(db, [{ localId: "I-000901", outcome: "ambiguous", cause: "timeout" }]);
      expect(outcomes[0]).toMatchObject({ outcome: "unconfirmed", externalId: null });
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unconfirmed-create",
      });
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", externalId: null });
      expect(row(db, "I-000901")?.lastRequestHash).toBe(first.requestHash);
    } finally {
      close();
    }
  });

  test("a refused plan returns the row to pending on the next pending", async () => {
    const { db, close } = await openedStore("plan-refused-retry");
    try {
      addIssue(db, "I-000901");
      const first = plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "refused", cause: "permission denied" }]);
      expect(row(db, "I-000901")).toMatchObject({ itemState: "failed" });
      const retried = plan(db, context(), "I-000901");
      expect(retried).toMatchObject({ action: "create", requestHash: first.requestHash });
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", lastError: null });
    } finally {
      close();
    }
  });

  test("reopening a confirmed close plans a reopen, then settles unchanged", async () => {
    const { db, close } = await openedStore("plan-reopen");
    try {
      addIssue(db, "I-000901");
      plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      db.prepare("update issues set disposition = 'resolved' where id = 'I-000901'").run();
      const close = plan(db, context(), "I-000901");
      expect(close).toMatchObject({ action: "close" });
      expect(close.requestHash).toBe(requestHash({ title: close.title, body: close.body, state: "closed" }));
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      db.prepare("update issues set disposition = 'open' where id = 'I-000901'").run();
      const reopen = plan(db, context(), "I-000901");
      expect(reopen).toMatchObject({ action: "reopen", externalId: "GH-1" });
      expect(reopen.requestHash).toBe(requestHash({ title: reopen.title, body: reopen.body, state: "open" }));
      expect(reopen.requestHash).not.toBe(close.requestHash);
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unchanged",
      });
    } finally {
      close();
    }
  });

  test("an issue closed before its first sync creates open, then plans a close after confirmation", async () => {
    const { db, close } = await openedStore("plan-closed-before-first-sync");
    try {
      addIssue(db, "I-000901", { disposition: "resolved" });
      const create = plan(db, context(), "I-000901");
      expect(create).toMatchObject({ action: "create", externalId: null });
      expect(create.requestHash).toBe(requestHash({ title: create.title, body: create.body, state: "open" }));
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      const closePlan = plan(db, context(), "I-000901");
      expect(closePlan).toMatchObject({ action: "close", externalId: "GH-1" });
      expect(closePlan.requestHash).toBe(requestHash({ title: closePlan.title, body: closePlan.body, state: "closed" }));
      expect(closePlan.requestHash).not.toBe(create.requestHash);
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unchanged",
      });
    } finally {
      close();
    }
  });

  test("changing back to an earlier confirmed payload plans a fresh update instead of replaying its old receipt", async () => {
    const { db, close } = await openedStore("plan-cycle-reuse");
    try {
      addIssue(db, "I-000901");
      const original = plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      db.prepare("update issues set title = 'Intermediate' where id = 'I-000901'").run();
      const intermediate = plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      db.prepare("update issues set title = ? where id = 'I-000901'").run(original.title);
      const back = plan(db, context(), "I-000901");
      expect(back.action).toBe("update");
      expect(back.requestHash).not.toBe(intermediate.requestHash);
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", lastRequestHash: back.requestHash });
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-1" }]);
      expect(row(db, "I-000901")?.lastRequestHash).toBe(back.requestHash);
      expect(planItem(db, context(), candidate(db, "I-000901"))).toEqual({
        outcome: "skipped",
        localId: "I-000901",
        reason: "unchanged",
      });
    } finally {
      close();
    }
  });
});

describe("recordResults", () => {
  test("records confirmed, refused and ambiguous outcomes", async () => {
    const { db, close } = await openedStore("results");
    try {
      addIssue(db, "I-000901");
      addIssue(db, "I-000902");
      addIssue(db, "I-000903");
      plan(db, context(), "I-000901");
      plan(db, context(), "I-000902");
      plan(db, context(), "I-000903");
      const outcomes = recordResults(db, [
        { localId: "I-000901", outcome: "confirmed", externalId: "GH-11", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" },
        { localId: "I-000902", outcome: "refused", cause: "permission denied" },
        { localId: "I-000903", outcome: "ambiguous", cause: "timeout" },
      ]);
      expect(outcomes.map((entry) => entry.outcome)).toEqual(["applied", "refused", "unconfirmed"]);
      expect(outcomes[1]!.cause).toContain("[sync.write-refused] permission denied");
      expect(outcomes[2]!.cause).toContain("mstar issue-sync ingest");
      expect(row(db, "I-000901")).toMatchObject({ itemState: "applied", externalId: "GH-11" });
      expect(row(db, "I-000902")).toMatchObject({ itemState: "failed", externalId: null });
      expect(row(db, "I-000903")).toMatchObject({ itemState: "pending", externalId: null });
      expect(row(db, "I-000903")?.lastError).toBeNull();
    } finally {
      close();
    }
  });

  test("an ambiguous update clears the payload proof while keeping the identity", async () => {
    const { db, close } = await openedStore("results-ambiguous-update");
    try {
      addIssue(db, "I-000901");
      plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-21" }]);
      db.prepare("update issues set title = 'Edited' where id = 'I-000901'").run();
      plan(db, context(), "I-000901");
      const outcome = recordResults(db, [{ localId: "I-000901", outcome: "ambiguous", cause: "connection reset" }]);
      expect(outcome[0]).toMatchObject({ outcome: "unconfirmed", externalId: "GH-21" });
      expect(row(db, "I-000901")).toMatchObject({ itemState: "pending", externalId: "GH-21", lastRequestHash: null });
      expect(planItem(db, context(), candidate(db, "I-000901")).outcome).toBe("planned");
    } finally {
      close();
    }
  });

  test("an unknown local id or conflicting identity is a per-item refusal", async () => {
    const { db, close } = await openedStore("results-refused");
    try {
      addIssue(db, "I-000901");
      plan(db, context(), "I-000901");
      recordResults(db, [{ localId: "I-000901", outcome: "confirmed", externalId: "GH-31" }]);
      const outcomes = recordResults(db, [
        { localId: "I-999999", outcome: "confirmed", externalId: "GH-1" },
        { localId: "I-000901", outcome: "confirmed", externalId: "GH-OTHER" },
      ]);
      expect(outcomes.map((entry) => entry.outcome)).toEqual(["refused", "refused"]);
      expect(outcomes[0]!.cause).toContain("no push ledger row");
      expect(outcomes[1]!.cause).toContain("[sync.identity-conflict]");
      expect(row(db, "I-000901")?.externalId).toBe("GH-31");
    } finally {
      close();
    }
  });
});

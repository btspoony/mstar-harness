import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { analyzeEngineDeps, extractImportSpecifiers } from "../../../scripts/lint-engine-deps.js";
import {
  ExecutionError,
  StoreError,
  assertActiveExecutionAuthority,
  assertNoForeignCompositeReservation,
  assertNoPendingCompositeForWorkflow,
  assertNoPendingCompositeReservation,
  assertOperationId,
  createUnitOfWork,
  declinedReservationCause,
  executionRootTokenOf,
  hasPreparedCompositeIntent,
  initializeCollaborationStore,
  initializeStore,
  markDeclinedIn,
  openCollaborationStore,
  readCompositeIntent,
  reserveCompositeIntent,
  resolveCollaborationLocation,
  unitOfWork,
  writeCollaborationBinding,
  type CompositeIntent,
  type StoreContext,
} from "../src/kernel/index.js";

function findRepoRoot(): string {
  let dir = resolve(import.meta.dir);
  for (;;) {
    if (existsSync(join(dir, "package.json")) && existsSync(join(dir, "packages", "engine"))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) throw new Error("repo root not found");
    dir = parent;
  }
}

function setupHarnessRepo(): { root: string; home: string; context: StoreContext; cleanup(): void } {
  const baseTmp = realpathSync(tmpdir());
  const root = mkdtempSync(join(baseTmp, "uow-test-repo-"));
  const home = mkdtempSync(join(baseTmp, "uow-test-home-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(join(root, ".mstarc"), "[collaboration]\nrepo_id=uow-test-repo\n", "utf8");
  return {
    root,
    home,
    context: { harnessDir, checkoutRoot: root },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

async function withTempHome<T>(home: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.HOME;
  process.env.HOME = home;
  const homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  try {
    return await fn();
  } finally {
    homeSpy.mockRestore();
    if (prev === undefined) delete process.env.HOME;
    else process.env.HOME = prev;
  }
}

describe("kernel/uow — UnitOfWork port, atomicity, re-entrancy, and composite reservations", () => {
  test("readExecution refuses an inactive execution store and runCollaboration rolls back uncommitted writes on throw", async () => {
    const env = setupHarnessRepo();
    try {
      const uow = createUnitOfWork();
      const stagedHandle = await initializeStore(env.context, { authorityState: "staged" });
      stagedHandle.close();

      let callbackRan = false;
      let readErr: unknown;
      try {
        await uow.readExecution(env.context, () => {
          callbackRan = true;
          return true;
        });
      } catch (err) {
        readErr = err;
      }
      expect(callbackRan).toBe(false);
      expect(readErr).toBeInstanceOf(ExecutionError);
      expect((readErr as ExecutionError).code).toBe("execution.not-active");

      await withTempHome(env.home, async () => {
        const location = resolveCollaborationLocation(env.context, { userHome: env.home });
        const authority = await initializeCollaborationStore(location);
        const rawCollabDb = new DatabaseSync(location.dbPath);
        let initialRevision = 0;
        try {
          rawCollabDb
            .prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1")
            .run("2026-01-01T00:00:00Z");
          const row = rawCollabDb.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number };
          initialRevision = row.revision;
        } finally {
          rawCollabDb.close();
        }
        writeCollaborationBinding(env.context, {
          repoKey: location.repoKey,
          mode: location.mode,
          storeId: authority.storeId,
          epoch: authority.epoch,
          binding: "active",
        });

        const stamp = {
          repoKey: location.repoKey,
          mode: location.mode as "local" | "mirror",
          storeId: authority.storeId,
          epoch: authority.epoch,
        };

        await expect(
          uow.runCollaboration(
            env.context,
            (h) => {
              h.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
              throw new Error("collab-rollback");
            },
            stamp,
          ),
        ).rejects.toThrow("collab-rollback");

        const readHandle = await openCollaborationStore(env.context, "read");
        try {
          const afterRow = readHandle.db
            .prepare("select revision from collaboration_meta where id = 1")
            .get() as { revision: number };
          expect(afterRow.revision).toBe(initialRevision);
        } finally {
          readHandle.close();
        }
      });
    } finally {
      env.cleanup();
    }
  });

  test("runExecution commits atomically, rolls back on throw, and refuses nested re-entry", async () => {
    const env = setupHarnessRepo();
    try {
      const handle = await initializeStore(env.context, { authorityState: "active" });
      handle.close();

      await expect(
        unitOfWork.runExecution(env.context, (tx) => {
          assertActiveExecutionAuthority(tx, "active required");
          tx.db
            .prepare(
              "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
                "values (?, 1, null, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .run("wf-rollback");
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");

      const afterRollback = await unitOfWork.readExecution(env.context, (tx) =>
        tx.db.prepare("select workflow_id from execution_workflows where workflow_id = ?").get("wf-rollback"),
      );
      expect(afterRollback).toBeUndefined();

      let nestedError: unknown;
      await unitOfWork.runExecution(env.context, (tx) => {
        try {
          void unitOfWork.runExecution(env.context, () => "nested");
        } catch (err) {
          nestedError = err;
        }
        tx.db
          .prepare(
            "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
              "values (?, 1, null, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
          )
          .run("wf-committed");
        return executionRootTokenOf(tx);
      });

      expect(nestedError).toBeInstanceOf(ExecutionError);
      expect((nestedError as ExecutionError).code).toBe("execution.reentrant");

      const afterCommit = await unitOfWork.readExecution(env.context, (tx) =>
        tx.db.prepare("select workflow_id from execution_workflows where workflow_id = ?").get("wf-committed"),
      );
      expect(afterCommit).toEqual({ workflow_id: "wf-committed" });
    } finally {
      env.cleanup();
    }
  });

  test("runCollaboration enforces CollaborationStamp CAS and composite intent reservation primitives", async () => {
    const env = setupHarnessRepo();
    try {
      const storeHandle = await initializeStore(env.context, { authorityState: "active" });
      storeHandle.close();

      await withTempHome(env.home, async () => {
        const location = resolveCollaborationLocation(env.context, { userHome: env.home });
        const authority = await initializeCollaborationStore(location);
        const rawCollabDb = new DatabaseSync(location.dbPath);
        try {
          rawCollabDb
            .prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1")
            .run("2026-01-01T00:00:00Z");
        } finally {
          rawCollabDb.close();
        }
        writeCollaborationBinding(env.context, {
          repoKey: location.repoKey,
          mode: location.mode,
          storeId: authority.storeId,
          epoch: authority.epoch,
          binding: "active",
        });
        const collabHandle = await openCollaborationStore(env.context, "read");
        collabHandle.close();

        const validStamp = {
          repoKey: location.repoKey,
          mode: location.mode as "local" | "mirror",
          storeId: authority.storeId,
          epoch: authority.epoch,
        };
        const wrote = await unitOfWork.runCollaboration(
          env.context,
          (h) => {
            h.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
            return true;
          },
          validStamp,
        );
        expect(wrote).toBe(true);

        await expect(
          unitOfWork.runCollaboration(env.context, () => true, { ...validStamp, epoch: authority.epoch + 99 }),
        ).rejects.toBeInstanceOf(StoreError);

        expect(assertOperationId("op-123")).toBe("op-123");
        expect(() => assertOperationId("bad id")).toThrow();

        const opId = "op-composite-1";
        let key!: CompositeIntent["key"];
        let intent!: CompositeIntent;

        await unitOfWork.runExecution(env.context, (tx) => {
          tx.db
            .prepare(
              "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
                "values ('wf-1', 1, null, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            )
            .run();
          key = { executionStoreId: tx.storeId, executionEpoch: tx.epoch, operationId: opId };
          intent = {
            key,
            kind: "residual-add",
            requestHash: "req-hash-1",
            target: validStamp,
            scope: { workflowId: "wf-1", planId: "plan-1" },
            actor: "project-manager",
            expectedExecution: executionRootTokenOf(tx),
            frozenPayload: JSON.stringify({ entries: [] }),
          };
          const res = reserveCompositeIntent(tx, intent, { revision: 1 });
          expect(res.outcome).toBe("reserved");
          expect(hasPreparedCompositeIntent(tx, key)).toBe(true);
          expect(() => assertNoForeignCompositeReservation(tx, { workflowId: "wf-1", planId: "plan-1", operationId: opId })).not.toThrow();
          expect(() => assertNoPendingCompositeReservation(tx, { workflowId: "wf-1", planId: "plan-1", operationId: "op-other" })).toThrow();
          expect(() => assertNoPendingCompositeForWorkflow(tx, "wf-1")).toThrow();
          const readBack = readCompositeIntent(tx.db, key);
          expect(readBack?.phase).toBe("prepared");
        });

        expect(await declinedReservationCause(env.context, key)).toBeNull();

        await unitOfWork.runExecution(env.context, (tx) => {
          markDeclinedIn(tx, intent, { code: "issue.scope-refused", message: "declined", details: null });
          expect(hasPreparedCompositeIntent(tx, key)).toBe(false);
          expect(() => assertNoPendingCompositeForWorkflow(tx, "wf-1")).not.toThrow();
        });

        const declined = await declinedReservationCause(env.context, key);
        expect(declined?.code).toBe("issue.scope-refused");
      });
    } finally {
      env.cleanup();
    }
  });
});

describe("engine dependency boundaries — kernel/ and broken storage/cross-authority seams", () => {
  const repoRoot = findRepoRoot();
  const engineSrc = join(repoRoot, "packages", "engine", "src");

  test("kernel/ modules import nothing outside kernel/ and form no cycles", () => {
    const report = analyzeEngineDeps(repoRoot);
    const violations = report.violations.filter(
      (v) => v.kind === "kernel-outward-import" || v.kind === "scc-cycle",
    );
    expect(violations).toEqual([]);
    for (const file of [
      "attestation.ts",
      "activation-provisioning.ts",
      "store-backup.ts",
      "store-db.ts",
      "collaboration-identity.ts",
      "collaboration-store.ts",
      "uow.ts",
      "index.ts",
    ]) {
      expect(existsSync(join(engineSrc, "kernel", file))).toBe(true);
    }
  }, 15000);

  test("kernel and storage seams are outside every multi-node SCC", () => {
    const report = analyzeEngineDeps(repoRoot);
    expect(report.ok).toBe(true);
    expect(report.multiNodeSccs).toEqual([]);
    const sccNodes = new Set(report.multiNodeSccs.flat());
    for (const modulePath of [
      "kernel/store-db.ts",
      "kernel/collaboration-identity.ts",
      "kernel/collaboration-store.ts",
      "domains/collaboration/collaboration-cutover.ts",
      "application/collaboration-operations.ts",
      "domains/collaboration/collaboration-remote.ts",
      "domains/collaboration/collaboration-remote-read.ts",
      "domains/collaboration/collaboration-migration.ts",
      "domains/issue/issue.ts",
      "application/issue-use-cases.ts",
      "domains/issue/issue-payload-schema.ts",
      "domains/issue/issue-batch.ts",
      "application/cross-authority-move.ts",
      "domains/issue/milestone-store.ts",
      "application/store-read.ts",
      "application/projection.ts",
      "application/authority-route.ts",
      "application/store-activation.ts",
      "domains/workflow/execution-discard.ts",
      "domains/collaboration/project.ts",
      "application/planboard.ts",
      "application/scaffold.ts",
    ]) {
      expect(sccNodes.has(modulePath)).toBe(false);
    }

    const importsOf = (rel: string): string[] =>
      extractImportSpecifiers(readFileSync(join(engineSrc, rel), "utf8"), rel).map((i) => i.specifier);

    expect(importsOf("domains/issue/issue.ts").some((s) => /collaboration-remote|cross-authority-move/.test(s))).toBe(false);
    expect(importsOf("domains/issue/milestone-store.ts").some((s) => /collaboration-remote|store-read/.test(s))).toBe(false);
    expect(importsOf("domains/collaboration/collaboration-remote.ts").some((s) => /execution-store|issue\.js|cross-authority-move|collaboration-cutover|collaboration-migration/.test(s))).toBe(false);
    expect(importsOf("application/collaboration-operations.ts").some((s) => /execution-store|issue\.js/.test(s))).toBe(false);
    expect(importsOf("domains/collaboration/collaboration-cutover.ts").some((s) => /store-activation/.test(s))).toBe(false);
    expect(importsOf("domains/workflow/execution-store.ts").some((s) => /store-activation/.test(s))).toBe(false);
    expect(importsOf("application/projection.ts").some((s) => /store-read/.test(s))).toBe(false);
  });
});

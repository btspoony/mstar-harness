import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, mintIssueRef, openCollaborationStore, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation, prepareRemoteProjectWrite } from "../domains/collaboration/collaboration-remote.js";
import { openRemoteReadView } from "../domains/collaboration/collaboration-remote-read.js";
import {
  completeSnapshot,
  confirmFrozenIntent,
  createRemoteScope,
  positiveCheck,
  REMOTE_IDS,
  submission,
} from "../remote-scope.fixture.js";
import { addMilestone, MilestoneError, readMilestonesOn, updateMilestone } from "./issue-use-cases.js";
import { queryMilestoneNames, queryMilestones } from "./issue-use-cases.js";
import type { StoreContext, StoreDb } from "../kernel/store-db.js";

const root = mkdtempSync(join(nodeOs.tmpdir(), "tmp-milestone-store-"));
const HOME = join(root, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;
let db: StoreDb;

function checkout(name: string): StoreContext {
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${name}.git`], { cwd: repo, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", `url.${repo}.insteadOf`, `https://github.com/acme/${name}.git`], {
    cwd: repo,
    stdio: ["ignore", "ignore", "ignore"],
  });
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
  return { harnessDir: join(repo, ".mstar") };
}

function activateLocation(context: StoreContext): string {
  const location = resolveCollaborationLocation(context);
  const handle = new DatabaseSync(location.dbPath);
  let authority: { storeId: string; epoch: number } | null = null;
  try {
    handle.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = handle.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as { store_id?: unknown; authority_epoch?: unknown } | undefined;
    if (typeof row?.store_id === "string" && typeof row?.authority_epoch === "number") authority = { storeId: row.store_id, epoch: row.authority_epoch };
  } finally {
    handle.close();
  }
  if (authority === null) throw new Error("fixture: the staged collaboration lane records no store identity");
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId: authority.storeId, epoch: authority.epoch, binding: "active" });
  return location.dbPath;
}

const context = checkout("milestone-store");
function issue(id: string, disposition: string, milestoneId: string | null): void {
  db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,milestone_id,disposition,issue_ref) values(?,'Issue','bug','high','impact','acceptance','now','now',?,?,?,?)").run(id,id,milestoneId,disposition,mintIssueRef());
}
beforeAll(async () => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
  mkdirSync(context.harnessDir!, { recursive: true });
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  db = new DatabaseSync(activateLocation(context));
});
afterAll(() => { db.close(); homeSpy?.mockRestore(); rmSync(root,{recursive:true,force:true}); });

function revision(): number {
  const row = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
  return row.revision;
}

describe("milestone store", () => {
  test("validates name, effort sessions and ordinal on repo-scoped writes", async () => {
    for (const [name,effortSessions,ordinal] of [[" ",null,0],["Valid",0,0],["Valid",1.5,0],["Valid","soon",0],["Valid",null,-1]] as unknown as Array<[string, number | null, number]>) {
      await expect(addMilestone(context,{name,effortSessions,ordinal},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"milestone.invalid-input"});
    }
    await expect(addMilestone(context,{name:"Valid",effortSessions:0,ordinal:0},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"milestone.invalid-input",message:"[milestone.invalid-input] Name, effort sessions, or ordinal is invalid."});
    await expect(addMilestone(context,{name:42 as unknown as string,effortSessions:null,ordinal:0},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({name:"MilestoneError",code:"milestone.invalid-input"});
  });
  test("adds and updates with replay, conflict, delivery guards and single revision advances", async () => {
    const before=revision();
    const operationId=crypto.randomUUID();
    const input={name:"Release",effortSessions:3,ordinal:2};
    const added=await addMilestone(context,input,{operationId,expectedStoreRevision:before});
    expect(added).toMatchObject({revision:1,storeRevision:before+1,changed:true});
    expect(readMilestonesOn(db,added.milestoneId).milestones[0]).toMatchObject({effortSessions:3});
    const noOp=await updateMilestone(context,added.milestoneId,{name:"Release"},{operationId:crypto.randomUUID(),expectedStoreRevision:added.storeRevision});
    expect(noOp).toMatchObject({revision:1,storeRevision:added.storeRevision,changed:false});
    expect(await addMilestone(context,{...input,name:" Release "},{operationId,expectedStoreRevision:before})).toEqual(added);
    await expect(addMilestone(context,{...input,name:"Other"},{operationId,expectedStoreRevision:before})).rejects.toMatchObject({code:"store.operation-conflict"});
    let current=added.storeRevision;
    const activated=await updateMilestone(context,added.milestoneId,{status:"active"},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    expect(activated).toMatchObject({revision:2,storeRevision:current+1,changed:true}); current=activated.storeRevision;
    issue("I-MILESTONE-1","open",added.milestoneId);
    current=revision();
    await expect(updateMilestone(context,added.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:current})).rejects.toMatchObject({code:"milestone.open-issues"});
    const stale=current;
    const concurrent = await Promise.allSettled([
      updateMilestone(context,added.milestoneId,{ordinal:3},{operationId:crypto.randomUUID(),expectedStoreRevision:stale}),
      updateMilestone(context,added.milestoneId,{ordinal:4},{operationId:crypto.randomUUID(),expectedStoreRevision:stale}),
    ]);
    expect(concurrent.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(concurrent.filter(result => result.status === "rejected")).toMatchObject([{reason:{code:"milestone.revision-conflict"}}]);
    expect(concurrent.find(result => result.status === "fulfilled")).toMatchObject({status:"fulfilled",value:{changed:true}});
    db.prepare("update issues set disposition='resolved' where id='I-MILESTONE-1'").run();
    current=revision();
    const delivered=await updateMilestone(context,added.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    expect(delivered).toMatchObject({revision:4,storeRevision:current+1});
    await expect(updateMilestone(context,added.milestoneId,{status:"planned"},{operationId:crypto.randomUUID(),expectedStoreRevision:delivered.storeRevision})).rejects.toMatchObject({code:"milestone.invalid-transition"});
    const reopened=await updateMilestone(context,added.milestoneId,{status:"active"},{operationId:crypto.randomUUID(),expectedStoreRevision:delivered.storeRevision});
    expect(reopened.revision).toBe(5);
    const cleared=await updateMilestone(context,added.milestoneId,{effortSessions:null},{operationId:crypto.randomUUID(),expectedStoreRevision:reopened.storeRevision});
    expect(cleared).toMatchObject({changed:true});
    expect(readMilestonesOn(db,added.milestoneId).milestones[0]).toMatchObject({effortSessions:null});
    expect(concurrent.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });
  test("rollup retains empty milestones, separates retired counts and counts unassigned issues", async () => {
    const current=revision();
    const full=await addMilestone(context,{name:"Full",effortSessions:null,ordinal:0},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    const empty=await addMilestone(context,{name:"Empty",effortSessions:null,ordinal:1},{operationId:crypto.randomUUID(),expectedStoreRevision:full.storeRevision});
    issue("I-MILESTONE-2","resolved",full.milestoneId); issue("I-MILESTONE-3","waived",full.milestoneId); issue("I-MILESTONE-4","duplicate",full.milestoneId); issue("I-MILESTONE-5","superseded",full.milestoneId); issue("I-MILESTONE-6","open",null);
    const result=readMilestonesOn(db);
    const releaseRow = db.prepare("select milestone_id from milestones where name='Release'").get() as {milestone_id:string};
    expect(result.milestones.map(milestone => [milestone.milestoneId,milestone.totalIssues,milestone.openIssues,milestone.resolvedIssues,milestone.otherRetiredIssues])).toEqual([[full.milestoneId,4,0,1,3],[empty.milestoneId,0,0,0,0],[releaseRow.milestone_id,1,0,1,0]]);
    expect(readMilestonesOn(db,empty.milestoneId).milestones).toHaveLength(1);
    await expect(updateMilestone(context,full.milestoneId,{name:"x"},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toBeInstanceOf(MilestoneError);
  });
  test("retiring a subject as obsolete counts as other-retired, never as resolved", async () => {
    const current=revision();
    const retired=await addMilestone(context,{name:"Retirement",effortSessions:null,ordinal:20},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    issue("I-MILESTONE-7","resolved",retired.milestoneId);
    issue("I-MILESTONE-8","obsolete",retired.milestoneId);
    issue("I-MILESTONE-9","open",retired.milestoneId);
    const rollup=readMilestonesOn(db,retired.milestoneId).milestones[0]!;
    expect(rollup).toMatchObject({totalIssues:3,openIssues:1,resolvedIssues:1,otherRetiredIssues:1});
    // The disposition is not rewritten by the aggregate: the row still says obsolete.
    expect(readMilestonesOn(db,retired.milestoneId).issues.map(row => [row.id,row.disposition]).sort()).toEqual([
      ["I-MILESTONE-7","resolved"],["I-MILESTONE-8","obsolete"],["I-MILESTONE-9","open"],
    ]);
  });
  test("a staged collaboration store refuses the milestone path", async () => {
    const staged = checkout("milestone-store-staged");
    mkdirSync(staged.harnessDir!, { recursive: true });
    await initializeCollaborationStore(resolveCollaborationLocation(staged));
    const stagedDb = new DatabaseSync(resolveCollaborationLocation(staged).dbPath);
    try {
      await expect(addMilestone(staged,{name:"Staged",effortSessions:null,ordinal:0},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"collaboration.not-active"});
      expect(() => readMilestonesOn(stagedDb)).toThrow(expect.objectContaining({code:"store.not-active"}));
    } finally {
      stagedDb.close();
    }
  });
  test("repository-wide ordinal and name uniqueness refuses duplicates with list and add/update recovery", async () => {
    const before = revision();
    const backlog = await addMilestone(context, { name: "Backlog", effortSessions: null, ordinal: 200 }, { operationId: crypto.randomUUID(), expectedStoreRevision: before });
    const ordinalRefusal = (await addMilestone(context, { name: "Another", effortSessions: null, ordinal: 200 }, { operationId: crypto.randomUUID(), expectedStoreRevision: backlog.storeRevision }).catch((error: unknown) => error)) as MilestoneError;
    expect(ordinalRefusal).toMatchObject({ code: "milestone.ordinal-conflict" });
    expect(ordinalRefusal.message).toContain("mstar milestone list");
    expect(ordinalRefusal.message).toContain("mstar milestone add");
    expect(ordinalRefusal.message).toContain("mstar milestone update");

    const nameRefusal = (await addMilestone(context, { name: "  BACKLOG ", effortSessions: null, ordinal: 201 }, { operationId: crypto.randomUUID(), expectedStoreRevision: backlog.storeRevision }).catch((error: unknown) => error)) as MilestoneError;
    expect(nameRefusal).toMatchObject({ code: "milestone.name-conflict" });
    expect(nameRefusal.message).toContain("mstar milestone list");
    expect(nameRefusal.message).toContain("mstar milestone add");
    expect(nameRefusal.message).toContain("mstar milestone update");

    const current = revision();
    const updatedName = await updateMilestone(context, backlog.milestoneId, { name: "backlog" }, { operationId: crypto.randomUUID(), expectedStoreRevision: current });
    expect(updatedName.changed).toBe(true);
    const other = await addMilestone(context, { name: "Other lane", effortSessions: null, ordinal: 202 }, { operationId: crypto.randomUUID(), expectedStoreRevision: updatedName.storeRevision });
    await expect(updateMilestone(context, other.milestoneId, { name: "BACKLOG" }, { operationId: crypto.randomUUID(), expectedStoreRevision: other.storeRevision })).rejects.toMatchObject({ code: "milestone.name-conflict" });
    await expect(updateMilestone(context, other.milestoneId, { ordinal: 202 }, { operationId: crypto.randomUUID(), expectedStoreRevision: other.storeRevision })).resolves.toMatchObject({ changed: false });
  });
  test("milestone status rejects missing IDs across the repository", async () => {
    const current=revision();
    const own=await addMilestone(context,{name:"Own",effortSessions:null,ordinal:30},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    expect(readMilestonesOn(db,own.milestoneId).milestones).toHaveLength(1);
    expect(() => readMilestonesOn(db,"missing-milestone")).toThrow(expect.objectContaining({code:"milestone.not-found"}));
  });
  test("milestone store: delivery counts its open issues inside its own mutation, never from a prior read", async () => {
    const current=revision();
    const scheduled=await addMilestone(context,{name:"Delivery counts",effortSessions:null,ordinal:40},{operationId:crypto.randomUUID(),expectedStoreRevision:current});
    const activated=await updateMilestone(context,scheduled.milestoneId,{status:"active"},{operationId:crypto.randomUUID(),expectedStoreRevision:scheduled.storeRevision});
    expect(readMilestonesOn(db,scheduled.milestoneId).milestones[0]).toMatchObject({openIssues:0});
    issue("I-MILESTONE-DELIVERY","open",scheduled.milestoneId);
    await expect(updateMilestone(context,scheduled.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:activated.storeRevision})).rejects.toMatchObject({code:"milestone.open-issues"});
    db.prepare("update issues set disposition='resolved' where id='I-MILESTONE-DELIVERY'").run();
    const delivered=await updateMilestone(context,scheduled.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:activated.storeRevision});
    expect(delivered).toMatchObject({changed:true,storeRevision:activated.storeRevision+1});
  });
  test("milestone store: an empty milestone delivers on a complete observation, and an unavailable one refuses", async () => {
    const before=revision();
    const empty=await addMilestone(context,{name:"Empty delivery",effortSessions:null,ordinal:50},{operationId:crypto.randomUUID(),expectedStoreRevision:before});
    const activated=await updateMilestone(context,empty.milestoneId,{status:"active"},{operationId:crypto.randomUUID(),expectedStoreRevision:empty.storeRevision});
    expect(readMilestonesOn(db,empty.milestoneId).milestones[0]).toMatchObject({totalIssues:0,openIssues:0});
    const delivered=await updateMilestone(context,empty.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:activated.storeRevision});
    expect(delivered).toMatchObject({changed:true,storeRevision:activated.storeRevision+1});
    expect(readMilestonesOn(db,empty.milestoneId).milestones[0]).toMatchObject({status:"delivered",totalIssues:0,openIssues:0,resolvedIssues:0,otherRetiredIssues:0});

    const staged=checkout("milestone-store-delivery-staged");
    mkdirSync(staged.harnessDir!,{recursive:true});
    await initializeCollaborationStore(resolveCollaborationLocation(staged));
    await expect(updateMilestone(staged,empty.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"collaboration.not-active"});
    const missing=checkout("milestone-store-delivery-missing");
    mkdirSync(missing.harnessDir!,{recursive:true});
    await expect(updateMilestone(missing,empty.milestoneId,{status:"delivered"},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"collaboration.not-initialized"});
  });
  test("the milestone-name read returns repository names in ordinal order", async () => {
    const ordinals: Array<[string, number]> = [
      ["Test first", 100],
      ["Test second", 101],
      ["Other first", 102],
      ["Other second", 103],
    ];
    let current = revision();
    for (const [name, ordinal] of ordinals) {
      const added = await addMilestone(context, { name, effortSessions: null, ordinal }, { operationId: crypto.randomUUID(), expectedStoreRevision: current });
      current = added.storeRevision;
    }
    const query = queryMilestoneNames();
    expect(query.collaboration).toEqual({ scope: { kind: "repository", key: "milestone-names:repository" }, required: true });
    const handle = await openCollaborationStore(context, "read");
    try {
      const expected = (db.prepare("select name from milestones order by ordinal asc, milestone_id asc").all() as Array<{ name: string }>).map((row) => ({ name: row.name }));
      const result = query.run({ context, documents: [], collaboration: { db: handle.db }, remote: null, execution: null });
      expect(result.data.milestones).toEqual(expected);
      const positions = result.data.milestones.filter((entry) => ["Other first", "Other second", "Test first", "Test second"].includes(entry.name));
      expect(positions.map(({ name }) => name)).toEqual(["Test first", "Test second", "Other first", "Other second"]);
    } finally {
      handle.close();
    }
  });
  test("a staged lane refuses the milestone-name read", async () => {
    const staged = checkout("milestone-store-names-staged");
    mkdirSync(staged.harnessDir!, { recursive: true });
    await initializeCollaborationStore(resolveCollaborationLocation(staged));
    await expect(openCollaborationStore(staged, "read")).rejects.toMatchObject({ code: "collaboration.not-active" });
  });
});

describe("remote milestones", () => {
  test("a confirmed intent without a recorded result names a runnable outbox-show command", async () => {
    const fixture = createRemoteScope(root, "remote-milestones-recovery");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));

    const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    let revision = 0;
    try {
      const row = db
        .prepare("select revision from remote_observations")
        .get() as { revision?: unknown } | undefined;
      revision = typeof row?.revision === "number" ? row.revision : 0;
    } finally {
      db.close();
    }

    const operationId = crypto.randomUUID();
    const patch = { name: "Renamed delivery" };
    const origin = {
      verb: "milestone-update",
      request: { milestoneId: "milestone-1", patch, expectedStoreRevision: revision },
    };
    await prepareRemoteProjectWrite(context, {
      operationId,
      origin,
      next: (current) => current,
    });
    await confirmFrozenIntent(context, operationId);

    const refused = await updateMilestone(context, "milestone-1", patch, {
      operationId,
      expectedStoreRevision: revision,
    }).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "milestone.operation-conflict" });
    expect(refused).toBeInstanceOf(Error);
    const message = (refused as Error).message;
    expect(message).toContain("outbox-show");
    expect(message).toContain(`--operation ${operationId}`);
    expect(message).toContain("--harness");
  });

  test("a remote checkout groups MStar subjects under the observed repository milestones", async () => {
    const fixture = createRemoteScope(root, "remote-milestones");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));

    const view = await openRemoteReadView(context);
    expect(view.evidence.completeness).toBe("complete");
    const result = queryMilestones().run({ context, documents: [], collaboration: null, remote: view, execution: null });
    expect(result.data.milestones).toEqual([
      expect.objectContaining({
        milestoneId: "milestone-1",
        name: "First delivery",
        totalIssues: 1,
        openIssues: 1,
        resolvedIssues: 0,
      }),
    ]);
    expect(result.data.issues).toEqual([
      expect.objectContaining({ id: REMOTE_IDS.issueRef, disposition: "open", milestoneId: "milestone-1" }),
    ]);
    expect(result.data.unassignedIssues).toBe(0);
  });

  test("remote milestone writes validate effort sessions before enqueueing", async () => {
    const fixture = createRemoteScope(root, "remote-milestone-effort");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
    const invalid = ["soon", 0, 1.5] as unknown as (number | null)[];
    for (const effortSessions of invalid) {
      await expect(addMilestone(context,{name:"Valid",effortSessions,ordinal:0},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"milestone.invalid-input",message:"[milestone.invalid-input] Name, effort sessions, or ordinal is invalid."});
      await expect(updateMilestone(context,"milestone-1",{effortSessions},{operationId:crypto.randomUUID(),expectedStoreRevision:0})).rejects.toMatchObject({code:"milestone.invalid-input",message:"[milestone.invalid-input] Name, effort sessions, or ordinal is invalid."});
    }

    const view = await openRemoteReadView(context);
    expect(() => queryMilestones("milestone-absent").run({ context, documents: [], collaboration: null, remote: view, execution: null })).toThrow(
      expect.objectContaining({ code: "milestone.not-found" }),
    );
  });
  test("a remote checkout answers repository milestone names in one read", async () => {
    const fixture = createRemoteScope(root, "remote-milestone-names");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));

    const view = await openRemoteReadView(context);
    expect(view.evidence.completeness).toBe("complete");
    const result = queryMilestoneNames().run({ context, documents: [], collaboration: null, remote: view, execution: null });
    expect(result.data.milestones).toEqual([{ name: "First delivery" }]);
  });
});

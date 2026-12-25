import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, openCollaborationStore, withCollaborationWrite } from "@mstar-harness/engine/kernel";
import { executeCommand } from "../src/index.js";
import { failure, getMilestoneCommandDefinitions, MILESTONE_ISSUE_ROLLUP_LIMIT } from "../src/families/milestone.js";
import { assertClassifiedEnvelope } from "./navigation-family.test-support.js";
import type { InvocationContext } from "../src/types.js";

const HOME_ROOT = mkdtempSync(join(tmpdir(), "commands-milestone-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME_ROOT);
});

const root = mkdtempSync(join(tmpdir(), "commands-milestone-"));
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(root, { recursive: true, force: true });
  rmSync(HOME_ROOT, { recursive: true, force: true });
});
function invocation(cwd:string): InvocationContext { return { cwd,controlRoot:null,versions:{engine:null,cli:null,plugin:null,host:null,platform:null},signal:new AbortController().signal,effects:{spawnProcess:async()=>({exitCode:0,stdout:"",stderr:""})} } as InvocationContext; }
async function laneFixture(cwd: string, harness: string): Promise<void> {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(join(cwd, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${cwd.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(harness, { recursive: true });
  await ensureCollaborationAuthority({ harnessDir: harness });
  (await initializeStore({ harnessDir: harness })).close();
}
test("milestone failure recovery names executable commands for store and coordination codes", () => {
 const cases: Array<{ code: string; detail: string; expected: string[] }> = [
  { code: "store.not-initialized", detail: "missing store", expected: ["mstar harness init then mstar store init", "mstar milestone list"] },
  { code: "store.busy", detail: "competing writer", expected: ["mstar milestone list", "competing store writer"] },
  { code: "coordination.scope-mismatch", detail: "scope mismatch", expected: ["mstar milestone list --harness <root>", "recorded harness"] },
 ];
 const invalidTransition = failure("milestone.update", Object.assign(new Error("transition refused"), { code: "milestone.invalid-transition" }));
 const transitionRecovery = "details" in invalidTransition && typeof invalidTransition.details === "object" && invalidTransition.details !== null && "recovery" in invalidTransition.details && typeof invalidTransition.details.recovery === "string" ? invalidTransition.details.recovery : "";
 expect(transitionRecovery).toContain("--status active"); expect(transitionRecovery).not.toContain("--status planned");
 const seatRefusal = failure("milestone.assign", Object.assign(new Error("refused"), { code: "issue.scope-refused" }));
 const seatRecovery = "details" in seatRefusal && typeof seatRefusal.details === "object" && seatRefusal.details !== null && "recovery" in seatRefusal.details && typeof seatRefusal.details.recovery === "string" ? seatRefusal.details.recovery : "";
 for (const seat of ["pm", "mgr", "orche"]) expect(seatRecovery).toContain(seat);
 for (const entry of cases) {
  const error = Object.assign(new Error(entry.detail), { code: entry.code });
  const envelope = failure("milestone.list", error);
  expect(envelope.status).toBe("refused");
  expect(envelope.code).toBe(entry.code);
  const details = "details" in envelope && typeof envelope.details === "object" && envelope.details !== null ? envelope.details : undefined;
  const recovery = details !== undefined && "recovery" in details && typeof details.recovery === "string" ? details.recovery : "";
  expect(recovery).not.toBe("");
  for (const expected of entry.expected) expect(recovery).toContain(expected);
 }
});
test("milestone commands use store revision CAS with replay", async () => {
 const cwd=join(root,"fixture"), harness=join(cwd,".mstar");
 mkdirSync(cwd,{recursive:true}); await laneFixture(cwd,harness);
 const call=(id:string,input:unknown)=>executeCommand(id,input,invocation(cwd));
 const base={name:"First",ordinal:0,expectStore:0,operation:"add-1"};
 const added=await call("milestone.add",base); expect(added.status,JSON.stringify(added)).toBe("ok");
 const receipt=added.data as {milestoneId:string;storeRevision:number}; expect(receipt.storeRevision).toBe(1);
 const replay=await call("milestone.add",base); expect(replay.data).toEqual(added.data);
 const stale=await call("milestone.add",{...base,name:"Second",operation:"add-2"}); expect(stale.status).toBe("refused"); expect(stale.code).toBe("milestone.revision-conflict");
 const staleRecovery=(stale.details as {recovery?:string}|undefined)?.recovery ?? "";
 expect(staleRecovery).toContain("mstar milestone list"); expect(staleRecovery).toContain("mstar milestone add"); expect(staleRecovery).not.toContain("status --id");
 const list=await call("milestone.list",{}); expect(list.status).toBe("ok"); expect((list.data as {milestones:Array<{name:string}>}).milestones.map(row=>row.name)).toEqual(["First"]);
 const bad=await call("milestone.update",{id:receipt.milestoneId,expectStore:1,operation:"bad"}); expect(bad.exitCode).toBe(2);
 for (const definition of getMilestoneCommandDefinitions()) {
  expect(definition.cli.options.map((option)=>option.key)).not.toContain("project");
  expect(definition.input.safeParse({project:"proj",name:"X",ordinal:0}).success).toBe(false);
 }
});
test("name-only update leaves effortSessions optional and false clearEffortSessions does not select a patch", async () => {
 const cwd = join(root, "update-patch");
 const harness = join(cwd, ".mstar");
 mkdirSync(cwd, { recursive: true });
 await laneFixture(cwd, harness);
 const added = await executeCommand("milestone.add", {
  name: "Before", ordinal: 0, expectStore: 0, operation: "add-update",
 }, invocation(cwd));
 expect(added.status).toBe("ok");
 if (added.status !== "ok") return;
 const receipt = added.data as { milestoneId: string; storeRevision: number };
 const renamed = await executeCommand("milestone.update", {
  id: receipt.milestoneId, name: "After", expectStore: receipt.storeRevision, operation: "name-only",
 }, invocation(cwd));
 expect(renamed.status).toBe("ok");
 const noPatch = await executeCommand("milestone.update", {
  id: receipt.milestoneId, clearEffortSessions: false, expectStore: receipt.storeRevision + 1, operation: "false-clear",
 }, invocation(cwd));
 expect(noPatch.status).toBe("usage");
 const current = await executeCommand("milestone.list", {}, invocation(cwd));
 expect(current.status).toBe("ok");
 if (current.status === "ok") {
   expect(current.data).toMatchObject({
   milestones: [expect.objectContaining({ name: "After", effortSessions: null })],
  });
 }
});
test("shared admission distinguishes zero, false, and true selectors at real milestone consumers", async () => {
 const cwd=join(root,"shared-admission"), harness=join(cwd,".mstar"); mkdirSync(cwd,{recursive:true});
 await laneFixture(cwd,harness);
 const added=await executeCommand("milestone.add",{
  name:"Admission",ordinal:0,expectStore:0,operation:"add-admission",harness,
 },invocation(cwd));
 expect(added.status).toBe("ok");
 if (added.status!=="ok") return;
 const {milestoneId,storeRevision}=added.data as {milestoneId:string;storeRevision:number};
 const update=(overrides:Record<string,unknown>)=>executeCommand("milestone.update",{
  id:milestoneId,expectStore:storeRevision,operation:"update-admission",harness,...overrides,
 },invocation(cwd));
 const noPatch=await update({clearEffortSessions:false});
 expect(noPatch.details?.diagnostics).toContainEqual(expect.objectContaining({
  code:"alternative-required",expected:expect.stringContaining("at least one of"),
 }));
 const zero=await update({ordinal:0});
 expect(zero.status).toBe("ok");
 const exclusive=await update({effortSessions:3,clearEffortSessions:true});
 expect(exclusive.details?.diagnostics).toContainEqual(expect.objectContaining({code:"exclusive"}));

 const blankName=await update({name:"   ",effortSessions:3});
 expect(blankName).toMatchObject({status:"refused",code:"milestone.invalid-input"});
 expect(blankName.message).toContain("Name, effort sessions, or ordinal is invalid.");
 expect((blankName.details as {recovery?:string}|undefined)?.recovery).toContain("--effort-sessions <n>");

/** The grouped admission diagnostics of a usage envelope, or a failed read. */
const usageDiagnostics=(envelope:{status:string;details?:Record<string,unknown>})=>{
 const diagnostics=(envelope.details as {diagnostics?:unknown}|undefined)?.diagnostics;
 if(!Array.isArray(diagnostics))throw new Error(`usage envelope carries no grouped details.diagnostics: ${JSON.stringify(envelope)}`);
 return diagnostics as Array<Record<string,unknown>>;
};
const assignment=(clear:boolean)=>executeCommand("milestone.assign",{
 issue:"I-999999",clear,reason:"test",expectIssue:0,expectStore:storeRevision,
 operation:`assign-${clear}`,actor:"pm",harness,
},invocation(cwd));
// `clear=false` selects neither alternative: the selector admission refuses
// `exactly one of id | clear=true` before any engine work.
const falseSelector=await assignment(false);
expect(falseSelector).toMatchObject({status:"usage",code:"command.invalid-input",exitCode:2});
expect(usageDiagnostics(falseSelector)).toContainEqual(expect.objectContaining({
 code:"alternative-required",expected:expect.stringContaining("exactly one of"),
}));
// `clear=true` alone satisfies the selector, so admission passes and the
// instruction reaches the engine's own store boundary instead of a usage
// refusal; that real refusal is the observable proof the selector was accepted.
const trueSelector=await assignment(true);
expect(trueSelector).toMatchObject({status:"refused",code:"issue.not-found",exitCode:1});
});
test("milestone assignment authorizes by the actor seat and the revision CAS with no execution identity", async () => {
 const definition=getMilestoneCommandDefinitions().find((row)=>row.id==="milestone.assign");
 if(definition===undefined) throw new Error("milestone.assign has no command definition");
 expect(definition.cli.options.map((option)=>option.key)).not.toContain("sessionId");
 expect(definition.requirements.filter((row)=>row.name==="sessionRef")).toEqual([]);
 const cwd=join(root,"active-assignment"), harness=join(cwd,".mstar"); mkdirSync(cwd,{recursive:true});
 await laneFixture(cwd,harness);
 await withCollaborationWrite({harnessDir:harness},(handle)=>{
  handle.db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref) values('I-000506','Smoke issue','bug','high','impact','acceptance','now','now','I-000506','mstar:issue:00000000-0000-4000-8000-000000000506')").run();
 });
 const added=await executeCommand("milestone.add",{name:"Active milestone",ordinal:0,expectStore:0,operation:"add-active",harness},invocation(cwd));
 expect(added.status,JSON.stringify(added)).toBe("ok");
 if(added.status!=="ok") return;
 const milestone=added.data as {milestoneId:string;storeRevision:number};
 // One frozen request: the replay below must re-present the revisions the first attempt was judged against.
 const request={issue:"I-000506",id:milestone.milestoneId,reason:"I-000506 acceptance",expectIssue:1,expectStore:milestone.storeRevision,operation:"assign-active",actor:"pm",harness};
 const assign=(overrides:Record<string,unknown>)=>executeCommand("milestone.assign",{...request,...overrides},invocation(cwd));
 const wrongActor=await assign({operation:"assign-wrong-actor",actor:"fullstack-dev"});
 expect(wrongActor).toMatchObject({status:"refused",code:"issue.scope-refused",exitCode:1});
 const staleIssue=await assign({operation:"assign-stale-issue",expectIssue:2});
 expect(staleIssue).toMatchObject({status:"refused",code:"issue.revision-conflict"});
 const staleStore=await assign({operation:"assign-stale-store",expectStore:milestone.storeRevision+1});
 expect(staleStore).toMatchObject({status:"refused",code:"milestone.revision-conflict"});
 const first=await assign({});
 expect(first.status,JSON.stringify(first)).toBe("ok");
 if(first.status!=="ok") return;
 expect(first.data).toMatchObject({issueId:"I-000506",revision:2,created:false});
 const lane=await openCollaborationStore({harnessDir:harness},"read");
 try{
  expect(lane.db.prepare("select milestone_id from issues where id='I-000506'").get()).toEqual({milestone_id:milestone.milestoneId});
 }finally{ lane.close(); }
 expect(await assign({})).toEqual(first);
});
test("milestone list bounds and deduplicates its issue rollup", async () => {
 const cwd=join(root,"bounded-rollup"), harness=join(cwd,".mstar");
 mkdirSync(cwd,{recursive:true}); await laneFixture(cwd,harness);
 const added=await executeCommand("milestone.add",{name:"Bounded",ordinal:0,expectStore:0,operation:"add-bounded",harness},invocation(cwd));
 expect(added.status).toBe("ok");
 if(added.status!=="ok") return;
 const milestone=added.data as {milestoneId:string};
 await withCollaborationWrite({harnessDir:harness},(handle)=>{
  const stmt=handle.db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref,milestone_id,disposition) values(?,?,?,?,?,?,?,?,?,?,?,?)");
  for (let index=0; index<MILESTONE_ISSUE_ROLLUP_LIMIT+5; index+=1) {
   const id=`I-B${String(index).padStart(6,"0")}`;
   stmt.run(id,`Issue ${index}`,"bug","low","impact","acceptance","now","now",id,`mstar:issue:00000000-0000-4000-8000-${String(index).padStart(12,"0")}`,milestone.milestoneId,"resolved");
  }
 });
 const listed=await executeCommand("milestone.list",{harness},invocation(cwd));
 expect(listed.status).toBe("ok");
 if(listed.status!=="ok") return;
 const data=listed.data as { milestones: Array<{resolvedIssues:number}>; issues: Array<{id:string}>; issueRollupLimit:number; resolvedIssuesTruncated:boolean };
 expect(data.issueRollupLimit).toBe(MILESTONE_ISSUE_ROLLUP_LIMIT);
 expect(data.milestones[0]?.resolvedIssues).toBe(MILESTONE_ISSUE_ROLLUP_LIMIT+5);
 expect(data.issues).toHaveLength(MILESTONE_ISSUE_ROLLUP_LIMIT);
 expect(new Set(data.issues.map(({id})=>id)).size).toBe(MILESTONE_ISSUE_ROLLUP_LIMIT);
 expect(data.resolvedIssuesTruncated).toBe(true);
});

test("collaboration command evidence: milestone list carries the repository lane observation", async () => {
 const cwd=join(root,"evidence"), harness=join(cwd,".mstar");
 mkdirSync(cwd,{recursive:true}); await laneFixture(cwd,harness);
 const listed=await executeCommand("milestone.list",{harness},invocation(cwd));
 expect(listed.status).toBe("ok");
 if(listed.status!=="ok") return;
 const read=listed.data as { milestones: unknown[]; collaboration: { scope:{kind:string;key:string};completeness:string;asOf:string } };
 expect(read.collaboration).toMatchObject({ scope:{kind:"milestone",key:"milestones:repository"}, completeness:"complete" });
 expect(Number.isNaN(Date.parse(read.collaboration.asOf))).toBe(false);
});

test("milestone.assign authorizes mgr and orche, refuses leaf seats with all lead seats, and publishes actor vocabulary", async () => {
 const definition=getMilestoneCommandDefinitions().find((row)=>row.id==="milestone.assign");
 if(definition===undefined) throw new Error("milestone.assign has no command definition");
 const actorReqs=definition.requirements.filter((row)=>row.name==="actor");
 expect(actorReqs.map((row)=>row.route).sort()).toEqual(["cli","mcp"]);
 for (const req of actorReqs) {
  expect(req.constraint).toContain("pm");
  expect(req.constraint).toContain("mgr");
  expect(req.constraint).toContain("orche");
 }
 expect(definition.cli.options.find((option)=>option.key==="actor")?.help).toContain("orche");
 const cwd=join(root,"mgr-assignment"), harness=join(cwd,".mstar");
 mkdirSync(cwd,{recursive:true}); await laneFixture(cwd,harness);
 await withCollaborationWrite({harnessDir:harness},(handle)=>{
  handle.db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref) values('I-000601','Mgr issue','bug','high','impact','acceptance','now','now','I-000601','mstar:issue:00000000-0000-4000-8000-000000000601')").run();
  handle.db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref) values('I-000602','Orche issue','bug','high','impact','acceptance','now','now','I-000602','mstar:issue:00000000-0000-4000-8000-000000000602')").run();
 });
 const added=await executeCommand("milestone.add",{name:"Mgr milestone",ordinal:0,expectStore:0,operation:"add-mgr",harness},invocation(cwd));
 expect(added.status,JSON.stringify(added)).toBe("ok");
 if(added.status!=="ok") return;
 const milestone=added.data as {milestoneId:string;storeRevision:number};
 const refused=await executeCommand("milestone.assign",{
  issue:"I-000601",id:milestone.milestoneId,reason:"leaf attempt",expectIssue:1,expectStore:milestone.storeRevision,operation:"assign-leaf",actor:"fullstack-dev",harness,
 },invocation(cwd));
 expect(refused).toMatchObject({status:"refused",code:"issue.scope-refused",exitCode:1});
 expect(refused.message).toContain("pm");
 expect(refused.message).toContain("mgr");
 expect(refused.message).toContain("orche");
 const refusalRecovery=String(refused.details?.recovery ?? "");
 expect(refusalRecovery).toContain("pm");
 expect(refusalRecovery).toContain("mgr");
 expect(refusalRecovery).toContain("orche");

 const assigned=await executeCommand("milestone.assign",{
  issue:"I-000601",id:milestone.milestoneId,reason:"mgr assignment",expectIssue:1,expectStore:milestone.storeRevision,operation:"assign-mgr",actor:"mgr",harness,
 },invocation(cwd));
 expect(assigned.status,JSON.stringify(assigned)).toBe("ok");
 if(assigned.status!=="ok") return;
 expect(assigned.data).toMatchObject({issueId:"I-000601",revision:2,created:false,operationId:"assign-mgr"});

 const orcheAssigned=await executeCommand("milestone.assign",{
  issue:"I-000602",id:milestone.milestoneId,reason:"orche assignment",expectIssue:1,expectStore:milestone.storeRevision+1,operation:"assign-orche",actor:"orche",harness,
 },invocation(cwd));
 expect(orcheAssigned.status,JSON.stringify(orcheAssigned)).toBe("ok");
 if(orcheAssigned.status!=="ok") return;
 expect(orcheAssigned.data).toMatchObject({issueId:"I-000602",revision:2,created:false,operationId:"assign-orche"});
});

test("milestone write verbs auto-generate operation UUID and derive expectStore when omitted while keeping explicit CAS strict", async () => {
 const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 for (const verb of ["milestone.add", "milestone.update", "milestone.assign"] as const) {
  const def = getMilestoneCommandDefinitions().find((row) => row.id === verb);
  if (def === undefined) throw new Error(`missing definition ${verb}`);
  for (const key of ["operation", "expectStore"] as const) {
   expect(def.cli.options.find((option) => option.key === key)?.required).toBe(false);
   for (const route of ["cli", "mcp"] as const) {
    expect(def.requirements.find((row) => row.route === route && row.name === key)?.required).toBe(false);
   }
  }
 }
 const cwd = join(root, "optional-ergonomics");
 const harness = join(cwd, ".mstar");
 mkdirSync(cwd, { recursive: true });
 await laneFixture(cwd, harness);
 await withCollaborationWrite({ harnessDir: harness }, (handle) => {
  handle.db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref) values('I-000701','Ergonomic issue','bug','high','impact','acceptance','now','now','I-000701','mstar:issue:00000000-0000-4000-8000-000000000701')").run();
 });
 const added = await executeCommand("milestone.add", { name: "Auto", ordinal: 0, harness }, invocation(cwd));
 expect(added.status, JSON.stringify(added)).toBe("ok");
 if (added.status !== "ok") return;
 const addedData = added.data as { milestoneId: string; storeRevision: number; operationId: string };
 expect(addedData.operationId).toMatch(uuidRe);
 const updated = await executeCommand("milestone.update", { id: addedData.milestoneId, name: "Auto 2", harness }, invocation(cwd));
 expect(updated.status, JSON.stringify(updated)).toBe("ok");
 if (updated.status !== "ok") return;
 const updatedData = updated.data as { storeRevision: number; operationId: string };
 expect(updatedData.operationId).toMatch(uuidRe);
 expect(updatedData.storeRevision).toBeGreaterThan(addedData.storeRevision);
 const assigned = await executeCommand("milestone.assign", {
  issue: "I-000701", id: addedData.milestoneId, reason: "auto assign", expectIssue: 1, actor: "pm", harness,
 }, invocation(cwd));
 expect(assigned.status, JSON.stringify(assigned)).toBe("ok");
 if (assigned.status !== "ok") return;
 expect((assigned.data as { operationId: string }).operationId).toMatch(uuidRe);
 const stale = await executeCommand("milestone.update", {
  id: addedData.milestoneId, name: "Stale", expectStore: 0, harness,
 }, invocation(cwd));
 expect(stale).toMatchObject({ status: "refused", code: "milestone.revision-conflict" });
});

test("milestone.list refusal on an uninitialized store carries navigation", async () => {
 const navRoot = mkdtempSync(join(tmpdir(), "nav-milestone-"));
 try {
  const result = await executeCommand("milestone.list", { harness: navRoot }, invocation(navRoot));
  expect(["ok", "refused"]).toContain(result.status);
  assertClassifiedEnvelope(result);
 } finally {
  rmSync(navRoot, { recursive: true, force: true });
 }
});

test("milestone failure handles collaboration.upgrade-required and collaboration.not-initialized explicitly", () => {
 const upgradeError = Object.assign(new Error("schema behind"), { code: "collaboration.upgrade-required" });
 const upgrade = failure("milestone.list", upgradeError);
 expect(upgrade.status).toBe("refused");
 if (upgrade.status === "refused") {
  expect(upgrade.details?.recovery).toContain("mstar store upgrade --operator <name>");
  expect(upgrade.details?.recovery).not.toContain("List the repository milestones");
 }

 const notInitError = Object.assign(new Error("no authority"), { code: "collaboration.not-initialized" });
 const notInit = failure("milestone.list", notInitError);
 expect(notInit.status).toBe("refused");
 if (notInit.status === "refused") {
  expect(notInit.details?.recovery).toContain("mstar store init");
  expect(notInit.details?.recovery).toContain("remote bind");
  expect(notInit.details?.recovery).not.toContain("List the repository milestones");
 }
});

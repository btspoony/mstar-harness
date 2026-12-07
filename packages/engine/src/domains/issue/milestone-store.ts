import { createHash, randomUUID } from "node:crypto";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { withCollaborationWrite } from "../../kernel/collaboration-store.js";
import {
  MilestoneError,
  StoreError,
  TERMINAL_DISPOSITIONS,
  type Disposition,
  type MilestoneAdd,
  type MilestoneIssueDTO,
  type MilestoneMutation,
  type MilestoneNamesRead,
  type MilestonePatch,
  type MilestoneRead,
  type MilestoneReceipt,
  type ProjectMilestoneDTO,
  type ProjectMilestoneStatus,
  type StoreContext,
  type StoreDb,
  type StoreReadQuery,
} from "../../kernel/contracts.js";

export {
  MilestoneError,
  type MilestoneAdd,
  type MilestoneAssignment,
  type MilestoneIssueDTO,
  type MilestoneMutation,
  type MilestoneNamesRead,
  type MilestonePatch,
  type MilestoneRead,
  type MilestoneReceipt,
  type ProjectMilestoneDTO,
  type ProjectMilestoneStatus,
} from "../../kernel/contracts.js";

/** Raise a typed `MilestoneError`. */
export function failMilestone(code: MilestoneError["code"], message: string): never {
  throw new MilestoneError(code, message);
}

function guard(db: StoreDb): void {
  const row = db.prepare("select authority_state from collaboration_meta where id = 1").get() as
    | { authority_state?: unknown }
    | undefined;
  if (row?.authority_state !== "active") {
    failMilestone("store.not-active", "Milestone access requires an active collaboration authority.");
  }
}

const OTHER_RETIRED_DISPOSITION_SQL = TERMINAL_DISPOSITIONS.filter((value) => value !== "resolved")
  .map((value) => `'${value}'`)
  .join(",");

function project(db: StoreDb, projectId: string): void {
  if (!db.prepare("select 1 from projects where project_id=?").get(projectId)) {
    failMilestone("milestone.project-not-found", `Project ${projectId} does not exist.`);
  }
}

export function validEffortSessions(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 1);
}

export function validMilestoneName(name: unknown): name is string {
  return typeof name === "string" && name.trim().length > 0;
}

export function validMilestoneOrdinal(ordinal: unknown): ordinal is number {
  return typeof ordinal === "number" && Number.isSafeInteger(ordinal) && ordinal >= 0;
}

export const MILESTONE_TRANSITIONS: Record<ProjectMilestoneStatus, ProjectMilestoneStatus[]> = {
  planned: ["planned", "active", "dropped"],
  active: ["active", "planned", "delivered", "dropped"],
  delivered: ["delivered", "active"],
  dropped: ["dropped", "active"],
};

function write<T>(context: StoreContext, fn: (db: StoreDb) => T): Promise<T> {
  return withCollaborationWrite(context, (handle) => fn(handle.db));
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function remoteModeUnavailable(verb: string): StoreError {
  return new StoreError(
    "collaboration.mode-unavailable",
    `${verb} requires remote collaboration composition in remote mode; invoke it through the milestone facade or application/issue.`,
  );
}

function mutate(
  db: StoreDb,
  projectId: string,
  milestoneId: string,
  patch: MilestonePatch | MilestoneAdd,
  mutation: MilestoneMutation,
  adding: boolean,
): MilestoneReceipt {
  guard(db);
  if (
    !mutation ||
    typeof mutation.operationId !== "string" ||
    !mutation.operationId.trim() ||
    !Number.isSafeInteger(mutation.expectedStoreRevision) ||
    mutation.expectedStoreRevision < 0
  ) {
    failMilestone("milestone.invalid-input", "A non-empty operationId and non-negative expected store revision are required.");
  }
  if (patch.name !== undefined && !validMilestoneName(patch.name)) {
    failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
  }
  const normalizedPatch = { ...patch, ...(patch.name === undefined ? {} : { name: patch.name.trim() }) };
  const hash = requestHash({
    domain: "milestone",
    action: adding ? "add" : "update",
    projectId,
    milestoneId: adding ? null : milestoneId,
    patch: normalizedPatch,
    expectedStoreRevision: mutation.expectedStoreRevision,
  });
  const prior = db
    .prepare("select request_hash, result_json from collaboration_operations where key_space='standalone' and operation_id=?")
    .get(mutation.operationId) as { request_hash: string; result_json: string } | undefined;
  if (prior) {
    if (prior.request_hash !== hash) failMilestone("store.operation-conflict", "operationId was reused for a different request.");
    return JSON.parse(prior.result_json) as MilestoneReceipt;
  }
  project(db, projectId);
  const store = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
  if (store.revision !== mutation.expectedStoreRevision) {
    failMilestone("milestone.revision-conflict", "Store revision changed since it was observed.");
  }
  if (
    adding
      ? !validMilestoneName(patch.name) || !validMilestoneOrdinal(patch.ordinal) || !validEffortSessions(patch.effortSessions)
      : (patch.name !== undefined && !validMilestoneName(patch.name)) ||
        (patch.effortSessions !== undefined && !validEffortSessions(patch.effortSessions)) ||
        (patch.ordinal !== undefined && !validMilestoneOrdinal(patch.ordinal))
  ) {
    failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
  }
  const now = new Date().toISOString();
  let revision = 1;
  let changed = true;
  if (adding) {
    milestoneId = randomUUID();
    const add = patch as MilestoneAdd;
    db.prepare(
      "insert into project_milestones(milestone_id,project_id,name,effort_sessions,status,ordinal,revision,created_at,updated_at) values(?,?,?,?,'planned',?,1,?,?)",
    ).run(milestoneId, projectId, add.name.trim(), add.effortSessions, add.ordinal, now, now);
  } else {
    const row = db
      .prepare(
        "select name,effort_sessions as effortSessions,status,ordinal,revision from project_milestones where milestone_id=? and project_id=?",
      )
      .get(milestoneId, projectId) as
      | { name: string; effortSessions: number | null; status: ProjectMilestoneStatus; ordinal: number; revision: number }
      | undefined;
    if (!row) throw new MilestoneError("milestone.not-found", `Milestone ${milestoneId} does not exist in project ${projectId}.`);
    const update = patch as MilestonePatch;
    const nextStatus = update.status ?? row.status;
    const statuses: ProjectMilestoneStatus[] = ["planned", "active", "delivered", "dropped"];
    if (!statuses.includes(nextStatus)) failMilestone("milestone.invalid-input", "Milestone status is invalid.");
    if (!MILESTONE_TRANSITIONS[row.status].includes(nextStatus)) {
      failMilestone("milestone.invalid-transition", `Cannot transition ${row.status} to ${nextStatus}.`);
    }
    if (nextStatus === "delivered") {
      const counts = db
        .prepare("select sum(case when disposition='open' then 1 else 0 end) as open from issues where project_id=? and milestone_id=?")
        .get(projectId, milestoneId) as { open: number | null };
      if (counts.open) failMilestone("milestone.open-issues", "A milestone with open issues cannot be delivered.");
    }
    const name = update.name === undefined ? row.name : update.name.trim();
    const effortSessions = update.effortSessions === undefined ? row.effortSessions : update.effortSessions;
    const ordinal = update.ordinal === undefined ? row.ordinal : update.ordinal;
    changed = name !== row.name || effortSessions !== row.effortSessions || ordinal !== row.ordinal || nextStatus !== row.status;
    revision = row.revision + (changed ? 1 : 0);
    if (changed) {
      db.prepare(
        "update project_milestones set name=?,effort_sessions=?,ordinal=?,status=?,revision=?,updated_at=? where milestone_id=? and project_id=?",
      ).run(name, effortSessions, ordinal, nextStatus, revision, now, milestoneId, projectId);
    }
  }
  if (changed) db.prepare("update collaboration_meta set revision=revision+1 where id=1").run();
  const current = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
  const receipt: MilestoneReceipt = { projectId, milestoneId, revision, storeRevision: current.revision, changed };
  db.prepare(
    "insert into collaboration_operations(key_space,operation_id,request_hash,result_json,committed_at) values('standalone',?,?,?,?)",
  ).run(mutation.operationId, hash, JSON.stringify(receipt), now);
  return receipt;
}

/** Add a milestone in the local or mirror collaboration store. */
export async function addMilestoneLocal(
  context: StoreContext,
  input: MilestoneAdd,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteModeUnavailable("addMilestone");
  return write(context, (db) => mutate(db, input.projectId, "", input, mutation, true));
}

/** Update a milestone in the local or mirror collaboration store. */
export async function updateMilestoneLocal(
  context: StoreContext,
  projectId: string,
  milestoneId: string,
  patch: MilestonePatch,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (
    !patch ||
    !Object.keys(patch).length ||
    Object.keys(patch).some((key) => !["name", "effortSessions", "ordinal", "status"].includes(key))
  ) {
    return Promise.reject(new MilestoneError("milestone.invalid-input", "A non-empty milestone patch is required."));
  }
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteModeUnavailable("updateMilestone");
  return write(context, (db) => mutate(db, projectId, milestoneId, patch, mutation, false));
}

/** Remove an empty milestone in the local or mirror collaboration store. */
export async function removeMilestoneLocal(
  context: StoreContext,
  projectId: string,
  milestoneId: string,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteModeUnavailable("removeMilestone");
  return write(context, (db) => {
    guard(db);
    if (
      !mutation ||
      typeof mutation.operationId !== "string" ||
      !mutation.operationId.trim() ||
      !Number.isSafeInteger(mutation.expectedStoreRevision) ||
      mutation.expectedStoreRevision < 0
    ) {
      failMilestone("milestone.invalid-input", "A non-empty operationId and non-negative expected store revision are required.");
    }
    const hash = requestHash({
      domain: "milestone",
      action: "remove",
      projectId,
      milestoneId,
      patch: null,
      expectedStoreRevision: mutation.expectedStoreRevision,
    });
    const prior = db
      .prepare("select request_hash, result_json from collaboration_operations where key_space='standalone' and operation_id=?")
      .get(mutation.operationId) as { request_hash: string; result_json: string } | undefined;
    if (prior) {
      if (prior.request_hash !== hash) failMilestone("store.operation-conflict", "operationId was reused for a different request.");
      return JSON.parse(prior.result_json) as MilestoneReceipt;
    }
    project(db, projectId);
    const store = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
    if (store.revision !== mutation.expectedStoreRevision) {
      failMilestone("milestone.revision-conflict", "Store revision changed since it was observed.");
    }
    const row = db
      .prepare("select milestone_id, project_id, revision from project_milestones where milestone_id=? and project_id=?")
      .get(milestoneId, projectId) as { milestone_id: string; project_id: string; revision: number } | undefined;
    if (!row) failMilestone("milestone.not-found", `Milestone ${milestoneId} does not exist in project ${projectId}.`);
    const held = db
      .prepare("select count(*) as total, sum(case when disposition='open' then 1 else 0 end) as open from issues where project_id=? and milestone_id=?")
      .get(projectId, milestoneId) as { total: number; open: number | null };
    if (held.total > 0) {
      const open = held.open ?? 0;
      failMilestone(
        "milestone.not-empty",
        `Milestone ${milestoneId} still holds ${held.total} issue(s): ${open} open, ${held.total - open} settled (resolved/waived/duplicate/superseded) \u2014 settled rows count too, so a milestone carrying only retired issues cannot be removed either. Reassign them to another milestone or clear their assignment with \`mstar milestone assign --project ${projectId} --issue <issue-id> --clear --reason <text> --expect-issue <revision> --expect-store ${store.revision} --operation <id> --actor <role>\`, then retry the removal.`,
      );
    }
    const now = new Date().toISOString();
    db.prepare("delete from project_milestones where milestone_id=? and project_id=?").run(milestoneId, projectId);
    db.prepare("update collaboration_meta set revision=revision+1 where id=1").run();
    const current = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
    const receipt: MilestoneReceipt = { projectId, milestoneId, revision: row.revision, storeRevision: current.revision, changed: true };
    db.prepare(
      "insert into collaboration_operations(key_space,operation_id,request_hash,result_json,committed_at) values('standalone',?,?,?,?)",
    ).run(mutation.operationId, hash, JSON.stringify(receipt), now);
    return receipt;
  });
}

/** Read milestones and assigned issues for a project on an open store handle. */
export function readMilestonesOn(db: StoreDb, projectId: string, milestoneId?: string): MilestoneRead {
  guard(db);
  project(db, projectId);
  if (milestoneId !== undefined) {
    const owner = db.prepare("select project_id from project_milestones where milestone_id=?").get(milestoneId) as
      | { project_id: string }
      | undefined;
    if (!owner) return failMilestone("milestone.not-found", `Milestone ${milestoneId} does not exist.`);
    if (owner.project_id !== projectId) {
      failMilestone("milestone.project-mismatch", `Milestone ${milestoneId} does not belong to project ${projectId}.`);
    }
  }
  const filter = milestoneId === undefined ? "" : " and m.milestone_id=?";
  const params = milestoneId === undefined ? [projectId] : [projectId, milestoneId];
  const rows = db
    .prepare(
      `select m.milestone_id,m.project_id,m.name,m.effort_sessions,m.status,m.ordinal,m.revision,m.created_at,m.updated_at,count(i.id) total_issues,sum(case when i.disposition='open' then 1 else 0 end) open_issues,sum(case when i.disposition='resolved' then 1 else 0 end) resolved_issues,sum(case when i.disposition in (${OTHER_RETIRED_DISPOSITION_SQL}) then 1 else 0 end) other_retired_issues from project_milestones m left join issues i on i.milestone_id=m.milestone_id and i.project_id=m.project_id where m.project_id=?${filter} group by m.milestone_id order by m.ordinal,m.milestone_id`,
    )
    .all(...params) as Array<Record<string, unknown>>;
  const milestones: ProjectMilestoneDTO[] = rows.map((r) => {
    const resolvedIssues = Number(r.resolved_issues) || 0;
    const otherRetiredIssues = Number(r.other_retired_issues) || 0;
    const openIssues = Number(r.open_issues) || 0;
    return {
      milestoneId: String(r.milestone_id),
      projectId: String(r.project_id),
      name: String(r.name),
      effortSessions: r.effort_sessions as number | null,
      status: r.status as ProjectMilestoneStatus,
      ordinal: Number(r.ordinal),
      revision: Number(r.revision),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      totalIssues: Number(r.total_issues),
      openIssues,
      resolvedIssues,
      otherRetiredIssues,
    };
  });
  const issues = (
    db
      .prepare(
        `select id,title,acceptance,disposition,revision,milestone_id from issues where project_id=? and milestone_id is not null${milestoneId === undefined ? "" : " and milestone_id=?"} order by milestone_id,id`,
      )
      .all(...params) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    acceptance: String(r.acceptance),
    disposition: r.disposition as Disposition,
    revision: Number(r.revision),
    milestoneId: String(r.milestone_id),
  }));
  const unassigned = db.prepare("select count(*) as count from issues where project_id=? and milestone_id is null").get(projectId) as {
    count: number;
  };
  return { projectId, milestones, issues, unassignedIssues: unassigned.count };
}

/** Read milestone names across all projects on an open store handle. */
export function readMilestoneNamesOn(db: StoreDb): MilestoneNamesRead {
  guard(db);
  const absent = db
    .prepare(
      `select distinct i.project_id as id from issues i
       where not exists (select 1 from projects p where p.project_id = i.project_id)
       order by i.project_id asc`,
    )
    .get() as { id: unknown } | undefined;
  if (absent !== undefined) project(db, String(absent.id));
  const rows = db
    .prepare(
      `with project_ids as (
         select project_id as id from projects
         union select project_id as id from issues
       )
       select m.project_id as project_id, m.name as name
       from project_milestones m
       join project_ids on project_ids.id = m.project_id
       left join projects on projects.project_id = project_ids.id
       order by coalesce(projects.title, project_ids.id) asc, project_ids.id asc, m.ordinal asc, m.milestone_id asc`,
    )
    .all() as Array<{ project_id: unknown; name: unknown }>;
  return { milestones: rows.map((row) => ({ projectId: String(row.project_id), name: String(row.name) })) };
}

/** Build a local-only milestone read query descriptor. */
export function queryMilestonesLocal(projectId: string, milestoneId?: string): StoreReadQuery<MilestoneRead> {
  return {
    view: milestoneId ? "milestone-status" : "milestones",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "milestone", key: milestoneId === undefined ? projectId : `${projectId}:${milestoneId}` }, required: true, projectIds: [projectId] },
    execution: "not-requested",
    run: (sources) => {
      if (sources.remote !== null) throw remoteModeUnavailable("queryMilestones");
      if (sources.collaboration === null) {
        throw new MilestoneError("store.not-active", "This milestone read requires the collaboration authority, which was not opened for this request.");
      }
      return { data: readMilestonesOn(sources.collaboration.db, projectId, milestoneId) };
    },
  };
}

/** Build a local-only milestone-names query descriptor. */
export function queryMilestoneNamesLocal(): StoreReadQuery<MilestoneNamesRead> {
  return {
    view: "milestone-names",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "repository", key: "milestone-names:repository" }, required: true },
    execution: "not-requested",
    run: (sources) => {
      if (sources.remote !== null) throw remoteModeUnavailable("queryMilestoneNames");
      if (sources.collaboration === null) {
        throw new MilestoneError("store.not-active", "This milestone read requires the collaboration authority, which was not opened for this request.");
      }
      return { data: readMilestoneNamesOn(sources.collaboration.db) };
    },
  };
}

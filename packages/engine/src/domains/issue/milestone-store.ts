import { createHash, randomUUID } from "node:crypto";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { withCollaborationWrite } from "../../kernel/collaboration-store.js";
import {
  MILESTONE_STATUSES,
  MilestoneError,
  StoreError,
  TERMINAL_DISPOSITIONS,
  type Disposition,
  type MilestoneAdd,
  type MilestoneMutation,
  type MilestoneNamesRead,
  type MilestonePatch,
  type MilestoneRead,
  type MilestoneReceipt,
  type RepositoryMilestoneDTO,
  type ProjectMilestoneStatus,
  type StoreContext,
  type StoreDb,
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
  type RepositoryMilestoneDTO,
  type ProjectMilestoneStatus,
} from "../../kernel/contracts.js";

/** Raise a typed `MilestoneError`. */
export function failMilestone(code: MilestoneError["code"], message: string): never {
  throw new MilestoneError(code, message);
}

function refuseProviderManagedMilestone(provider: string, milestoneId: string): never {
  const where = provider === "github" ? "GitHub" : "Linear";
  return failMilestone(
    "milestone.provider-managed",
    `Milestone ${milestoneId} is a read-only cache row imported from ${where}; edit it natively in ${where} and re-import it with \`mstar issue-sync ingest --records <file|->\`. Nothing was written.`,
  );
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

function foldMilestoneName(value: string): string {
  return value
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replaceAll("\u00df", "ss")
    .replaceAll("\u1e9e", "ss");
}

function assertUniqueMilestone(
  db: StoreDb,
  input: { name: string; ordinal: number; excludeId: string | null },
): void {
  const rows = db.prepare("select milestone_id, name, ordinal from milestones").all() as Array<{
    milestone_id: string;
    name: string;
    ordinal: number;
  }>;
  const ordinalHit = rows.find((row) => row.milestone_id !== input.excludeId && row.ordinal === input.ordinal);
  if (ordinalHit !== undefined) {
    failMilestone(
      "milestone.ordinal-conflict",
      `Ordinal ${input.ordinal} is already held by milestone ${ordinalHit.milestone_id}; repository milestones share one ordinal sequence. ` +
        "Read existing milestones with `mstar milestone list`, then retry `mstar milestone add` or `mstar milestone update` with a free ordinal.",
    );
  }
  const folded = foldMilestoneName(input.name);
  const nameHit = rows.find((row) => row.milestone_id !== input.excludeId && foldMilestoneName(row.name) === folded);
  if (nameHit !== undefined) {
    failMilestone(
      "milestone.name-conflict",
      `Milestone name ${JSON.stringify(input.name.trim())} conflicts with milestone ${nameHit.milestone_id} across the repository ` +
        "(NFC, trim and casefold uniqueness). Read existing milestones with `mstar milestone list`, then retry " +
        "`mstar milestone add` or `mstar milestone update` with a different name.",
    );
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
  active: [...MILESTONE_STATUSES],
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
    const name = add.name.trim();
    assertUniqueMilestone(db, { name, ordinal: add.ordinal, excludeId: null });
    db.prepare(
      "insert into milestones(milestone_id,name,effort_sessions,status,ordinal,revision,created_at,updated_at) values(?,?,?,'planned',?,1,?,?)",
    ).run(milestoneId, name, add.effortSessions, add.ordinal, now, now);
  } else {
    const row = db
      .prepare(
        "select name,effort_sessions as effortSessions,status,ordinal,revision,provider from milestones where milestone_id=?",
      )
      .get(milestoneId) as
      | {
          name: string;
          effortSessions: number | null;
          status: ProjectMilestoneStatus;
          ordinal: number;
          revision: number;
          provider: string | null;
        }
      | undefined;
    if (!row) throw new MilestoneError("milestone.not-found", `Milestone ${milestoneId} does not exist.`);
    if (row.provider !== null) refuseProviderManagedMilestone(row.provider, milestoneId);
    const update = patch as MilestonePatch;
    const nextStatus = update.status ?? row.status;
    if (!(MILESTONE_STATUSES as readonly string[]).includes(nextStatus)) {
      failMilestone("milestone.invalid-input", "Milestone status is invalid.");
    }
    if (!MILESTONE_TRANSITIONS[row.status].includes(nextStatus)) {
      failMilestone("milestone.invalid-transition", `Cannot transition ${row.status} to ${nextStatus}.`);
    }
    if (nextStatus === "delivered") {
      const counts = db
        .prepare("select sum(case when disposition='open' then 1 else 0 end) as open from issues where milestone_id=?")
        .get(milestoneId) as { open: number | null };
      if (counts.open) failMilestone("milestone.open-issues", "A milestone with open issues cannot be delivered.");
    }
    const name = update.name === undefined ? row.name : update.name.trim();
    const effortSessions = update.effortSessions === undefined ? row.effortSessions : update.effortSessions;
    const ordinal = update.ordinal === undefined ? row.ordinal : update.ordinal;
    changed = name !== row.name || effortSessions !== row.effortSessions || ordinal !== row.ordinal || nextStatus !== row.status;
    if (changed) {
      assertUniqueMilestone(db, { name, ordinal, excludeId: milestoneId });
    }
    revision = row.revision + (changed ? 1 : 0);
    if (changed) {
      db.prepare(
        "update milestones set name=?,effort_sessions=?,ordinal=?,status=?,revision=?,updated_at=? where milestone_id=?",
      ).run(name, effortSessions, ordinal, nextStatus, revision, now, milestoneId);
    }
  }
  if (changed) db.prepare("update collaboration_meta set revision=revision+1 where id=1").run();
  const current = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
  const receipt: MilestoneReceipt = { milestoneId, revision, storeRevision: current.revision, changed };
  db.prepare(
    "insert into collaboration_operations(key_space,operation_id,request_hash,result_json,committed_at) values('standalone',?,?,?,?)",
  ).run(mutation.operationId, hash, JSON.stringify(receipt), now);
  return receipt;
}

/** Add a repo-scoped milestone in the local or mirror collaboration store. */
export async function addMilestoneLocal(
  context: StoreContext,
  input: MilestoneAdd,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteModeUnavailable("addMilestone");
  return write(context, (db) => mutate(db, "", input, mutation, true));
}

/** Update a repo-scoped milestone in the local or mirror collaboration store. */
export async function updateMilestoneLocal(
  context: StoreContext,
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
  return write(context, (db) => mutate(db, milestoneId, patch, mutation, false));
}

/** Remove an empty milestone in the local or mirror collaboration store. */
export async function removeMilestoneLocal(
  context: StoreContext,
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
    const store = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
    if (store.revision !== mutation.expectedStoreRevision) {
      failMilestone("milestone.revision-conflict", "Store revision changed since it was observed.");
    }
    const row = db
      .prepare("select milestone_id, revision, provider from milestones where milestone_id=?")
      .get(milestoneId) as { milestone_id: string; revision: number; provider: string | null } | undefined;
    if (!row) failMilestone("milestone.not-found", `Milestone ${milestoneId} does not exist.`);
    if (row.provider !== null) refuseProviderManagedMilestone(row.provider, milestoneId);
    const held = db
      .prepare("select count(*) as total, sum(case when disposition='open' then 1 else 0 end) as open from issues where milestone_id=?")
      .get(milestoneId) as { total: number; open: number | null };
    if (held.total > 0) {
      const open = held.open ?? 0;
      failMilestone(
        "milestone.not-empty",
        `Milestone ${milestoneId} still holds ${held.total} issue(s): ${open} open, ${held.total - open} settled (resolved/waived/duplicate/superseded) \u2014 settled rows count too, so a milestone carrying only retired issues cannot be removed either. Reassign them to another milestone or clear their assignment with \`mstar milestone assign --issue <issue-id> --clear --reason <text> --expect-issue <revision> --expect-store ${store.revision} --operation <id> --actor <role>\`, then retry the removal. \`mstar milestone list\` names the existing milestones.`,
      );
    }
    const now = new Date().toISOString();
    db.prepare("delete from milestones where milestone_id=?").run(milestoneId);
    db.prepare("update collaboration_meta set revision=revision+1 where id=1").run();
    const current = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
    const receipt: MilestoneReceipt = { milestoneId, revision: row.revision, storeRevision: current.revision, changed: true };
    db.prepare(
      "insert into collaboration_operations(key_space,operation_id,request_hash,result_json,committed_at) values('standalone',?,?,?,?)",
    ).run(mutation.operationId, hash, JSON.stringify(receipt), now);
    return receipt;
  });
}

/** Read repository milestones and assigned issues on an open store handle. */
export function readMilestonesOn(db: StoreDb, milestoneId?: string): MilestoneRead {
  guard(db);
  if (milestoneId !== undefined) {
    const owner = db.prepare("select 1 as ok from milestones where milestone_id=?").get(milestoneId) as
      | { ok: number }
      | undefined;
    if (!owner) return failMilestone("milestone.not-found", `Milestone ${milestoneId} does not exist.`);
  }
  const filter = milestoneId === undefined ? "" : " where m.milestone_id=?";
  const rows = db
    .prepare(
      `select m.milestone_id,m.name,m.effort_sessions,m.status,m.ordinal,m.revision,m.created_at,m.updated_at,count(i.id) total_issues,sum(case when i.disposition='open' then 1 else 0 end) open_issues,sum(case when i.disposition='resolved' then 1 else 0 end) resolved_issues,sum(case when i.disposition in (${OTHER_RETIRED_DISPOSITION_SQL}) then 1 else 0 end) other_retired_issues from milestones m left join issues i on i.milestone_id=m.milestone_id${filter} group by m.milestone_id order by m.ordinal,m.milestone_id`,
    )
    .all(...(milestoneId === undefined ? [] : [milestoneId])) as Array<Record<string, unknown>>;
  const milestones: RepositoryMilestoneDTO[] = rows.map((r) => {
    const resolvedIssues = Number(r.resolved_issues) || 0;
    const otherRetiredIssues = Number(r.other_retired_issues) || 0;
    const openIssues = Number(r.open_issues) || 0;
    return {
      milestoneId: String(r.milestone_id),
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
        `select id,title,acceptance,disposition,revision,milestone_id from issues where milestone_id is not null${milestoneId === undefined ? "" : " and milestone_id=?"} order by milestone_id,id`,
      )
      .all(...(milestoneId === undefined ? [] : [milestoneId])) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    acceptance: String(r.acceptance),
    disposition: r.disposition as Disposition,
    revision: Number(r.revision),
    milestoneId: String(r.milestone_id),
  }));
  const unassigned = db.prepare("select count(*) as count from issues where milestone_id is null").get() as {
    count: number;
  };
  return { milestones, issues, unassignedIssues: unassigned.count };
}

/** Read repository milestone names ordered by ordinal on an open store handle. */
export function readMilestoneNamesOn(db: StoreDb): MilestoneNamesRead {
  guard(db);
  const rows = db
    .prepare("select name from milestones order by ordinal asc, milestone_id asc")
    .all() as Array<{ name: unknown }>;
  return { milestones: rows.map((row) => ({ name: String(row.name) })) };
}

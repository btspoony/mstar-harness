import { createHash } from "node:crypto";
import {
  BindingError,
  REPOSITORY_BINDING_ID,
  type BindingErrorCode,
  type RepositoryBinding,
  type RepositoryBindingMutation,
  type RepositoryBindingRead,
  type RepositoryBindingReceipt,
  type RepositoryBindingTarget,
  type StoreContext,
  type StoreDb,
} from "../../kernel/contracts.js";
import {
  openCollaborationStore,
  readCollaborationObservation,
  withCollaborationWrite,
  type CollaborationObservation,
} from "../../kernel/collaboration-store.js";

export { BindingError, REPOSITORY_BINDING_ID };
export type {
  BindingErrorCode,
  RepositoryBinding,
  RepositoryBindingMutation,
  RepositoryBindingRead,
  RepositoryBindingReceipt,
  RepositoryBindingTarget,
};

/** Read the singleton Linear mirror binding; absence is the named `linear.binding-absent`. */
export async function readRepositoryBinding(
  context: StoreContext,
): Promise<RepositoryBindingRead & { collaboration: CollaborationObservation }> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const db = handle.db;
    db.exec("begin");
    const collaboration = readCollaborationObservation(handle, { kind: "repository", key: REPOSITORY_BINDING_ID });
    const binding = bindingRow(db);
    db.exec("commit");
    if (binding !== null) return { kind: "bound", binding, collaboration };
    return {
      kind: "absent",
      code: "linear.binding-absent",
      message:
        "This repository mirrors no Linear project yet. Bind one with " +
        "`mstar store collaboration bind --provider linear --remote-project <name-or-id> --operation <id>`.",
      collaboration,
    };
  } catch (error) {
    try {
      handle.db.exec("rollback");
    } catch {
    }
    throw error;
  } finally {
    handle.close();
  }
}

function bindingRow(db: StoreDb): RepositoryBinding | null {
  const row = db
    .prepare("select provider, workspace, team, remote_project, revision, updated_at from repository_binding where id = 1")
    .get() as
    | { provider: "linear"; workspace: string; team: string; remote_project: string; revision: number; updated_at: string }
    | undefined;
  if (row === undefined) return null;
  return {
    provider: row.provider,
    workspace: row.workspace,
    team: row.team,
    remoteProject: row.remote_project,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

/**
 * Record (or re-confirm) the singleton external Linear project this repository
 * mirrors. The identical pair is a no-op success; a different remote project is
 * `linear.rebind-refused`; reusing an operationId for another request is
 * `store.operation-conflict`; a stale expected store revision is
 * `linear.revision-conflict`.
 */
export function bindRepositoryBinding(
  context: StoreContext,
  target: RepositoryBindingTarget,
  mutation: RepositoryBindingMutation,
): Promise<RepositoryBindingReceipt> {
  const clean = (value: unknown, label: string): string => {
    if (typeof value !== "string" || value.trim() === "") {
      throw new BindingError("linear.binding-invalid", `${label} must be a non-empty string.`);
    }
    return value.trim();
  };
  if (target === undefined || target === null) {
    return Promise.reject(new BindingError("linear.binding-invalid", "A binding target is required."));
  }
  if (typeof mutation?.operationId !== "string" || mutation.operationId.trim() === "") {
    return Promise.reject(new BindingError("linear.binding-invalid", "A non-empty operationId is required."));
  }
  return withCollaborationWrite(context, (handle) => {
    const db = handle.db;
    const provider = clean(target.provider, "provider");
    if (provider !== "linear") {
      throw new BindingError("linear.binding-invalid", 'provider must be "linear"; the repository mirror binding is Linear-only.');
    }
    const workspace = clean(target.workspace, "workspace");
    const team = clean(target.team, "team");
    const remoteProject = clean(target.remoteProject, "remoteProject");
    const hash = createHash("sha256")
      .update(JSON.stringify({ domain: "repository-binding", provider, workspace, team, remoteProject }))
      .digest("hex");
    const prior = db
      .prepare("select request_hash, result_json from collaboration_operations where key_space = 'standalone' and operation_id = ?")
      .get(mutation.operationId.trim()) as { request_hash: string; result_json: string } | undefined;
    if (prior !== undefined) {
      if (prior.request_hash !== hash) {
        throw new BindingError("store.operation-conflict", "operationId was reused for a different binding request.");
      }
      return JSON.parse(prior.result_json) as RepositoryBindingReceipt;
    }

    const state = db.prepare("select authority_state from collaboration_meta where id = 1").get() as
      | { authority_state?: unknown }
      | undefined;
    if (state?.authority_state !== "active") {
      throw new BindingError("store.not-active", "Repository binding requires an active collaboration authority.");
    }
    const current = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number };
    const storeRevision = current.revision;
    if (mutation.expectedStoreRevision !== undefined && storeRevision !== mutation.expectedStoreRevision) {
      throw new BindingError(
        "linear.revision-conflict",
        `Store revision changed since ${mutation.expectedStoreRevision} was observed (now ${storeRevision}).`,
      );
    }

    const now = new Date().toISOString();
    const existing = bindingRow(db);
    let revision: number;
    let changed = true;
    if (existing === null) {
      revision = 1;
      db.prepare(
        "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) values (1,?,?,?,?,?,?)",
      ).run(provider, workspace, team, remoteProject, revision, now);
    } else if (
      existing.provider === provider &&
      existing.workspace === workspace &&
      existing.remoteProject === remoteProject
    ) {
      revision = existing.revision;
      changed = false;
      if (existing.team !== team) {
        revision = existing.revision + 1;
        changed = true;
        db.prepare("update repository_binding set team = ?, revision = ?, updated_at = ? where id = 1").run(
          team,
          revision,
          now,
        );
      }
    } else {
      throw new BindingError(
        "linear.rebind-refused",
        `This repository already mirrors ${existing.provider} project ${existing.remoteProject} (workspace ${existing.workspace}); ` +
          `re-binding it to ${remoteProject} is refused. Use a repository configured for the intended remote project instead.`,
      );
    }
    if (changed) db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    const revisionRow = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number };
    const receipt: RepositoryBindingReceipt = {
      provider: "linear",
      remoteProject,
      revision,
      changed,
      storeRevision: revisionRow.revision,
    };
    db.prepare(
      "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) values ('standalone', ?, ?, ?, ?)",
    ).run(mutation.operationId.trim(), hash, JSON.stringify(receipt), now);
    return receipt;
  });
}


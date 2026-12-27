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
import { githubId, githubOwner, githubRepo, uuidId } from "../../kernel/move-handoff-document.js";

export { BindingError, REPOSITORY_BINDING_ID };
export type {
  BindingErrorCode,
  RepositoryBinding,
  RepositoryBindingMutation,
  RepositoryBindingRead,
  RepositoryBindingReceipt,
  RepositoryBindingTarget,
};

/** Read the singleton provider binding; absence is the named `linear.binding-absent`. */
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
        "This repository mirrors no external provider project yet. Bind one with " +
        "`mstar store collaboration bind --harness <abs> --provider linear --workspace-id <uuid> --team-id <uuid> " +
        "--project-id <uuid> --operation <id>` or `--provider github --owner <owner> --repo <repo> " +
        "--repository-id <id> --audience-policy private-required|public-opt-in --operation <id>`.",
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

type BindingRow = {
  provider: unknown;
  workspace_id: unknown;
  team_id: unknown;
  project_id: unknown;
  owner: unknown;
  repo: unknown;
  repository_id: unknown;
  audience_policy: unknown;
  revision: unknown;
  updated_at: unknown;
};

function bindingRow(db: StoreDb): RepositoryBinding | null {
  const row = db
    .prepare(
      "select provider, workspace_id, team_id, project_id, owner, repo, repository_id, audience_policy, revision, updated_at " +
        "from repository_binding where id = 1",
    )
    .get() as BindingRow | undefined;
  if (row === undefined) return null;
  const revision = typeof row.revision === "number" ? row.revision : 0;
  const updatedAt = typeof row.updated_at === "string" ? row.updated_at : "";
  if (row.provider === "github") {
    return {
      provider: "github",
      owner: String(row.owner ?? ""),
      repo: String(row.repo ?? ""),
      repositoryId: String(row.repository_id ?? ""),
      audiencePolicy: row.audience_policy === "public-opt-in" ? "public-opt-in" : "private-required",
      revision,
      updatedAt,
    };
  }
  return {
    provider: "linear",
    workspaceId: String(row.workspace_id ?? ""),
    teamId: String(row.team_id ?? ""),
    projectId: String(row.project_id ?? ""),
    revision,
    updatedAt,
  };
}

/**
 * Record (or re-confirm) the singleton external provider scope this repository
 * mirrors. The identical scope is a no-op success; a different scope or provider
 * is `linear.rebind-refused`; reusing an operationId for another request is
 * `store.operation-conflict`; a stale expected store revision is
 * `linear.revision-conflict`.
 */
export function bindRepositoryBinding(
  context: StoreContext,
  target: RepositoryBindingTarget,
  mutation: RepositoryBindingMutation,
): Promise<RepositoryBindingReceipt> {
  const canonical = (
    value: unknown,
    label: string,
    schema: { safeParse(input: string): { success: boolean } },
    rule: string,
  ): string => {
    if (typeof value !== "string" || value.trim() === "") {
      throw new BindingError("linear.binding-invalid", `${label} must be a non-empty string.`);
    }
    const trimmed = value.trim();
    if (!schema.safeParse(trimmed).success) {
      throw new BindingError("linear.binding-invalid", `${label} must be ${rule}.`);
    }
    return trimmed;
  };
  if (target === undefined || target === null) {
    return Promise.reject(new BindingError("linear.binding-invalid", "A binding target is required."));
  }
  if (typeof mutation?.operationId !== "string" || mutation.operationId.trim() === "") {
    return Promise.reject(new BindingError("linear.binding-invalid", "A non-empty operationId is required."));
  }
  return withCollaborationWrite(context, (handle) => {
    const db = handle.db;
    const raw = target as unknown as Record<string, unknown>;
    const provider = raw.provider;
    let normalized: RepositoryBindingTarget;
    if (provider === "linear") {
      for (const forbidden of ["owner", "repo", "repositoryId"]) {
        if (raw[forbidden] !== undefined) {
          throw new BindingError("linear.binding-invalid", `A linear binding must not carry GitHub field ${forbidden}.`);
        }
      }
      if (raw.audiencePolicy !== undefined && raw.audiencePolicy !== "private-required") {
        throw new BindingError(
          "linear.binding-invalid",
          'audiencePolicy "public-opt-in" applies only to GitHub bindings; Linear bindings are "private-required".',
        );
      }
      normalized = {
        provider: "linear",
        workspaceId: canonical(raw.workspaceId, "workspaceId", uuidId, "a lowercase UUID"),
        teamId: canonical(raw.teamId, "teamId", uuidId, "a lowercase UUID"),
        projectId: canonical(raw.projectId, "projectId", uuidId, "a lowercase UUID"),
      };
    } else if (provider === "github") {
      for (const forbidden of ["workspaceId", "teamId", "projectId"]) {
        if (raw[forbidden] !== undefined) {
          throw new BindingError("linear.binding-invalid", `A github binding must not carry Linear field ${forbidden}.`);
        }
      }
      const audiencePolicy = raw.audiencePolicy;
      if (audiencePolicy !== "private-required" && audiencePolicy !== "public-opt-in") {
        throw new BindingError(
          "linear.binding-invalid",
          'audiencePolicy must be "private-required" or "public-opt-in" for GitHub bindings.',
        );
      }
      normalized = {
        provider: "github",
        owner: canonical(raw.owner, "owner", githubOwner, "a normalized lowercase GitHub owner login"),
        repo: canonical(
          raw.repo,
          "repo",
          githubRepo,
          "a normalized lowercase GitHub repository name (must not be '.', '..', or end with '.git')",
        ),
        repositoryId: canonical(
          raw.repositoryId,
          "repositoryId",
          githubId,
          "a canonical base-10 GitHub numeric id (rejecting '#number', leading zeros, and node IDs)",
        ),
        audiencePolicy,
      };
    } else {
      throw new BindingError("linear.binding-invalid", 'provider must be "linear" or "github".');
    }
    const hash = createHash("sha256")
      .update(JSON.stringify({ domain: "repository-binding", ...normalized }))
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
      if (normalized.provider === "linear") {
        db.prepare(
          "insert into repository_binding(id, provider, workspace_id, team_id, project_id, owner, repo, repository_id, " +
            "audience_policy, revision, updated_at) values (1, 'linear', ?, ?, ?, null, null, null, 'private-required', ?, ?)",
        ).run(normalized.workspaceId, normalized.teamId, normalized.projectId, revision, now);
      } else {
        db.prepare(
          "insert into repository_binding(id, provider, workspace_id, team_id, project_id, owner, repo, repository_id, " +
            "audience_policy, revision, updated_at) values (1, 'github', null, null, null, ?, ?, ?, ?, ?, ?)",
        ).run(normalized.owner, normalized.repo, normalized.repositoryId, normalized.audiencePolicy, revision, now);
      }
    } else if (sameTarget(existing, normalized)) {
      revision = existing.revision;
      changed = false;
    } else {
      const describe = (binding: RepositoryBinding | RepositoryBindingTarget): string =>
        binding.provider === "linear"
          ? `linear project ${binding.projectId} (workspace ${binding.workspaceId}, team ${binding.teamId})`
          : `github repository ${binding.owner}/${binding.repo} (id ${binding.repositoryId}, ${binding.audiencePolicy})`;
      throw new BindingError(
        "linear.rebind-refused",
        `This repository already mirrors ${describe(existing)}; re-binding it to ${describe(normalized)} is refused. ` +
          `Use a repository configured for the intended remote scope instead.`,
      );
    }
    if (changed) db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    const revisionRow = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number };
    const receipt: RepositoryBindingReceipt =
      normalized.provider === "linear"
        ? {
            provider: "linear",
            workspaceId: normalized.workspaceId,
            teamId: normalized.teamId,
            projectId: normalized.projectId,
            revision,
            changed,
            storeRevision: revisionRow.revision,
          }
        : {
            provider: "github",
            owner: normalized.owner,
            repo: normalized.repo,
            repositoryId: normalized.repositoryId,
            audiencePolicy: normalized.audiencePolicy,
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

function sameTarget(binding: RepositoryBinding, target: RepositoryBindingTarget): boolean {
  if (binding.provider !== target.provider) return false;
  if (binding.provider === "linear" && target.provider === "linear") {
    return (
      binding.workspaceId === target.workspaceId &&
      binding.teamId === target.teamId &&
      binding.projectId === target.projectId
    );
  }
  if (binding.provider === "github" && target.provider === "github") {
    return (
      binding.owner === target.owner &&
      binding.repo === target.repo &&
      binding.repositoryId === target.repositoryId &&
      binding.audiencePolicy === target.audiencePolicy
    );
  }
  return false;
}

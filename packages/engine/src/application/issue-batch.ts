import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { StoreError, type StoreContext } from "../kernel/contracts.js";
import { IssueError, assertIssueWriteSeat } from "../domains/issue/issue.js";
import { batchIssuesLocal, type IssueBatchReceipt } from "../domains/issue/issue-batch.js";

/**
 * Apply one manifest of issue mutations:
 * - In `local`/`mirror` mode: ONE collaboration transaction via `batchIssuesLocal`.
 * - In `remote` mode: refuse with the read-only provider cache recovery; provider
 *   edits are made natively and imported with `issue-sync ingest`.
 */
export async function batchIssues(
  context: StoreContext,
  manifest: unknown,
  mutation: { operationId: string; actor: string },
): Promise<IssueBatchReceipt> {
  assertIssueWriteSeat(mutation.actor);
  if (typeof mutation.operationId !== "string" || mutation.operationId.trim() === "") {
    throw new IssueError("issue.invalid-operation-id", "operationId must be a non-empty string");
  }
  if (resolveCollaborationLocation(context).mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "issue batch writes nothing in a read-only provider observation cache. Edit the issues directly in GitHub or " +
        "Linear and import them with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or " +
        "mirror collaboration and retry the same manifest. Nothing was written.",
      {
        recovery:
          "Edit the issues directly in GitHub or Linear and import them with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or mirror collaboration and retry the same manifest.",
      },
    );
  }
  return batchIssuesLocal(context, manifest, mutation);
}

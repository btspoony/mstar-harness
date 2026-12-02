/**
 * The issue domain's one error type and code vocabulary. It lives in its own
 * module so the payload schema (`issue-payload-schema.ts`) can refuse with the
 * same error `issue.ts` throws, without either module importing the other.
 */
export type IssueErrorCode =
  | "issue.not-found"
  | "issue.ambiguous-identity"
  | "issue.occurrence-conflict"
  | "issue.scope-refused"
  | "issue.revision-conflict"
  | "issue.invalid-disposition"
  | "issue.invalid-operation-id"
  | "issue.invalid-payload"
  | "milestone.schema-outdated"
  | "issue.schema-outdated"
  | "milestone.project-mismatch"
  | "milestone.invalid-input"
  | "milestone.not-found"
  | "milestone.revision-conflict"
  | "milestone.terminal"
  | "store.not-active"
  | "store.operation-conflict";

export class IssueError extends Error {
  readonly code: IssueErrorCode;
  details: Record<string, unknown> = {};

  constructor(code: IssueErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "IssueError";
    this.code = code;
  }
}

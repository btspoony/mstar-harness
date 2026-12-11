import { CoordinationError, assertExactKeys, isNonEmptyString, isPlainObject } from "./coordination-primitives.js";
import { assertSafePathComponent } from "./path.js";

/** The sole execution identity role: a workflow coordinator. */
export type ExecutionIdentityRole = "coordinator";

/** Longest session id the identity/envelope contract accepts. */
export const SESSION_ID_MAX_LENGTH = 128;

/**
 * Validate one PUBLIC session id.
 */
export function assertSafeSessionId(value: unknown, what = "session id"): string {
  if (!isNonEmptyString(value)) {
    throw new CoordinationError(
      "coordination.invalid-session-id",
      "Invalid public session id: one safe path component using [A-Za-z0-9 is required._-], at most 128 characters. Inspect coordinator identity with mstar status validate.",
      { form: typeof value, field: what },
    );
  }
  if (value.length > SESSION_ID_MAX_LENGTH) {
    throw new CoordinationError(
      "coordination.invalid-session-id",
      "Invalid public session id: the value exceeds 128 characters and is not echoed. Inspect coordinator identity with mstar status validate.",
      { length: value.length, max_length: SESSION_ID_MAX_LENGTH, field: what },
    );
  }
  try {
    assertSafePathComponent(value, what);
  } catch {
    throw new CoordinationError(
      "coordination.invalid-session-id",
      `${what} is not a safe path component \u2014 a single safe path component ([A-Za-z0-9._-]+) of at most ` +
        `${SESSION_ID_MAX_LENGTH} characters, not "", ".", ".." or a value containing "/" or "\\"; the rejected value is not echoed in this diagnostic`,
      { length: value.length },
    );
  }
  return value;
}

/**
 * One acquired identity: provenance + workflow coordinator + session id.
 */
export type ExecutionIdentity = Readonly<{
  source: "host" | "local";
  sessionId: string;
  workflowId: string;
  role: "coordinator";
  leafSeat?: true;
}>;

/** Per-call relaxations of the acquired-identity rule; default is strict. */
export type ExecutionIdentityOptions = Readonly<{
  allowUnsetSessionId?: boolean;
}>;

/** Scope is workflow-wide; plans are explicit operation addresses. */
export type ExecutionIdentityScope = Readonly<{
  workflowId: string;
  role: "coordinator";
}>;

function isRole(value: unknown): value is ExecutionIdentityRole {
  return value === "coordinator";
}

function isSource(value: unknown): value is "host" | "local" {
  return value === "host" || value === "local";
}

/**
 * Validate one adapter-supplied identity against the scope it addresses.
 */
export function validateExecutionIdentity(
  identity: ExecutionIdentity,
  scope: ExecutionIdentityScope,
  options: ExecutionIdentityOptions = {},
): void {
  if (!isPlainObject(identity)) {
    throw new CoordinationError("coordination.identity-missing", "Invalid execution identity: the identity tuple is required. Inspect coordinator identity with mstar status validate.");
  }
  const value = identity as unknown as Record<string, unknown>;
  assertExactKeys(
    value,
    ["source", "sessionId", "workflowId", "role", ...(value.leafSeat === true ? ["leafSeat"] : [])],
    "execution identity",
  );
  if (value.leafSeat === true) {
    throw new CoordinationError(
      "coordination.leaf-seat",
      "the execution identity attests a leaf/delegated seat (session header origin \"subagent\" or a delegationDepth > 0); " +
        "a leaf seat cannot mint or mutate a workflow coordinator registration, even under an ambient identity that would " +
        "otherwise satisfy the call. Recovery: the non-leaf coordinating session must acquire its own identity and perform " +
        "the registration; this seat continues with its permitted actions (issue.*, plan.prepare, plan.progress and the reads).",
      { leaf_seat: true },
    );
  }

  if (!isSource(value.source)) {
    const missing = value.source === undefined || value.source === null;
    throw new CoordinationError(
      missing ? "coordination.identity-missing" : "coordination.identity-mismatch",
      missing
        ? "the execution identity carries no provenance source \u2014 an adapter states `host` or `local`, and it is never inferred"
        : `the execution identity source ${JSON.stringify(value.source)} is not \`host\` or \`local\``,
      { source: value.source },
    );
  }
  if (!isNonEmptyString(value.workflowId)) {
    throw new CoordinationError(
      "coordination.identity-missing",
      "Invalid execution identity: a workflow id is required. Inspect registered workflows with mstar status validate.",
      { workflow_id: value.workflowId },
    );
  }
  if (!isNonEmptyString(value.sessionId)) {
    if (!(options.allowUnsetSessionId === true && typeof value.sessionId === "string")) {
      throw new CoordinationError(
        "coordination.identity-missing",
        "the execution identity carries no session id \u2014 an identity is acquired explicitly and is never generated; " +
          "supply a native or local id (CLI: pass --session-id or set MSTAR_HOST_SESSION_ID; MCP: the host must pass sessionId per call)",
        { workflow_id: value.workflowId },
      );
    }
  }
  if (isNonEmptyString(value.sessionId)) assertSafeSessionId(value.sessionId);
  if (!isRole(value.role)) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Invalid execution identity role; expected coordinator. Inspect the recorded identity with mstar status validate.",
      { expected: "coordinator", actual: value.role },
    );
  }
  const role = value.role;
  if (value.workflowId !== scope.workflowId) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Execution identity does not address the expected workflow. Inspect the recorded identity with mstar status validate.",
      { expected: scope.workflowId, actual: value.workflowId },
    );
  }
  if (role !== scope.role) {
    throw new CoordinationError(
      "coordination.identity-mismatch",
      "Execution identity role does not match the expected seat. Inspect the recorded identity with mstar status validate.",
      { expected: scope.role, actual: role },
    );
  }
}

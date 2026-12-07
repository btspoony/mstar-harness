export * from "./types.js";
export { refusalEnvelope, refusalMessageBody, shellWord } from "./envelope.js";
export type { RefusalDiagnostic, RefusalInput } from "./envelope.js";
export type { CommandCommitState, CommandErrorCategory, CommandFailureFacts } from "@mstar-harness/engine/kernel";
export { owningSkillFor } from "./owning-skills.js";
export { decodeInputDiagnostics, safeReceivedValue, sanitizeInputScalar } from "./input-diagnostics.js";
export {
  CommandDefinitionError,
  commandEnvelopeSchema,
  getCommandDefinitions,
  executeCommand,
  admitCommandInput,
  isPayloadPlaceholder,
  payloadComposedSchema,
  validateCommandDefinitions,
} from "./definitions.js";
export type { AdmittedCommand, CommandAdmission } from "./definitions.js";
export {
  coordinatorSeatCommandFor,
  foldedFamilyToolName,
  isCoordinatorSeatCommand,
} from "./coordinator-seat.js";
export { isCliOnlyCommand } from "./cli-only.js";
export { getPlanCommandDefinitions } from "./families/plan.js";
export { PROGRESS_RECOVERY } from "./families/plan.js";
export { getSessionCommandDefinitions } from "./families/session.js";
export { getWorkflowCommandDefinitions } from "./families/workflow.js";
export { getIssueCommandDefinitions } from "./families/issue.js";
export { getIssueSyncCommandDefinitions } from "./families/issue-sync.js";
export { getPlanboardCommandDefinitions } from "./families/planboard.js";
export { getStoreCommandDefinitions } from "./families/store.js";
export { getSddCommandDefinitions } from "./families/sdd.js";
export { getCommandSchemas, getPayloadSchema, getSchemaCommandDefinitions } from "./families/schema.js";
export { getValidationCommandDefinitions } from "./families/validation.js";
export { getAuditCommandDefinitions } from "./families/audit.js";
export { getPrReviewCommandDefinitions } from "./families/pr-review.js";
export { getPrCommandDefinitions } from "./families/pr.js";
export { getDashboardCommandDefinitions } from "./families/dashboard.js";
export { getExecutionLedgerCommandDefinitions } from "./families/execution-ledgers.js";
export type { RunningDashboard, StartDashboardOptions } from "./dashboard/index.js";
import type { RunningDashboard, StartDashboardOptions } from "./dashboard/index.js";

/**
 * The dashboard loopback server on demand. `startDashboard` stays a function
 * (not a lazy binding of the whole `./dashboard/index.js` module) so its type
 * is the module's own and callers keep one awaiting contract. Loading the
 * barrel therefore no longer evaluates the HTTP server, its static read
 * boundary, or the inlined web assets — they load on the first call that
 * actually serves a dashboard.
 */
export async function startDashboard(
  options: StartDashboardOptions,
): Promise<RunningDashboard> {
  return (await import("./dashboard/index.js")).startDashboard(options);
}
export { getProcessCommandDefinitions } from "./families/process.js";
export { getLocalCommandDefinitions } from "./families/local.js";
export { spawnFailure, spawnProcess } from "./effects/process.js";
export type { CommandSchemaDescriptor, PayloadSchemaQuery } from "./families/schema.js";
export { createReport, reportInputSchema } from "./report.js";
export { getReportCommandDefinitions } from "./families/report.js";
export type { ReportData, ReportInput } from "./report.js";
export * from "./host-health.js";
export * from "./host-health/opencode-v2.js";

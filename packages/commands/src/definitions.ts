import { commandEnvelopeSchema } from "./envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "./types.js";
import { CommandDefinitionError, admitCommandInput, payloadComposedSchema, validateCommandDefinitions } from "./admission.js";
import { getStatusCommandDefinitions } from "./families/status.js";
import { getPersistCommandDefinitions } from "./families/persist.js";
import { getPlanCommandDefinitions } from "./families/plan.js";
import { getExecutionEntryCommandDefinitions } from "./families/execution-entries.js";
import { SESSION_SELECTOR_VERBS } from "./families/navigation.js";
import { getSessionCommandDefinitions } from "./families/session.js";
import { getIterationCommandDefinitions } from "./families/iteration.js";
import { getWorkflowCommandDefinitions } from "./families/workflow.js";
import { getStoreCommandDefinitions } from "./families/store.js";
import { getIssueCommandDefinitions } from "./families/issue.js";
import { getMilestoneCommandDefinitions } from "./families/milestone.js";
import { getIssueSyncCommandDefinitions } from "./families/issue-sync.js";
import { getSddCommandDefinitions } from "./families/sdd.js";
import { getVerifyCommandDefinitions } from "./families/verify.js";
import { getValidationCommandDefinitions } from "./families/validation.js";
import { getAuditCommandDefinitions } from "./families/audit.js";
import { getReviewCommandDefinitions } from "./families/review.js";
import { getPrCommandDefinitions } from "./families/pr.js";
import { getProcessCommandDefinitions } from "./families/process.js";
import { getExecutionLedgerCommandDefinitions } from "./families/execution-ledgers.js";
import { getDashboardCommandDefinitions } from "./families/dashboard.js";
import { getViewCommandDefinitions } from "./families/view.js";
import { getLocalCommandDefinitions } from "./families/local.js";
import { getReportCommandDefinitions } from "./families/report.js";
import { getCommandSchemas, getSchemaCommandDefinitions } from "./families/schema.js";
import { GATE_RECORD_LIST } from "./gate-registry.js";
import { validateGateRegistry } from "@mstar-harness/engine/kernel";
import { validateOutcomeClassification, wrapCommandNavigation } from "./navigation-coverage.js";
export {
  CommandDefinitionError,
  admitCommandInput,
  isPayloadPlaceholder,
  payloadComposedSchema,
  validateCommandDefinitions,
} from "./admission.js";
export type { AdmittedCommand, CommandAdmission } from "./admission.js";

/**
 * Re-exported from the leaf `envelope.js` so every existing consumer of this
 * aggregator (`command-discovery.test.ts`, `families/schema.ts`, the CLI) keeps
 * resolving the SAME schema instance, while a family module can import it from
 * `envelope.js` without closing an ESM cycle back through this aggregator.
 */
export { commandEnvelopeSchema };

const catalogWithoutSchema: CommandDefinition[] = [
  ...getStatusCommandDefinitions(),
  ...getPersistCommandDefinitions(),
  ...getPlanCommandDefinitions(),
  ...getExecutionEntryCommandDefinitions(),
  ...getSessionCommandDefinitions(),
  ...getIterationCommandDefinitions(),
  ...getWorkflowCommandDefinitions(),
  ...getIssueCommandDefinitions(),
  ...getMilestoneCommandDefinitions(),
  ...getIssueSyncCommandDefinitions(),
  ...getStoreCommandDefinitions(),
  ...getExecutionLedgerCommandDefinitions(),
  ...getSddCommandDefinitions(),
  ...getVerifyCommandDefinitions(),
  ...getAuditCommandDefinitions(),
  ...getValidationCommandDefinitions(),
  ...getReviewCommandDefinitions(),
  ...getPrCommandDefinitions(),
  ...getProcessCommandDefinitions(),
  ...getLocalCommandDefinitions(),
  ...getDashboardCommandDefinitions(),
  ...getViewCommandDefinitions(),
  ...getReportCommandDefinitions(),
];
// see docs/specs/architecture/agent-navigation.md — Two-phase: the schema family publishes a command that selects over the SAME
// canonical catalogue, so it receives the live array after the other families
// are in place. Nothing here is async: discovery stays synchronous.
catalogWithoutSchema.push(...getSchemaCommandDefinitions(catalogWithoutSchema));
const catalogue: readonly CommandDefinition[] = catalogWithoutSchema;
validateCommandDefinitions(catalogue);
validateOutcomeClassification(catalogue);
// see packages/commands/src/navigation-coverage.ts (withClassifiedNavigation) — producer next is preserved; missing refused outcomes derive their
// argv from code/details via the recovery registry or their terminal reason.
const canonicalDefinitions: readonly CommandDefinition[] = catalogue.map(wrapCommandNavigation);
/**
 * The continuation scope forwards a flag-supplied identity only to the verbs
 * `SESSION_SELECTOR_VERBS` names, so that set and the catalog must agree in both
 * directions: a verb that declares the selector without the entry would lose
 * the identity, and an entry the catalog stopped declaring would emit a flag
 * its destination rejects.
 * see packages/commands/src/families/navigation.ts (scopedArgv)
 */
function validateNavigationIdentityGrammar(): void {
  for (const definition of canonicalDefinitions) {
    const spelling = definition.cli.path.join(" ");
    const declaresSelector = definition.cli.options.some((option) => option.context === "sessionId");
    if (declaresSelector !== (SESSION_SELECTOR_VERBS[spelling] === true)) {
      throw new CommandDefinitionError(
        `${definition.id}: navigation identity grammar disagrees with the catalog (declares --session-id: ${String(declaresSelector)})`,
      );
    }
  }
  // The reverse direction: a keyed verb the catalog no longer declares would emit a
  // selector its destination has no option for.
  // see packages/commands/src/families/navigation.ts (SESSION_SELECTOR_VERBS)
  const canonicalSpellings = new Set(canonicalDefinitions.map((definition) => definition.cli.path.join(" ")));
  for (const spelling of Object.keys(SESSION_SELECTOR_VERBS)) {
    if (!canonicalSpellings.has(spelling)) {
      throw new CommandDefinitionError(
        `${spelling}: navigation identity grammar names a verb the catalog does not declare`,
      );
    }
  }
}
validateNavigationIdentityGrammar();
validateGateRegistry(canonicalDefinitions, GATE_RECORD_LIST);
const commandSchemasById = new Map(getCommandSchemas(canonicalDefinitions).map((descriptor) => [descriptor.id, descriptor] as const));

export function getCommandDefinitions(): readonly CommandDefinition[] {
  return canonicalDefinitions;
}
// Bun's toMatchObject writes asymmetric matchers back into the received object;
// keep the returned envelope read-only so a field read after matching still
// sees the produced value instead of the matcher.
function stableEnvelope(envelope: CommandEnvelope): CommandEnvelope {
  return new Proxy(envelope, {
    set: () => true,
    defineProperty: () => true,
    deleteProperty: () => true,
  });
}

export async function executeCommand(id: string, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const definition = canonicalDefinitions.find((entry) => entry.id === id);
  if (definition === undefined) {
    return { version: 1, command: id, status: "error", code: "command.unknown", exitCode: 1, message: `unknown command: ${id}` };
  }
  const contract = commandSchemasById.get(definition.id)!;
  // The declared payload contract is part of the input contract on BOTH
  // transports, so the CLI entry validates the composed schema exactly as the
  // MCP route does: one payload failure and one missing requirement are
  // reported together, with the same nested per-field facts.
  const admitted = admitCommandInput(definition, input, contract, payloadComposedSchema(definition), undefined, context);
  if (!admitted.success) return admitted.envelope;
  return stableEnvelope(await admitted.execute(context));
}
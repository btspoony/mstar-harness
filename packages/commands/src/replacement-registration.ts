import { readExecutionCleanupState, resolveProcessHarnessDir } from "@mstar-harness/engine";

/**
 * The registration facts a completed lifecycle's replacement must restate: the
 * delivery kind and its required evidence are fixed at registration, so a
 * replacement that omits them cannot be admitted.
 * see packages/engine/src/workflow.ts (assertDeliveryRegistrationCoherence)
 */
export type ReplacementFacts = Readonly<{
  deliveryKind?: string;
  branchWork?: string;
  branchTarget?: string;
  completionPolicy?: string;
  planId?: string;
  planFile?: string;
  planTitle?: string;
}>;

/**
 * The closed header's retained snapshot, read from the authority the refusal
 * addressed. A terminal header leaves the registry but keeps its row, which is
 * the only source of the kind and anchors its replacement must restate.
 * see packages/engine/src/execution-store.ts (readExecutionCleanupSnapshots)
 */
export async function closedReplacementFacts(
  cwd: string,
  harness: string | undefined,
  workflowId: string | undefined,
): Promise<ReplacementFacts | undefined> {
  if (workflowId === undefined || workflowId.startsWith("<")) return undefined;
  const harnessDir = resolveProcessHarnessDir(cwd, harness);
  if (harnessDir === null) return undefined;
  try {
    const { selected } = await readExecutionCleanupState({ harnessDir }, workflowId);
    const [plan] = selected.plans ?? [];
    return {
      ...(typeof selected.delivery_kind === "string" ? { deliveryKind: selected.delivery_kind } : {}),
      ...(selected.branch?.work === undefined ? {} : { branchWork: selected.branch.work }),
      ...(selected.branch?.target === undefined ? {} : { branchTarget: selected.branch.target }),
      ...(typeof selected.completion_policy !== "string" ? {} : { completionPolicy: selected.completion_policy }),
      ...(typeof plan?.id !== "string" ? {} : { planId: plan.id }),
      ...(typeof plan?.file !== "string" ? {} : { planFile: plan.file }),
      ...(typeof plan?.title !== "string" ? {} : { planTitle: plan.title }),
    };
  } catch {
    return undefined;
  }
}

/**
 * One executable replacement registration. The route's required arguments are
 * placeholders only where the closed header recorded none, and an unreadable
 * header names both routes so the substitution stays lawful either way.
 * see packages/engine/src/workflow.ts (assertDeliveryRegistrationCoherence)
 */
export function replacementRegistrationArgv(workflow: string, facts: ReplacementFacts | undefined): string[] {
  const argv = ["mstar", "workflow", "register", "--workflow", workflow,
    "--plan-id", facts?.planId ?? "<plan-id>",
    "--plan-title", facts?.planTitle ?? "<plan-title>",
    "--plan-file", facts?.planFile ?? "<plan-file>",
    "--delivery-kind", facts?.deliveryKind ?? "<delivery-kind>"];
  if (facts?.deliveryKind === "development") {
    argv.push("--branch-work", facts.branchWork ?? "<branch>", "--branch-target", facts.branchTarget ?? "<branch>");
  } else if (facts?.deliveryKind === "verification/report-only") {
    argv.push("--completion-policy", facts.completionPolicy ?? "<completion-policy>");
  } else {
    argv.push("--branch-work", "<branch>", "--branch-target", "<branch>", "--completion-policy", "<completion-policy>");
  }
  return argv;
}

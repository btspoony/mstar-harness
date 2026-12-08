import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { readExecutionCleanupState } from "@mstar-harness/engine/workflow";

/**
 * The registration facts a completed lifecycle's replacement must restate: the
 * delivery kind and its required evidence are fixed at registration, so a
 * replacement that omits them cannot be admitted.
 * see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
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
 * see packages/engine/src/domains/workflow/execution-store.ts (readExecutionCleanupSnapshots)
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
 * see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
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

/** The registration request a title repair restates, and the resolved root its document is read from.
 * see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration) */
export type RegisterFacts = Readonly<{
  harnessDir: string;
  planId?: string;
  planFile?: string;
  deliveryKind?: string;
  project?: string;
  branchBase?: string;
  branchWork?: string;
  branchTarget?: string;
  completionPolicy?: string;
  startedAt?: string;
  expect?: string;
  operation?: string;
}>;

/** The registration a title repair continues with, restating the caller's own delivery
 * inputs so no placeholder but the title has to be substituted. It sits beside
 * `replacementRegistrationArgv` so the single-file proof treats both registration
 * builders through the same imported-builder boundary.
 * see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration)
 */
export function registerArgv(workflow: string, facts: RegisterFacts | undefined, title: string): string[] {
  const argv = ["mstar", "workflow", "register", "--workflow", workflow,
    "--plan-id", facts?.planId ?? "<plan-id>",
    "--plan-title", title,
    "--plan-file", facts?.planFile ?? "<plan-file>",
    "--delivery-kind", facts?.deliveryKind ?? "<delivery-kind>"];
  const restated = [
    ["--project", facts?.project], ["--branch-base", facts?.branchBase], ["--branch-work", facts?.branchWork],
    ["--branch-target", facts?.branchTarget], ["--completion-policy", facts?.completionPolicy],
  ] as const;
  for (const [flag, value] of restated) if (value !== undefined) argv.push(flag, value);
  // The kind's own required evidence is fixed at registration, so a repair that
  // leaves it out cannot be admitted even with the title corrected.
  // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
  if (facts?.deliveryKind === "development") {
    if (facts.branchWork === undefined) argv.push("--branch-work", "<branch>");
    if (facts.branchTarget === undefined) argv.push("--branch-target", "<branch>");
  } else if (facts?.deliveryKind === "verification/report-only" && facts.completionPolicy === undefined) {
    argv.push("--completion-policy", "<completion-policy>");
  }
  if (facts?.startedAt !== undefined) argv.push("--started-at", facts.startedAt);
  if (facts?.expect !== undefined) argv.push("--expect", facts.expect);
  if (facts?.operation !== undefined) argv.push("--operation", facts.operation);
  return argv;
}

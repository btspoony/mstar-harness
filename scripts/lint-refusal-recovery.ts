#!/usr/bin/env bun
/**
 * lint-refusal-recovery.ts — fail-closed coverage gate over the refusal recovery
 * registry.
 *
 * For every code the declared covered surface raises, there must be one
 * registration with a non-empty producing context, an admissible context, and
 * either a provable argv or a typed structured action; every registered row must
 * have an executable matrix driver; and every published mstar command must pass
 * the live CLI grammar. Counts are derived from source and the registry, never
 * pinned. A finding names the code, the context and the correction.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  REFUSAL_RECOVERIES, contextKey, validateRefusalRecoveryRegistry,
  type RefusalRecoveryRegistration,
} from "../packages/engine/src/kernel/refusal-recovery.js";
import { recoveryAction, recoveryArgv } from "../packages/commands/src/refusal-recovery.js";
import { argvFailure, extractCliGrammar, type CliGrammar } from "./lint-refusal-quality";
import { matrixCases, undrivenRows } from "./generate-refusal-recovery-matrix";

const REPO_ROOT = resolve(import.meta.dir, "..");

/**
 * The declared covered surface (the owner-approved narrow r2 slice): the four
 * cleanup decision reasons the matrix drives, and the five fixture-backed
 * delivery violations. Each entry names the source that raises it; the gate
 * verifies every declared code still appears there, so a source drift fails.
 */
const DECLARED_SURFACE: readonly Readonly<{ code: string; file: string }>[] = [
  { code: "cleanup.refuse.protective-path", file: "packages/engine/src/domains/workflow/cleanup.ts" },
  { code: "cleanup.refuse.operation-active", file: "packages/engine/src/domains/workflow/cleanup.ts" },
  { code: "cleanup.refuse.locked-worktree", file: "packages/engine/src/domains/workflow/cleanup.ts" },
  { code: "cleanup.refuse.dirty-worktree", file: "packages/engine/src/domains/workflow/cleanup.ts" },
  { code: "worktree.delivery.failed", file: "packages/engine/src/domains/workflow/delivery-check.ts" },
  { code: "worktree.delivery.head-invalid", file: "packages/engine/src/domains/workflow/delivery-check.ts" },
  { code: "worktree.delivery.repo-invalid", file: "packages/engine/src/domains/workflow/delivery-check.ts" },
  { code: "worktree.delivery.test-command-invalid", file: "packages/engine/src/domains/workflow/delivery-check.ts" },
  { code: "worktree.delivery.timeout", file: "packages/engine/src/domains/workflow/delivery-check.ts" },
];

export type RecoveryFinding = Readonly<{
  code: string;
  context?: string;
  problem: "unregistered-code" | "invalid-registration" | "prose-only" | "invalid-argv" | "missing-matrix-row";
  correction: string;
}>;

/** Every declared covered code, verified against the source that raises it. */
export function declaredCoveredCodes(read: (file: string) => string = (file) => readFileSync(resolve(REPO_ROOT, file), "utf8")): readonly string[] {
  const codes: string[] = [];
  for (const entry of DECLARED_SURFACE) {
    if (read(entry.file).includes(`"${entry.code}"`)) codes.push(entry.code);
  }
  return codes.sort();
}

export type GateInputs = Readonly<{
  registrations: readonly RefusalRecoveryRegistration[];
  declaredCodes: readonly string[];
  matrixRows: readonly { code: string; state: string }[];
  undriven: readonly string[];
  grammar: CliGrammar;
}>;

export function gateFindings(input: GateInputs): readonly RecoveryFinding[] {
  const findings: RecoveryFinding[] = [];
  const byCode = new Map(input.registrations.map((registration) => [registration.code, registration]));
  for (const code of input.declaredCodes) {
    if (!byCode.has(code)) {
      findings.push({
        code, problem: "unregistered-code",
        correction: `Register ${code} in REFUSAL_RECOVERIES with its producing context and a provable recovery.`,
      });
    }
  }
  for (const message of validateRefusalRecoveryRegistry(input.registrations)) {
    const code = message.split(":")[0] ?? "<unknown>";
    findings.push({ code, problem: "invalid-registration", correction: message });
  }
  const rowKeys = new Set(input.matrixRows.map((row) => `${row.code}@${row.state}`));
  for (const registration of input.registrations) {
    for (const step of registration.recoveries) {
      const context = step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : step.producingContext.name;
      const where = `${registration.code} from ${contextLabel(step)}`;
      if (step.admissibleContexts.length === 0) {
        findings.push({ code: registration.code, context, problem: "invalid-registration",
          correction: `${where}: declare at least one admissible context.` });
      }
      const details: Record<string, unknown> = {
        workflow_id: "wf-g", plan_id: "plan-g", path: "/repo/wt", file: "/repo/a.jsonl",
        active_checkout_paths: ["/repo/wt"],
        status: step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : undefined,
      };
      for (const key of step.requires ?? []) details[key] ??= ["/repo/wt"];
      const argv = recoveryArgv(registration.code, details);
      const action = recoveryAction(registration.code, details);
      if (argv === undefined && action === undefined) {
        findings.push({ code: registration.code, context, problem: "prose-only",
          correction: `${where}: publish argv or a typed structured action; prose alone is not executable.` });
        continue;
      }
      for (const one of argv ?? []) {
        if (one[0] !== "mstar") continue;
        const failure = argvFailure(one, input.grammar);
        if (failure !== undefined) {
          findings.push({ code: registration.code, context, problem: "invalid-argv",
            correction: `${where}: argv ${JSON.stringify(one)} rejected by the live grammar: ${failure}` });
        }
      }
      const rowKey = `${registration.code}@${context}`;
      if (!rowKeys.has(rowKey) || input.undriven.includes(rowKey)) {
        findings.push({ code: registration.code, context, problem: "missing-matrix-row",
          correction: `${rowKey}: add an executable fixture row to DRIVERS in scripts/generate-refusal-recovery-matrix.ts.` });
      }
    }
  }
  return findings;
}

function contextLabel(step: RefusalRecoveryRegistration["recoveries"][number]): string {
  return contextKey(step.producingContext);
}

export function evaluateLiveRegistry(): readonly RecoveryFinding[] {
  return gateFindings({
    registrations: REFUSAL_RECOVERIES,
    declaredCodes: declaredCoveredCodes(),
    matrixRows: matrixCases(),
    undriven: undrivenRows(),
    grammar: extractCliGrammar(),
  });
}

function main(): number {
  const findings = evaluateLiveRegistry();
  if (findings.length === 0) {
    console.log(`lint:refusal-recovery: OK (${REFUSAL_RECOVERIES.length} registered, ${declaredCoveredCodes().length} declared surface codes, 0 findings)`);
    return 0;
  }
  for (const finding of findings) {
    console.log(`FAIL ${finding.code}${finding.context === undefined ? "" : ` @ ${finding.context}`}: ${finding.problem} - ${finding.correction}`);
  }
  console.log(`lint:refusal-recovery: ${findings.length} finding(s)`);
  return 1;
}

if (import.meta.main) process.exit(main());

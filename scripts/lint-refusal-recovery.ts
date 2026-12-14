#!/usr/bin/env bun
/** see docs/specs/architecture/agent-navigation.md —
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
import { recoveryActionForStep, recoveryArgvForStep } from "../packages/commands/src/refusal-recovery.js";
import { argvFailure, extractCliGrammar, type CliGrammar } from "./lint-refusal-quality";
import { matrixCases, undrivenRows } from "./generate-refusal-recovery-matrix";

const REPO_ROOT = resolve(import.meta.dir, "..");

/** see docs/specs/architecture/agent-navigation.md —
 * The declared covered surface is derived from the real producers: every
 * `cleanup.refuse.*` decision reason in cleanup.ts's REASON table, and every
 * `worktree.delivery.*` refusal code raised by delivery-check.ts. A newly added
 * source code that is not registered fails the gate; there is no manual list.
 */
const DECLARED_SOURCE_PATTERNS: readonly Readonly<{ file: string; pattern: RegExp }>[] = [
  { file: "packages/engine/src/domains/workflow/cleanup.ts", pattern: /"(cleanup\.refuse\.[a-z-]+)"/g },
  { file: "packages/engine/src/domains/workflow/delivery-check.ts", pattern: /"(worktree\.delivery\.[a-z-]+)"/g },
];

export type RecoveryFinding = Readonly<{
  code: string;
  context?: string;
  problem: "unregistered-code" | "invalid-registration" | "prose-only" | "invalid-argv" | "missing-matrix-row";
  correction: string;
}>;

/** Every refusal/decision code the real producers raise (derived from source, never pinned). */
export function declaredCoveredCodes(read: (file: string) => string = (file) => readFileSync(resolve(REPO_ROOT, file), "utf8")): readonly string[] {
  const codes = new Set<string>();
  for (const source of DECLARED_SOURCE_PATTERNS) {
    const text = read(source.file);
    for (const match of text.matchAll(source.pattern)) {
      if (match[1] !== undefined) codes.add(match[1]);
    }
  }
  return [...codes].sort();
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
      // Resolve from the step under test, never a global code lookup: an injected
      // synthetic registration must be judged on its own repair.
      // see scripts/lint-refusal-recovery.test.ts (step resolution)
      const argv = recoveryArgvForStep(step, details);
      const action = recoveryActionForStep(step, details);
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

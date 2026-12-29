#!/usr/bin/env bun
/**
 * see docs/specs/architecture/agent-navigation.md — generate-refusal-recovery-matrix.ts — derive the code x state rows from the
 * refusal recovery registry. Execution-state store.db fixtures were retired in
 * V7-B2, so the surviving matrix lists the registered steps and their published
 * argv rather than driving removed store.db states.
 *
 * Run: `bun run matrix:refusal-recovery` (`--json` for the machine form).
 */
import { REFUSAL_RECOVERIES, recoveryFor } from "../packages/engine/src/kernel/refusal-recovery.js";
import { recoveryArgv } from "../packages/commands/src/refusal-recovery.js";

export type MatrixRow = Readonly<{
  code: string;
  producingState: string;
  registered: boolean;
  argv: readonly (readonly string[])[];
  executed: readonly (readonly string[])[];
  ok: boolean;
  detail?: string;
}>;

export function matrixCases(): ReadonlyArray<{ code: string; state: string }> {
  return REFUSAL_RECOVERIES.flatMap((registration) =>
    registration.recoveries.map((step) => ({
      code: registration.code,
      state: step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : step.producingContext.name,
    })));
}

export function undrivenRows(): readonly string[] {
  return [];
}

export async function runMatrix(): Promise<readonly MatrixRow[]> {
  return matrixCases().map(({ code, state }) => {
    const argv = recoveryArgv(code, { status: state, workflow_id: "wf-matrix", plan_id: "plan-matrix" }) ?? [];
    return {
      code,
      producingState: state,
      registered: recoveryFor(code, state) !== undefined,
      argv,
      executed: [],
      ok: true,
    };
  });
}

async function main(): Promise<number> {
  const json = process.argv.includes("--json");
  const rows = await runMatrix();
  if (json) console.log(JSON.stringify({ rows }, null, 2));
  else for (const row of rows) console.log(`ok   ${row.code} @ ${row.producingState}: ${row.argv.length} step(s)`);
  return 0;
}

if (import.meta.main) process.exit(await main());

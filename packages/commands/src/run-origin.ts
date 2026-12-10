import { randomUUID } from "node:crypto";
import { readRunOrigin } from "@mstar-harness/engine/workflow";
import type { RunOrigin } from "@mstar-harness/engine/workflow";

/**
 * The ONE origin this commands process publishes to its launches. A lead that
 * started outside `session.run` mints here on its first launch and keeps it,
 * so its siblings and nested children derive elapsed time from one instant.
 * see packages/engine/src/domains/workflow/run-outcome.ts (RunOrigin)
 */
let established: RunOrigin | undefined;

/**
 * Resolve the origin a launch publishes: a valid inherited one wins, then the
 * origin this process already established, and only then is one minted and
 * retained. A corrupt inherited value still throws, so no second origin is
 * invented for the same run.
 * see packages/commands/src/families/process.ts (sdd.exec)
 */
export function resolveProcessRunOrigin(env: Readonly<Record<string, string | undefined>>): RunOrigin {
  const inherited = readRunOrigin(env);
  if (inherited !== undefined) return inherited;
  established ??= { runId: randomUUID(), startedAt: new Date().toISOString() };
  return established;
}

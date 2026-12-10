import { z } from "zod";
import { mintRunOrigin, RUN_ORIGIN_ENV } from "@mstar-harness/engine/workflow";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope } from "../types.js";

/**
 * Generate the origin of a NEW run for a standalone launcher to export. It
 * reads no running process and mutates no environment: `startedAt` is the
 * instant this command ran, so only a launcher restarted under the printed
 * value shares that instant with its children.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export function getRunCommandDefinitions(): readonly CommandDefinition[] {
  return [{
    id: "run.origin",
    cli: { path: ["run", "origin"], aliases: [], arguments: [], options: [] },
    input: z.object({}),
    output: commandEnvelopeSchema,
    effects: ["read"],
    description: `Generate the origin of a NEW run for a standalone launcher: a runId and the current instant as startedAt. No operation can read or change the environment of an already-running lead, so export the printed ${RUN_ORIGIN_ENV} line in the launcher's environment and restart that launcher; the restart begins a new run, and the old process's elapsed time is not preserved.`,
    async execute(): Promise<CommandEnvelope> {
      const origin = mintRunOrigin();
      return {
        version: 1,
        command: "run.origin",
        status: "ok",
        code: "run.origin.ok",
        exitCode: 0,
        data: { origin, export: `export ${RUN_ORIGIN_ENV}='${JSON.stringify(origin)}'` },
      };
    },
  }];
}

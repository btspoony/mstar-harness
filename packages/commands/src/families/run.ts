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
  const definition: CommandDefinition<{ shell?: boolean }> = {
    id: "run.origin",
    cli: {
      path: ["run", "origin"],
      aliases: [],
      arguments: [],
      options: [{ key: "shell", flags: "--shell", required: false, help: `Print only the export ${RUN_ORIGIN_ENV} line, exactly as a shell should run it, instead of the JSON envelope.` }],
    },
    input: z.object({ shell: z.boolean().optional() }).strict(),
    output: commandEnvelopeSchema,
    effects: ["read"],
    description: `Generate the origin of a NEW run for a standalone launcher: a runId and the current instant as startedAt. The default output is the JSON envelope; --shell prints exactly the one export ${RUN_ORIGIN_ENV}='<json>' line to run. No operation can read or change the environment of an already-running lead, so run the export line in the launcher's environment and restart that launcher; the restart begins a new run, and the old process's elapsed time is not preserved.`,
    renderCliOutput(input, envelope) {
      if (input.shell !== true || envelope.status !== "ok") return undefined;
      const data: unknown = envelope.data;
      if (data === null || typeof data !== "object" || !("export" in data)) return undefined;
      return typeof data.export === "string" ? data.export : undefined;
    },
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
  };
  return [definition];
}

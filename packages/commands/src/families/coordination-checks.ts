import { z } from "zod";
import { refusalEnvelope } from "../envelope.js";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

export type CoordinationCheckVerb = "iteration.gate" | "iteration.push-cadence" | "iteration.status" | "iteration.next" | "iteration.push-check";

function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> { return definition; }

/**
 * The coordination-check catalog: ids, CLI syntax, input schemas, effects, help
 * and execution refusals. Nothing here reads the engine, so
 * `getCommandDefinitions` publishes the whole catalog without initializing
 * `workflow` or `lint`; the engine-reading half is `./coordination-checks.impl.js`,
 * loaded by the asynchronous `execute` boundary only when a verb runs.
 */
export function getCoordinationChecksCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    command({
      id: "migrate",
      // The retired file-route inputs stay RECOGNIZED (help text included) so
      // their use is the named retirement refusal instead of commander's
      // generic unknown-option usage.
      cli: { path: ["migrate"], aliases: [], arguments: [], options: [
        { key: "dryRun", flags: "--dry-run", required: false, help: "retired file-route input: the v1-to-v2 staging preview is gone; the refusal names the supported fresh-store route" },
        { key: "path", flags: "--path <root>", required: false, help: "retired file-route input: pass the control root to `mstar store init --discard-legacy --harness <path>` instead" },
        { key: "json", flags: "--json", required: false, help: "retired file-route input: `mstar store init` reports the created authority as JSON" },
        { key: "deliveryKind", flags: "--delivery-kind <kind>", required: false, help: "ignored retired input; the file-staging migration is gone" },
        { key: "branchSource", flags: "--branch-source <branch>", required: false, help: "ignored retired input; the file-staging migration is gone" },
        { key: "branchTarget", flags: "--branch-target <branch>", required: false, help: "ignored retired input; the file-staging migration is gone" },
        { key: "completionPolicy", flags: "--completion-policy <policy>", required: false, help: "ignored retired input; the file-staging migration is gone" },
      ] },
      input: z.object({ dryRun: z.boolean().optional(), path: z.string().optional(), json: z.boolean().optional(), deliveryKind: z.string().optional(), branchSource: z.string().optional(), branchTarget: z.string().optional(), completionPolicy: z.string().optional() }),
      output, effects: [], description: "Retired command; refuses without mutation.",
      async execute(input) {
        // Every advertised step carries the explicitly selected control root, so
        // two checkouts on one machine never share a destination. The steps are
        // published as structured argv (the message renders them shell-quoted)
        // and the recovery text stays statically provable for the help gate.
        // see packages/commands/src/envelope.ts
        const selectedRoot = input.path === undefined ? "<control-root>" : input.path;
        return refusalEnvelope({
          command: "migrate",
          status: "refused",
          code: "migrate.verb-retired",
          exitCode: 1,
          next: [
            ["mstar", "store", "migrate", "--harness", selectedRoot, "--out", "<path>"],
            ["mstar", "store", "migrate", "--harness", selectedRoot, "--apply", "--manifest", "<path>"],
            ["mstar", "store", "activate", "--harness", selectedRoot, "--manifest", "<path>", "--operator", "<name>"],
            ["mstar", "store", "init", "--discard-legacy", "--harness", selectedRoot],
          ],
          message:
            "migrate: removed — the v1-to-v2 file-staging route is retired, and execution state is never imported. " +
            "Execution-only history is retired by the discard step below; inputs that also hold a project register or an " +
            "iterations README are collaboration-bearing and need the reviewed register migration first, then the same " +
            "discard. Every step below targets the selected control root.",
          recovery: "Run `mstar store migrate --harness <control-root> --out <path>`, review the manifest, then follow the remaining Next steps in order (all target the selected control root). Execution-only history needs only the discard step among them, and the historical files move unchanged with their bytes and sha256 reported.",
        });
      },
    }),
    command({
      id: "iteration.gate",
      cli: { path: ["iteration", "gate"], aliases: [], arguments: [], options: [{ key: "workflow", flags: "--workflow <id>", required: true }, { key: "compass", flags: "--compass <path>", required: false }, { key: "phase", flags: "--phase <n>", required: false }, { key: "harness", flags: "--harness <path>", required: false }, { key: "deliveryHead", flags: "--delivery-head <ref>", required: false }, { key: "target", flags: "--target <branch>", required: false }] },
      input: z.object({ workflow: z.string().min(1), compass: z.string().optional(), phase: z.string().optional(), harness: z.string().optional(), deliveryHead: z.string().optional(), target: z.string().optional() }), output, effects: ["read", "validate"], description: "Evaluate the iteration phase transition gate without mutation.",
      execute: (input, context) => executeCoordinationCheck("iteration.gate", input, context),
    }),
    command({
      id: "iteration.push-cadence",
      cli: { path: ["iteration", "push-cadence"], aliases: [], arguments: [], options: [{ key: "ciRunning", flags: "--ci-running", required: false }, { key: "reviewWave", flags: "--review-wave", required: false }] },
      input: z.object({ ciRunning: z.boolean().optional(), reviewWave: z.boolean().optional() }), output, effects: ["validate"], description: "Probe whether CI and AI review activity permit a push.",
      execute: (input, context) => executeCoordinationCheck("iteration.push-cadence", input, context),
    }),
  ];
}

function executeCoordinationCheck(verb: CoordinationCheckVerb, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  return import("./coordination-checks.impl.js").then((module) => module.executeCoordinationCheck(verb, input, context));
}

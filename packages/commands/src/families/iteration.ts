import { z } from "zod";
import { checkPlanboard, PLANBOARD_FINDING_CODES } from "@mstar-harness/engine/application";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement } from "../types.js";

/**
 * The object-first iteration entries (`iteration.run`, `iteration.status`,
 * `iteration.next`, `iteration.push-check`).
 *
 * Each action publishes exactly the fields it consumes: `run` reads a compass
 * (path or id) and optional anchor overrides, the two reads name one iteration,
 * and `push-check` names the iteration plus the CI/review-wave facts. The
 * superseded ids (`iteration.register`, `iteration.gate`,
 * `iteration.push-cadence`) stay published until the P4 cutover and are not
 * aliases of these entries.
 *
 * The execution half is loaded only when a verb runs: `run` composes the
 * existing registration/transition seams in `./workflow.impl.js`, while the
 * three reads reuse the engine-reading half of the coordination-check family.
 */
export function getIterationCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    {
      id: "iteration.run",
      cli: {
        path: ["iteration", "run"], aliases: [], arguments: [],
        options: [
          { key: "compass", flags: "--compass <path>", required: true },
          { key: "branchBase", flags: "--branch-base <branch>", required: false },
          { key: "branchTargetIteration", flags: "--branch-target-iteration <branch>", required: false },
          { key: "deliveryHead", flags: "--delivery-head <ref>", required: false },
          { key: "mergePolicy", flags: "--merge-policy <policy>", required: false },
          { key: "operation", flags: "--operation <id>", required: false },
          { key: "harness", flags: "--harness <path>", required: false },
          { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
        ],
      },
      input: z.object({
        compass: z.string().min(1),
        branchBase: z.string().min(1).optional(),
        branchTargetIteration: z.string().min(1).optional(),
        deliveryHead: z.string().min(1).optional(),
        mergePolicy: z.string().min(1).optional(),
        operation: z.string().min(1).optional(),
        harness: z.string().optional(),
      }).strict(),
      output,
      effects: ["write"],
      requirements: (["cli", "mcp"] as const).flatMap((route): CommandRequirement[] => [
        { name: "compass", ownership: "caller", route, required: true, constraint: "the reviewed delivery compass: an absolute path, a harness-relative pointer, or the bare iteration id resolved at iterations/<id>/delivery-compass.md" },
        { name: "branchBase", ownership: "caller", route, required: false, constraint: "optional override of the compass iteration_base_branch; omitted derives it from the compass" },
        { name: "branchTargetIteration", ownership: "caller", route, required: false, constraint: "optional override of the compass target_branch; omitted derives it from the compass" },
        { name: "deliveryHead", ownership: "caller", route, required: false, constraint: "close exit item 5 probe on an existing iteration; registration refuses it" },
        { name: "mergePolicy", ownership: "caller", route, required: false, constraint: "fills a missing compass pr_merge_policy only" },
        { name: "operation", ownership: "caller", route, required: false, constraint: "replay identity: a new-registration retry may omit it, while any phase write and any reviewed-plan-row append passes its own; an omitted id on an existing iteration only reads a same-intent committed registration receipt, and a changed intent under a committed id refuses with execution.operation-conflict and needs a new id" },
      ]),
      description:
        "Run one iteration one-shot. A new iteration is registered from its reviewed compass: the workflow id is the compass iteration_id, the branch anchors and merge policy come from the compass, filled explicitly only when the compass omits them and authored back before success, and the Todo plan rows are the compass plans list resolved through each plan document. An existing iteration replays its committed registration receipt only for the same intent (explicit id anywhere, or an omitted id while still in Prepare) and otherwise first appends, atomically as Todo, only the reviewed plan rows its registered compass gained since registration, then evaluates its registered phase gate, applying only the transition that gate proves under the explicit operation id it was given; a phase write or row append without one is refused. An exact retry appends nothing, while a changed intent under a committed operation id refuses with execution.operation-conflict and needs a new --operation; appended Todo rows still advance only through plan prepare, progress and done on real evidence. Missing anchors or pr_merge_policy may be supplied explicitly; declared facts are never replaced. Writes execution rows only: it never writes Done, merges, publishes, deletes or captures issues.",
      execute: (input, context) =>
        import("./workflow.impl.js").then((module) => module.executeIterationRun(input as never, context)),
    },
    {
      id: "iteration.status",
      cli: {
        path: ["iteration", "status"], aliases: [], arguments: [],
        options: [
          { key: "iteration", flags: "--iteration <id>", required: true },
          { key: "harness", flags: "--harness <path>", required: false },
        ],
      },
      input: z.object({ iteration: z.string().min(1), harness: z.string().optional() }).strict(),
      output,
      effects: ["read", "validate"],
      requirements: (["cli", "mcp"] as const).map((route): CommandRequirement => ({
        name: "iteration", ownership: "caller", route, required: true,
        constraint: "the exact iteration id; the read addresses that ACTIVE execution row and never selects the latest iteration",
      })),
      description:
        "Read one ACTIVE iteration: its authored compass status, its execution status and phase, its plan rows and the next lawful read. Read-only: it publishes no CAS token and writes nothing.",
      execute: (input, context) =>
        import("./coordination-checks.impl.js").then((module) => module.executeCoordinationCheck("iteration.status", input, context)),
    },
    {
      id: "iteration.next",
      cli: {
        path: ["iteration", "next"], aliases: [], arguments: [],
        options: [
          { key: "iteration", flags: "--iteration <id>", required: true },
          { key: "target", flags: "--target <branch>", required: false },
          { key: "deliveryHead", flags: "--delivery-head <ref>", required: false },
          { key: "harness", flags: "--harness <path>", required: false },
        ],
      },
      input: z.object({ iteration: z.string().min(1), target: z.string().optional(), deliveryHead: z.string().optional(), harness: z.string().optional() }).strict(),
      output,
      effects: ["read", "validate"],
      requirements: (["cli", "mcp"] as const).flatMap((route): CommandRequirement[] => [
        { name: "iteration", ownership: "caller", route, required: true, constraint: "the exact iteration id whose registered phase gate is evaluated" },
        { name: "target", ownership: "caller", route, required: false, constraint: "optional PR base branch probe for the close exit checklist item; omitted reports it unverifiable" },
        { name: "deliveryHead", ownership: "caller", route, required: false, constraint: "optional delivery head ref probe for the close exit checklist item; omitted reports it unverifiable" },
      ]),
      description:
        "Evaluate one ACTIVE iteration's phase gate against its registered compass and return the gate result plus the lawful next action. Read-only: it applies no transition and publishes no CAS token.",
      execute: (input, context) =>
        import("./coordination-checks.impl.js").then((module) => module.executeCoordinationCheck("iteration.next", input, context)),
    },
    {
      id: "iteration.push-check",
      cli: {
        path: ["iteration", "push-check"], aliases: [], arguments: [],
        options: [
          { key: "iteration", flags: "--iteration <id>", required: true },
          { key: "ciRunning", flags: "--ci-running", required: false },
          { key: "reviewWave", flags: "--review-wave", required: false },
          { key: "pr", flags: "--pr <n>", required: false },
        ],
      },
      input: z.object({
        iteration: z.string().min(1),
        ciRunning: z.boolean().optional(),
        reviewWave: z.boolean().optional(),
        pr: z.number().int().positive().optional(),
      }).strict(),
      output,
      effects: ["read", "validate", "process"],
      requirements: (["cli", "mcp"] as const).flatMap((route): CommandRequirement[] => [
        {
          name: "iteration", ownership: "caller", route, required: true,
          constraint: "the iteration this verdict is reported against; the verdict reads the supplied CI and review-wave facts and, with --pr, the PR's own mstar-inspector check-runs",
        },
        {
          name: "pr", ownership: "caller", route, required: false,
          constraint: "the pull request whose commits are scanned for active mstar-inspector check-runs; omitted keeps the caller-supplied boolean verdict",
        },
      ]),
      description:
        "Report whether the supplied CI and review-wave facts — and, with --pr, the PR's own mstar-inspector check-runs across its commits — permit a push for this iteration. Read-only: it writes nothing and does not push; without --pr it reads no execution state and no remote.",
      execute: (input, context) =>
        import("./coordination-checks.impl.js").then((module) => module.executeCoordinationCheck("iteration.push-check", input, context)),
    },
    {
      id: "iteration.planboard",
      cli: { path: ["iteration", "planboard"], aliases: [], arguments: [], options: [{ key: "harness", flags: "--harness <abs>", required: false }] },
      input: z.object({ harness: z.string().optional() }),
      output,
      effects: ["read"],
      description:
        "Read {HARNESS_DIR}/planboard.md and report its pointers and their drift: malformed, stale, missing, overdue and unverified, each with its line. Writes nothing and exits 0 for every finding.",
      async execute(input: { harness?: string }, context): Promise<CommandEnvelope> {
        // The board belongs to the control harness. An unresolved root is
        // refused instead of reading `./planboard.md` — a file in whatever
        // directory the caller happened to run in is not this project's board.
        // see docs/adr/implemented/architecture/2026-11-20-fixed-harness-root.md
        const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness) ?? context.controlRoot;
        if (harnessDir === null || harnessDir === undefined) {
          return refusalEnvelope({
            command: "iteration.planboard",
            status: "refused",
            code: "planboard.harness-unresolved",
            exitCode: 1,
            message: `No control harness resolved from ${context.cwd}, so there is no board to read.`,
            details: { cwd: context.cwd, harness: input.harness ?? null },
            recovery:
              "Name the harness: `mstar iteration planboard --harness=<dir>`, or run `mstar harness paths` to print that path. Running from inside the repository that owns the control checkout resolves the same root without the flag.",
          });
        }
        const result = await checkPlanboard({ harnessDir });
        return {
          version: 1,
          command: "iteration.planboard",
          status: "ok",
          code: "planboard.ok",
          exitCode: 0,
          data: {
            path: result.path,
            reviewAfter: result.reviewAfter,
            captured: result.captured,
            candidates: result.candidates,
            codes: PLANBOARD_FINDING_CODES,
            findings: result.findings,
          },
        };
      },
    },
  ];
}

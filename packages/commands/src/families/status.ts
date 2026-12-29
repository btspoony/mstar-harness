import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { resolveProcessHarnessDir, resolveRunsDir } from "@mstar-harness/engine/kernel";
import { readRunLedger } from "@mstar-harness/engine/run";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { redactSessionIds } from "../session-redaction.js";
import { buildPacketCatalog, projectViewBundleSummary } from "../view/decisions.js";
import { z } from "zod";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { engineErrorFacts } from "./family-refusal.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data };
}

function invalid(command: string, error: z.ZodError): CommandEnvelope<never> {
  return refusalEnvelope({
    command, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "),
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const snapshotInputSchema = z.object({
  harness: z.string().optional(),
  root: z.enum(["notes", "iterations", "evidence"]).optional(),
  pending: z.boolean().default(false),
}).strict();

function listRuns(harnessDir: string): unknown[] {
  const runsDir = resolveRunsDir(harnessDir, { harnessDir });
  if (!existsSync(runsDir)) return [];
  const runs: unknown[] = [];
  for (const entry of readdirSync(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!existsSync(join(runsDir, entry.name, "ledger.json"))) continue;
    try {
      const ledger = readRunLedger(harnessDir, entry.name);
      if (ledger.archived !== null || ledger.status !== "active") continue;
      runs.push({
        id: ledger.id,
        status: ledger.status,
        mode: ledger.mode,
        base: ledger.base,
        target: ledger.target,
        plan: ledger.plan,
        tracks: ledger.tracks.map((track) => ({
          id: track.id,
          status: track.status,
          worktree: track.worktree,
          branch: track.branch,
          pr: track.pr,
          head: track.head,
        })),
      });
    } catch {
      continue;
    }
  }
  return runs;
}

export function getStatusCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    {
      id: "status.snapshot",
      cli: {
        path: ["status", "snapshot"],
        arguments: [],
        options: [
          { key: "harness", flags: "--harness <path>", required: false, help: "Read this control root instead of the root discovered from the working directory." },
          { key: "root", flags: "--root <root>", required: false, help: "Filter review bundles and pending decisions to one view root: notes, iterations, or evidence." },
          { key: "pending", flags: "--pending", required: false, defaultValue: false, help: "Filter review.bundles to bundles with pending owner decisions; defaults to false." },
        ],
      },
      input: snapshotInputSchema,
      rootInputs: ["harness"],
      optionalRoot: true,
      output,
      effects: ["read"],
      description: "Read-only control-plane snapshot combining file-native runs ledgers with store-free review bundles and pending owner decisions.",
      async execute(input: unknown, context: InvocationContext) {
        const parsed = snapshotInputSchema.safeParse(input);
        if (!parsed.success) return invalid("status.snapshot", parsed.error);
        let harnessDir: string | null;
        try {
          harnessDir = resolveProcessHarnessDir(context.cwd, parsed.data.harness);
        } catch (error) {
          const { code, details } = engineErrorFacts(error);
          return refusalEnvelope({
            command: "status.snapshot",
            status: "refused",
            code: code ?? "status.snapshot-failed",
            exitCode: 1,
            message: messageOf(error),
            details: details ?? {},
            recovery: "Correct the reported harness path or control-root condition, then run mstar status snapshot.",
          });
        }
        if (harnessDir === null || !existsSync(harnessDir) || !statSync(harnessDir).isDirectory()) {
          return refusalEnvelope({
            command: "status.snapshot",
            status: "refused",
            code: "status.harness-not-found",
            exitCode: 1,
            message: "Harness directory not found",
            details: {},
            recovery: "Run mstar harness init to create a control root, then rerun mstar status snapshot.",
          });
        }
        const runs = listRuns(harnessDir);
        const roots = resolveViewRoots(harnessDir);
        const catalog = buildPacketCatalog(roots, randomBytes(32).toString("hex"));
        const rootPackets = catalog.packets.filter(
          (packet) => parsed.data.root === undefined || packet.root === parsed.data.root,
        );
        const allowedBundleIds = new Set(rootPackets.map((packet) => packet.bundleId));
        const bundles = rootPackets
          .filter((packet) => !parsed.data.pending || packet.pendingCount > 0)
          .map(projectViewBundleSummary);
        const pendingDecisions = catalog.decisions.filter((decision) => allowedBundleIds.has(decision.bundleId));
        return ok("status.snapshot", redactSessionIds({ runs, review: { bundles, pendingDecisions } }));
      },
    },
  ];
}

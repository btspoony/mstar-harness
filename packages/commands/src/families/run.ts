import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { gitRead, planQualityBar, readPackageScripts } from "@mstar-harness/engine/kernel";
import {
  RUN_MODES,
  RUN_OUTCOMES,
  TRACK_STATUSES,
  RunError,
  archiveRun,
  initRun,
  landRunTrack,
  probeCheckoutRoot,
  runStatus,
  upsertRunTrack,
  type RunMode,
  type RunOutcome,
  type TrackStatus,
} from "@mstar-harness/engine/run";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import {
  buildPacketIndex,
  extractPendingDecisions,
  isContainedPath,
  isSensitivePath,
  resolveViewRoots,
  type ViewEvidenceSummary,
  type ViewFile,
  type ViewFileKind,
  type ViewPacket,
} from "@mstar-harness/engine/view";
import { z } from "zod";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";

const nonBlank = z.string().refine((value) => value.trim() !== "", "must be a non-empty string");

const initSchema = z.object({
  id: nonBlank,
  base: nonBlank.optional(),
  target: nonBlank.optional(),
  mode: z.enum(RUN_MODES).optional(),
  plan: nonBlank.optional(),
  forceStaleLock: z.boolean().optional(),
  harness: z.string().optional(),
}).strict();

const trackSchema = z.object({
  run: nonBlank,
  track: nonBlank,
  worktree: nonBlank.optional(),
  branch: nonBlank.optional(),
  paths: z.string().optional(),
  dependsOn: z.string().optional(),
  status: z.enum(TRACK_STATUSES).optional(),
  pr: z.number().int().positive().optional(),
  head: nonBlank.optional(),
  forceStaleLock: z.boolean().optional(),
  harness: z.string().optional(),
}).strict();

const statusSchema = z.object({
  run: nonBlank,
  harness: z.string().optional(),
}).strict();

const landSchema = z.object({
  run: nonBlank,
  track: nonBlank,
  mergeCommit: nonBlank.optional(),
  target: nonBlank.optional(),
  forceStaleLock: z.boolean().optional(),
  harness: z.string().optional(),
}).strict();

const archiveSchema = z.object({
  run: nonBlank,
  outcome: z.enum(RUN_OUTCOMES),
  reason: nonBlank,
  forceStaleLock: z.boolean().optional(),
  harness: z.string().optional(),
}).strict();

type RunInput = z.infer<typeof initSchema> & Partial<z.infer<typeof trackSchema> & z.infer<typeof landSchema> & z.infer<typeof archiveSchema>> & { id?: string; outcome?: RunOutcome };

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

function resolveHarness(input: { harness?: string }, context: InvocationContext): string | null {
  return resolveProcessHarnessDir(context.cwd, input.harness) ?? context.controlRoot ?? null;
}

type PendingDecisionRow = { bundleId: string; decisionKey: string; kind: string; title: string };

const ENTRY_PRIORITY = ["goal-contract.md", "00-overview.md", "delivery-compass.md", "direction-lock.md", "digest.md", "report.md"] as const;

function nestedKindFor(relPath: string): ViewFileKind | null {
  if (relPath.toLowerCase().endsWith(".json")) return null;
  if (/(?:^|\/)visual-compare\/index\.html?$/i.test(relPath)) return null;
  if (/\.(?:md|markdown)$/i.test(relPath)) return "markdown";
  if (/\.(?:png|jpe?g|gif|webp|svg|avif)$/i.test(relPath)) return "image";
  if (/\.html?$/i.test(relPath)) return "prototype";
  return null;
}

function nestedEvidenceFiles(bundleDir: string): ViewPacket["files"] {
  const files: ViewFile[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === ".mstar") continue;
        walk(full);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      if (entry.name.toLowerCase() === "owner-decisions.md") continue;
      const relPath = relative(bundleDir, full).replace(/\\/g, "/");
      const kind = nestedKindFor(relPath);
      if (kind === null || isSensitivePath(relPath)) continue;
      files.push({
        relPath,
        kind,
        ...(kind === "prototype" ? { revision: entry.name.replace(/\.[^.]+$/, "") } : {}),
      });
    }
  };
  walk(bundleDir);
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  const entry = ENTRY_PRIORITY.map((name) => files.find((file) => file.relPath === name)).find(Boolean)
    ?? files.find((file) => file.kind === "markdown" && !file.relPath.includes("/"))
    ?? files.find((file) => file.kind === "markdown");
  return entry === undefined ? files : [entry, ...files.filter((file) => file !== entry)];
}

function regularContainedFile(root: string, path: string): boolean {
  try {
    const stats = lstatSync(path);
    return !stats.isSymbolicLink() && stats.isFile() && isContainedPath(root, path);
  } catch {
    return false;
  }
}

function nestedEvidenceManifest(bundleDir: string): ViewEvidenceSummary | undefined {
  const path = join(bundleDir, "manifest.json");
  if (!existsSync(path)) return undefined;
  if (!regularContainedFile(bundleDir, path)) throw new Error("manifest.json is not a regular contained file");
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (parsed === null || typeof parsed !== "object") return undefined;
  const goal = typeof parsed.goal_contract_revision === "string" ? parsed.goal_contract_revision : undefined;
  const prototype = typeof parsed.prototype_revision === "string" ? parsed.prototype_revision : undefined;
  return {
    checkpoints: [],
    ...(goal === undefined ? {} : { goalContractRevision: goal }),
    ...(prototype === undefined ? {} : { prototypeRevision: prototype }),
  };
}

function pendingDecisionsFor(harnessDir: string, runId: string): { items: PendingDecisionRow[]; warnings: string[] } {
  const items: PendingDecisionRow[] = [];
  const warnings: string[] = [];
  const collect = (packet: ViewPacket): void => {
    try {
      for (const decision of extractPendingDecisions(packet)) {
        items.push({ bundleId: packet.bundleId, decisionKey: decision.decisionKey, kind: decision.kind, title: decision.title });
      }
    } catch (error) {
      warnings.push(`pending decisions for ${packet.bundleId} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  try {
    const roots = resolveViewRoots(harnessDir);
    for (const packet of buildPacketIndex(roots)) {
      if (packet.root !== "evidence" || packet.relPath !== runId) continue;
      collect(packet);
    }
    const runEvidenceDir = join(roots.evidence, runId);
    if (existsSync(runEvidenceDir)) {
      for (const entry of readdirSync(runEvidenceDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (entry.name.toLowerCase() === ".mstar" || isSensitivePath(entry.name)) continue;
        const bundleDir = join(runEvidenceDir, entry.name);
        const files = nestedEvidenceFiles(bundleDir);
        if (!files.some((file) => file.kind === "markdown" || file.kind === "prototype")) continue;
        const relPath = `${runId}/${entry.name}`;
        let evidence: ViewEvidenceSummary | undefined;
        try {
          evidence = nestedEvidenceManifest(bundleDir);
        } catch (error) {
          warnings.push(`evidence manifest for evidence:${relPath} could not be read: ${error instanceof Error ? error.message : String(error)}`);
        }
        collect({
          root: "evidence",
          bundleId: `evidence:${relPath}`,
          title: relPath,
          relPath,
          bundleDir,
          files,
          ...(evidence === undefined ? {} : { evidence }),
        });
      }
    }
  } catch (error) {
    warnings.push(`view packet index could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { items, warnings };
}

function splitList(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
}

function failure(id: string, error: unknown, context: InvocationContext): CommandEnvelope<never> {
  const facts = engineErrorFacts(error);
  if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
  const message = error instanceof Error ? error.message : String(error);
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: facts.code,
    exitCode: 1,
    message,
    details: facts.details,
    recovery: facts.code === "coordination.steering-unresolved"
      ? "Record post-failure evidence with `mstar verify record --run=<id> --cp <CPk> --verdict \"on-track\"`, then resolve each open Steering Memo with `mstar verify resolve-memo --run=<id> --memo <memo-id> --disposition fixed-and-reverified`, or record an owner decision with `mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action>`."
      : "Inspect the ledger with `mstar schema --command run.status`, then retry the corrected command.",
  });
}

async function executeRun(id: string, input: RunInput, context: InvocationContext): Promise<CommandEnvelope> {
  try {
    // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity): the CLI stamps leafSeat only when a command declares a session selector, so this family also reads the same trusted shell markers.
    if (id === "run.archive"
      && (context.leafSeat === true || process.env.MSTAR_LEAF_SEAT === "1" || process.env.DSH_MSTAR_LEAF_SEAT === "1")) {
      // reachability: manual — the action-word scanner reads `mstar run` as a second command; leaf-seat-cli-authority.test.ts pins the executable recovery.
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "run.leaf-seat-forbidden",
        exitCode: 1,
        message: "Leaf-seat sessions cannot archive a run: run.archive requires the coordinator seat.",
        recovery: "Run mstar run archive --run <id> --outcome <outcome> --reason <text> from the non-leaf coordinator/PM session.",
      });
    }
    const harnessDir = resolveHarness(input, context);
    if (harnessDir === null) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "run.harness-unresolved",
        exitCode: 1,
        message: `No control harness resolved from ${context.cwd}, so the run ledger has no root.`,
        details: { cwd: context.cwd, harness: input.harness ?? null },
        recovery: "Pass `--harness <abs-dir>` or run `mstar harness paths` to print the control harness root, then retry.",
      });
    }
    if (id === "run.init") {
      const parsed = initSchema.parse(input);
      const base = parsed.base === undefined
        ? (gitRead(context.cwd, ["rev-parse", "HEAD"]) ?? "HEAD")
        : (gitRead(context.cwd, ["rev-parse", "--verify", `${parsed.base}^{commit}`]) ?? parsed.base);
      const ledger = initRun({
        harnessDir,
        id: parsed.id,
        base,
        target: parsed.target ?? "main",
        mode: (parsed.mode ?? "single") as RunMode,
        plan: parsed.plan ?? null,
        ...(parsed.forceStaleLock === undefined ? {} : { forceStaleLock: parsed.forceStaleLock }),
      });
      const planId = parsed.plan ?? "";
      const planFile = planId !== "" && !/[\\/]/.test(planId) ? join(harnessDir, "plans", `${planId}.md`) : null;
      if (planFile !== null && existsSync(planFile)) {
        const repoRoot = probeCheckoutRoot(context.cwd) ?? dirname(harnessDir);
        const quality = planQualityBar(readFileSync(planFile, "utf8"), { packageScripts: readPackageScripts(repoRoot) });
        if (!quality.ok) {
          return ok(id, {
            ...ledger,
            advisories: quality.violations.map((violation) => ({
              code: violation.code,
              severity: violation.severity,
              message: violation.message,
              ...(violation.fix === undefined ? {} : { fix: violation.fix }),
            })),
          });
        }
      }
      return ok(id, ledger);
    }
    if (id === "run.track") {
      const parsed = trackSchema.parse(input);
      const paths = splitList(parsed.paths);
      const dependsOn = splitList(parsed.dependsOn);
      return ok(id, upsertRunTrack({
        harnessDir,
        runId: parsed.run,
        trackId: parsed.track,
        ...(parsed.worktree === undefined ? {} : { worktree: parsed.worktree }),
        ...(parsed.branch === undefined ? {} : { branch: parsed.branch }),
        ...(paths === undefined ? {} : { paths }),
        ...(dependsOn === undefined ? {} : { dependsOn }),
        ...(parsed.status === undefined ? {} : { status: parsed.status as TrackStatus }),
        ...(parsed.pr === undefined ? {} : { pr: parsed.pr }),
        ...(parsed.head === undefined ? {} : { head: parsed.head }),
        ...(parsed.forceStaleLock === undefined ? {} : { forceStaleLock: parsed.forceStaleLock }),
      }));
    }
    if (id === "run.status") {
      const parsed = statusSchema.parse(input);
      const status = runStatus(harnessDir, parsed.run);
      const pending = pendingDecisionsFor(harnessDir, status.run.id);
      return ok(id, {
        ...status,
        pendingDecisions: pending.items,
        ...(pending.warnings.length === 0 ? {} : { pendingDecisionWarnings: pending.warnings }),
      });
    }
    if (id === "run.land") {
      const parsed = landSchema.parse(input);
      return ok(id, landRunTrack({
        harnessDir,
        runId: parsed.run,
        trackId: parsed.track,
        ...(parsed.mergeCommit === undefined ? {} : { mergeCommit: parsed.mergeCommit }),
        ...(parsed.target === undefined ? {} : { target: parsed.target }),
        ...(parsed.forceStaleLock === undefined ? {} : { forceStaleLock: parsed.forceStaleLock }),
      }));
    }
    if (id === "run.archive") {
      const parsed = archiveSchema.parse(input);
      return ok(id, archiveRun({
        harnessDir,
        runId: parsed.run,
        outcome: parsed.outcome,
        reason: parsed.reason,
        ...(parsed.forceStaleLock === undefined ? {} : { forceStaleLock: parsed.forceStaleLock }),
      }));
    }
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: `Unsupported run command: ${id}`,
      recovery: "Inspect a run's accepted flags with `mstar schema --command run.status`.",
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return refusalEnvelope({
        command: id,
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
        message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "),
        recovery: "Correct the inputs and rerun `mstar schema --command run.status` for the accepted flags.",
      });
    }
    if (error instanceof RunError) return failure(id, error, context);
    return failure(id, error, context);
  }
}

const options = {
  harness: { key: "harness", flags: "--harness <abs>", required: false, help: "Absolute control harness root directory containing runs/." },
};

export function getRunCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: "run.init",
      cli: {
        path: ["run", "init"],
        arguments: [],
        options: [
          { key: "id", flags: "--id <id>", required: true, help: "Run identifier; creates {HARNESS_DIR}/runs/<id>/ledger.{json,md}." },
          { key: "base", flags: "--base <ref>", required: false, help: "Base commit ref; defaults to HEAD resolved to a commit SHA." },
          { key: "target", flags: "--target <branch>", required: false, help: "Target branch the tracks land on; defaults to main." },
          { key: "mode", flags: "--mode <single|multi|stack>", required: false, help: "Run shape: single, multi or stack; defaults to single." },
          { key: "plan", flags: "--plan <id>", required: false, help: "Optional linked plan id recorded on the ledger." },
          { key: "forceStaleLock", flags: "--force-stale-lock", required: false, help: "Recover a stale merge.lock after confirming its holder is dead." },
          options.harness,
        ],
      },
      input: initSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Create a file-native run ledger under {HARNESS_DIR}/runs/<id>/. Direct Contract single-track tasks never need it.",
      execute: (input, context) => executeRun("run.init", input as RunInput, context),
    },
    {
      id: "run.track",
      cli: {
        path: ["run", "track"],
        arguments: [],
        options: [
          { key: "run", flags: "--run <id>", required: true, help: "Run id owning the track." },
          { key: "track", flags: "--track <id>", required: true, help: "Track identifier to add or update." },
          { key: "worktree", flags: "--worktree <abs>", required: false, help: "Absolute worktree path claimed by this track." },
          { key: "branch", flags: "--branch <branch>", required: false, help: "Git branch claimed by this track." },
          { key: "paths", flags: "--paths <p1,p2,...>", required: false, help: "Comma-separated owned paths claimed by this track." },
          { key: "dependsOn", flags: "--depends-on <t1,t2,...>", required: false, help: "Comma-separated predecessor track ids for stacked PR order." },
          { key: "status", flags: "--status <planned|active|blocked|landed>", required: false, help: "Track status; defaults to planned for a new track." },
          { key: "pr", flags: "--pr <n>", required: false, help: "Pull request number recorded for this track." },
          { key: "head", flags: "--head <sha>", required: false, help: "Accepted head commit SHA for landing proof." },
          { key: "forceStaleLock", flags: "--force-stale-lock", required: false, help: "Recover a stale merge.lock after confirming its holder is dead." },
          options.harness,
        ],
      },
      input: trackSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Add or update a track in the run ledger, mechanically refusing overlapping worktree, branch or owned paths with run.ownership-conflict.",
      execute: (input, context) => executeRun("run.track", input as RunInput, context),
    },
    {
      id: "run.status",
      cli: {
        path: ["run", "status"],
        arguments: [],
        options: [
          { key: "run", flags: "--run <id>", required: true, help: "Run id to resume." },
          options.harness,
        ],
      },
      input: statusSchema,
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: "One-command cold resume: aggregate ledger.json, live Git state, open mstar verify Steering Memos and pending mstar view decisions without reading retired store files.",
      execute: (input, context) => executeRun("run.status", input as RunInput, context),
    },
    {
      id: "run.land",
      cli: {
        path: ["run", "land"],
        arguments: [],
        options: [
          { key: "run", flags: "--run <id>", required: true, help: "Run id owning the track." },
          { key: "track", flags: "--track <id>", required: true, help: "Track id to prove landed." },
          { key: "mergeCommit", flags: "--merge-commit <sha>", required: false, help: "Explicit target-side landing commit to prove against (for squash merges)." },
          { key: "target", flags: "--target <branch>", required: false, help: "Override the ledger target branch." },
          { key: "forceStaleLock", flags: "--force-stale-lock", required: false, help: "Recover a stale merge.lock after confirming its holder is dead." },
          options.harness,
        ],
      },
      input: landSchema,
      output: commandEnvelopeSchema,
      effects: ["write", "validate"],
      description: "Acquire the O_EXCL merge.lock, enforce stacked predecessor order, prove the track landed in Git, and record the landed SHA on the ledger.",
      execute: (input, context) => executeRun("run.land", input as RunInput, context),
    },
    {
      id: "run.archive",
      cli: {
        path: ["run", "archive"],
        arguments: [],
        options: [
          { key: "run", flags: "--run <id>", required: true, help: "Run id to archive." },
          { key: "outcome", flags: "--outcome <completed|stopped|failed>", required: true, help: "Terminal outcome recorded on the ledger." },
          { key: "reason", flags: "--reason <text>", required: true, help: "Why the run reached its terminal outcome." },
          { key: "forceStaleLock", flags: "--force-stale-lock", required: false, help: "Recover a stale merge.lock after confirming its holder is dead." },
          options.harness,
        ],
      },
      input: archiveSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Mark the run terminal in ledger.json and ledger.md; refuses an active live merge.lock with run.merge-lock-active.",
      execute: (input, context) => executeRun("run.archive", input as RunInput, context),
    },
  ];
}

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveRunsDir } from "../../kernel/path.js";
import { RunError } from "./errors.js";
import { acquireMergeLock, releaseMergeLock } from "./lock.js";
import { assertNoOwnershipConflict } from "./ownership.js";
import {
  RUN_MODES,
  TRACK_STATUSES,
  type RunLedger,
  type RunMode,
  type RunTrack,
  type TrackStatus,
} from "./types.js";

export const RUNS_DIR = "runs";

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function assertRunId(value: string): string {
  if (!RUN_ID.test(value)) {
    throw new RunError(
      "run.invalid-id",
      `Run id ${JSON.stringify(value)} is not a safe path component; use [A-Za-z0-9._-] starting with an alphanumeric character.`,
      { run: value, recovery: "Choose a run id such as `v7-b1-foundation` and retry `mstar run init --id <id>`." },
    );
  }
  return value;
}

export function runDirOf(harnessDir: string, runId: string): string {
  return join(resolveRunsDir(harnessDir, { harnessDir }), assertRunId(runId));
}

export function ledgerPathOf(harnessDir: string, runId: string): string {
  return join(runDirOf(harnessDir, runId), "ledger.json");
}

function ledgerMarkdownPathOf(harnessDir: string, runId: string): string {
  return join(runDirOf(harnessDir, runId), "ledger.md");
}

function writeAtomic(path: string, content: string): void {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, content, "utf8");
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

function emptyTrack(id: string): RunTrack {
  return { id, worktree: null, branch: null, ownedPaths: [], dependsOn: [], status: "planned", pr: null, head: null, landed: null };
}

function normalizeLoaded(value: unknown, path: string): RunLedger {
  if (value === null || typeof value !== "object") {
    throw new RunError("run.corrupt", `Run ledger at ${path} is not a JSON object.`, { path });
  }
  const record = value as Partial<RunLedger>;
  if (record.version !== 1 || typeof record.id !== "string" || !Array.isArray(record.tracks)) {
    throw new RunError("run.corrupt", `Run ledger at ${path} is missing its version, id or tracks.`, { path });
  }
  return record as RunLedger;
}

export function readRunLedger(harnessDir: string, runId: string): RunLedger {
  const path = ledgerPathOf(harnessDir, runId);
  if (!existsSync(path)) {
    throw new RunError(
      "run.not-found",
      `No run '${runId}' exists under ${resolveRunsDir(harnessDir, { harnessDir })}. Nothing was read.`,
      {
        run: runId,
        path,
        recovery: `Create it with \`mstar run init --id ${runId} --base <sha> --target <branch>\`, or inspect existing runs with \`mstar run status --run <id>\`.`,
      },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new RunError("run.corrupt", `Run ledger at ${path} is not readable JSON: ${(error as Error).message}`, { path, run: runId });
  }
  return normalizeLoaded(parsed, path);
}

export function renderLedgerMarkdown(ledger: RunLedger): string {
  const lines: string[] = [
    `# Run ${ledger.id}`,
    "",
    `- status: ${ledger.status}`,
    `- mode: ${ledger.mode}`,
    `- base: ${ledger.base}`,
    `- target: ${ledger.target}`,
    `- plan: ${ledger.plan ?? "none"}`,
    `- updated: ${ledger.updatedAt}`,
  ];
  if (ledger.archived !== null) {
    lines.push(`- archived: ${ledger.archived.outcome} at ${ledger.archived.archivedAt} \u2014 ${ledger.archived.reason}`);
  }
  lines.push("", "## Tracks", "");
  if (ledger.tracks.length === 0) {
    lines.push("_No tracks recorded._");
  } else {
    for (const track of ledger.tracks) {
      lines.push(`### ${track.id}`);
      lines.push("");
      lines.push(`- status: ${track.status}`);
      lines.push(`- branch: ${track.branch ?? "none"}`);
      lines.push(`- worktree: ${track.worktree ?? "none"}`);
      lines.push(`- owned_paths: ${track.ownedPaths.length === 0 ? "none" : track.ownedPaths.join(", ")}`);
      lines.push(`- depends_on: ${track.dependsOn.length === 0 ? "none" : track.dependsOn.join(", ")}`);
      lines.push(`- pr: ${track.pr === null ? "none" : String(track.pr)}`);
      lines.push(`- head: ${track.head ?? "none"}`);
      if (track.landed !== null) {
        lines.push(`- landed: ${track.landed.mergeCommit} on ${track.landed.target} (${track.landed.route}) at ${track.landed.landedAt}`);
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function writeRunLedger(harnessDir: string, ledger: RunLedger): RunLedger {
  const updated: RunLedger = { ...ledger, updatedAt: new Date().toISOString() };
  const dir = runDirOf(harnessDir, updated.id);
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "ledger.json"), `${JSON.stringify(updated, null, 2)}\n`);
  writeAtomic(join(dir, "ledger.md"), renderLedgerMarkdown(updated));
  return updated;
}

export type InitRunInput = Readonly<{
  harnessDir: string;
  id: string;
  base: string;
  target: string;
  mode: RunMode;
  plan: string | null;
  forceStaleLock?: boolean;
}>;

export function initRun(input: InitRunInput): RunLedger {
  assertRunId(input.id);
  if (!RUN_MODES.includes(input.mode)) {
    throw new RunError("run.invalid-mode", `Run mode must be one of ${RUN_MODES.join(" | ")}; got ${JSON.stringify(input.mode)}.`, {
      mode: input.mode,
      recovery: `Retry \`mstar run init --id ${input.id} --base ${input.base} --target ${input.target} --mode ${RUN_MODES[0]}\`.`,
    });
  }
  const path = ledgerPathOf(input.harnessDir, input.id);
  const dir = runDirOf(input.harnessDir, input.id);
  mkdirSync(dir, { recursive: true });
  const lock = acquireMergeLock(dir, "init", { runId: input.id, forceStaleLock: input.forceStaleLock === true });
  try {
    if (existsSync(path)) {
      throw new RunError("run.already-exists", `Run '${input.id}' already exists at ${path}. Nothing was changed.`, {
        run: input.id,
        path,
        recovery: `Inspect it with \`mstar run status --run ${input.id}\`, or choose a new id with \`mstar run init --id <new-id> ...\`.`,
      });
    }
    const now = new Date().toISOString();
    const ledger: RunLedger = {
      version: 1,
      id: input.id,
      createdAt: now,
      updatedAt: now,
      base: input.base,
      target: input.target,
      mode: input.mode,
      plan: input.plan,
      status: "active",
      archived: null,
      tracks: [],
    };
    writeAtomic(path, `${JSON.stringify(ledger, null, 2)}\n`);
    writeAtomic(ledgerMarkdownPathOf(input.harnessDir, input.id), renderLedgerMarkdown(ledger));
    return ledger;
  } finally {
    releaseMergeLock(lock);
  }
}

export type TrackInput = Readonly<{
  harnessDir: string;
  runId: string;
  trackId: string;
  worktree?: string;
  branch?: string;
  paths?: readonly string[];
  dependsOn?: readonly string[];
  status?: TrackStatus;
  pr?: number;
  head?: string;
  forceStaleLock?: boolean;
}>;

export function upsertRunTrack(input: TrackInput): RunLedger {
  if (!existsSync(ledgerPathOf(input.harnessDir, input.runId))) readRunLedger(input.harnessDir, input.runId);
  const lock = acquireMergeLock(runDirOf(input.harnessDir, input.runId), "ledger", {
    runId: input.runId,
    forceStaleLock: input.forceStaleLock === true,
  });
  try {
    return upsertRunTrackLocked(input);
  } finally {
    releaseMergeLock(lock);
  }
}

function upsertRunTrackLocked(input: TrackInput): RunLedger {
  const ledger = readRunLedger(input.harnessDir, input.runId);
  if (ledger.status !== "active") {
    throw new RunError(
      "run.archived",
      `Run '${ledger.id}' is ${ledger.status} and no longer accepts track updates. Nothing was written.`,
      {
        run: ledger.id,
        status: ledger.status,
        recovery: `Start a new run with \`mstar run init --id <new-id> --base ${ledger.base} --target ${ledger.target}\`, then record its tracks.`,
      },
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(input.trackId)) {
    throw new RunError("run.invalid-track", `Track id ${JSON.stringify(input.trackId)} is not a safe identifier.`, {
      track: input.trackId,
      recovery: "Use a track id matching [A-Za-z0-9._-] such as `t1`, then retry `mstar run track --run <run> --track <id>`.",
    });
  }
  if (input.status !== undefined && !TRACK_STATUSES.includes(input.status)) {
    throw new RunError("run.invalid-status", `Track status must be one of ${TRACK_STATUSES.join(" | ")}; got ${JSON.stringify(input.status)}.`, {
      track: input.trackId,
      recovery: `Retry \`mstar run track --run ${ledger.id} --track ${input.trackId} --status ${TRACK_STATUSES[0]}\`.`,
    });
  }
  const index = ledger.tracks.findIndex((entry) => entry.id === input.trackId);
  const base = index === -1 ? emptyTrack(input.trackId) : { ...ledger.tracks[index]! };
  const inputsChanged = (input.worktree !== undefined && input.worktree !== base.worktree)
    || (input.branch !== undefined && input.branch !== base.branch)
    || (input.head !== undefined && input.head !== base.head);
  if (base.status === "landed" && inputsChanged && (input.status === undefined || input.status === "landed")) {
    throw new RunError("run.track-reopen-required", `Track '${base.id}' is landed; changing its worktree, branch or head requires an explicit reopen. Nothing was changed.`, {
      run: input.runId,
      track: input.trackId,
      recovery: `Reopen it first with \`mstar run track --run ${input.runId} --track ${input.trackId} --status active\`, then edit and land it again.`,
    });
  }
  const reopened = input.status !== undefined && input.status !== "landed";
  const nextStatus = input.status ?? base.status;
  const candidate: RunTrack = {
    ...base,
    ...(input.worktree === undefined ? {} : { worktree: input.worktree }),
    ...(input.branch === undefined ? {} : { branch: input.branch }),
    ...(input.paths === undefined ? {} : { ownedPaths: [...input.paths] }),
    ...(input.dependsOn === undefined ? {} : { dependsOn: [...input.dependsOn] }),
    status: nextStatus,
    ...(input.pr === undefined ? {} : { pr: input.pr }),
    ...(input.head === undefined ? {} : { head: input.head }),
    landed: inputsChanged || reopened ? null : base.landed,
  };
  if (candidate.dependsOn.includes(candidate.id)) {
    throw new RunError("run.dependency-invalid", `Track '${candidate.id}' cannot depend on itself. Nothing was written.`, {
      track: candidate.id,
      recovery: `Retry \`mstar run track --run ${ledger.id} --track ${candidate.id} --depends-on <other-track>\` with a distinct predecessor.`,
    });
  }
  const known = new Set([...ledger.tracks.map((entry) => entry.id), candidate.id]);
  const unknown = candidate.dependsOn.filter((dep) => !known.has(dep) || dep === candidate.id);
  if (unknown.length > 0) {
    throw new RunError(
      "run.dependency-unknown",
      `Track '${candidate.id}' depends on unknown track(s): ${unknown.join(", ")}. Nothing was written.`,
      {
        track: candidate.id,
        unknown,
        recovery: `Record the predecessor first with \`mstar run track --run ${ledger.id} --track ${unknown[0]} ...\`, then retry.`,
      },
    );
  }
  assertNoOwnershipConflict(ledger, candidate);
  const tracks = [...ledger.tracks];
  if (index === -1) tracks.push(candidate);
  else tracks[index] = candidate;
  return writeRunLedger(input.harnessDir, { ...ledger, tracks });
}

import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { RunError } from "./errors.js";

export const MERGE_LOCK_FILE = "merge.lock";

export type MergeLockRecord = Readonly<{
  pid: number;
  trackId: string;
  acquiredAt: string;
  host: string;
}>;

export type MergeLockHandle = Readonly<{
  path: string;
  record: MergeLockRecord;
}>;

function lockPath(runDir: string): string {
  return join(runDir, MERGE_LOCK_FILE);
}

function readLock(path: string): MergeLockRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<MergeLockRecord>;
    if (typeof parsed.pid !== "number" || typeof parsed.trackId !== "string"
      || typeof parsed.acquiredAt !== "string" || typeof parsed.host !== "string") {
      return null;
    }
    return parsed as MergeLockRecord;
  } catch {
    return null;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function describeHolder(lock: MergeLockRecord | null, path: string): string {
  if (lock === null) return `an unreadable lock file at ${path}`;
  return `pid ${lock.pid} on ${lock.host} (track '${lock.trackId}', acquired ${lock.acquiredAt})`;
}

/**
 * Acquire the short-lived O_EXCL merge lock. A stale lock requires the
 * explicit `--force-stale-lock` recovery; a live same-host holder refuses
 * until it exits.
 */
export function acquireMergeLock(
  runDir: string,
  trackId: string,
  options: { runId: string; forceStaleLock?: boolean } = { runId: "" },
): MergeLockHandle {
  const path = lockPath(runDir);
  const record: MergeLockRecord = { pid: process.pid, trackId, acquiredAt: new Date().toISOString(), host: hostname() };
  const tryCreate = (): MergeLockHandle | null => {
    try {
      const fd = openSync(path, "wx");
      try {
        writeSync(fd, `${JSON.stringify(record, null, 2)}\n`);
      } finally {
        closeSync(fd);
      }
      return { path, record };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return null;
      throw error;
    }
  };
  const created = tryCreate();
  if (created !== null) return created;
  const existing = readLock(path);
  if (options.forceStaleLock !== true) {
    throw new RunError(
      "run.merge-lock-active",
      `Run '${options.runId}' holds an active merge lock: ${describeHolder(existing, path)}. Nothing was written.`,
      {
        run: options.runId,
        lock_path: path,
        holder: existing,
        recovery:
          `Wait for the holder to finish, or confirm it is stale and retry with \`mstar run land --run ${options.runId} ` +
          `--track ${trackId} --force-stale-lock\` (or \`mstar run archive --run ${options.runId} ... --force-stale-lock\`).`,
      },
    );
  }
  if (existing !== null && existing.host === hostname() && processAlive(existing.pid)) {
    throw new RunError(
      "run.merge-lock-live",
      `Run '${options.runId}' merge lock is still held by live process ${existing.pid} on ${existing.host}; ` +
        `refusing to force it. Nothing was written.`,
      {
        run: options.runId,
        lock_path: path,
        holder: existing,
        recovery:
          `Wait for pid ${existing.pid} to finish (or stop that process), then retry ` +
          `\`mstar run land --run ${options.runId} --track ${trackId} --force-stale-lock\`.`,
      },
    );
  }
  unlinkSync(path);
  const retried = tryCreate();
  if (retried === null) {
    throw new RunError(
      "run.merge-lock-active",
      `Another writer acquired the merge lock at ${path} while stale recovery ran. Nothing was written.`,
      {
        run: options.runId,
        lock_path: path,
        recovery: `Retry \`mstar run land --run ${options.runId} --track ${trackId} --force-stale-lock\` once the competing writer finishes.`,
      },
    );
  }
  return retried;
}

/** Release the lock this handle acquired; another writer's replacement is left intact. */
export function releaseMergeLock(handle: MergeLockHandle): void {
  if (!existsSync(handle.path)) return;
  const current = readLock(handle.path);
  if (current === null || current.acquiredAt !== handle.record.acquiredAt || current.pid !== handle.record.pid) return;
  unlinkSync(handle.path);
}

export type MergeLockState = Readonly<{ present: boolean; path: string; holder: MergeLockRecord | null; live: boolean }>;

/** Whether a merge lock file exists and names a live same-host holder. */
export function mergeLockState(runDir: string): MergeLockState {
  const path = lockPath(runDir);
  if (!existsSync(path)) return { present: false, path, holder: null, live: false };
  const holder = readLock(path);
  return {
    present: true,
    path,
    holder,
    live: holder !== null && holder.host === hostname() && processAlive(holder.pid),
  };
}

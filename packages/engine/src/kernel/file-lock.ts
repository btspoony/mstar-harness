import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";

export type FileLockOwner = Readonly<{ pid: number; host: string; startedAt: string; token: string }>;

export type FileLockSnapshot =
  | Readonly<{ kind: "owner"; owner: FileLockOwner; raw: string }>
  | Readonly<{ kind: "legacy-pid"; pid: number; raw: string }>
  | Readonly<{ kind: "unreadable"; raw: string; mtimeMs: number }>;

export type FileLockWait = Readonly<{ maxAttempts: number; minDelayMs: number; maxDelayMs: number }>;

export type FileLockOptions = Readonly<{
  createError?: (path: string, error: unknown) => Error;
  heldError: (path: string, owner: FileLockOwner | null) => Error;
  recoveryError: (path: string, holder: FileLockOwner | null) => Error;
  wait?: FileLockWait;
  isProcessAlive?: (pid: number) => boolean;
  readSnapshot?: (path: string) => FileLockSnapshot | null;
  writeOwnerFile?: (fd: number, bytes: Buffer) => number | void;
  host?: string;
}>;

const LOCK_RECOVERY_SUFFIX = ".recover";
const STALE_LOCK_MS = 30_000;
const STALE_LOCK_ATTEMPTS = 3;

function lockRecoveryPath(path: string): string {
  return `${path}${LOCK_RECOVERY_SUFFIX}`;
}

function parseOwner(raw: string): FileLockOwner | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const { pid, host, startedAt, token } = record;
  if (typeof pid !== "number" || !Number.isFinite(pid) || !Number.isInteger(pid) || pid < 1) return null;
  if (typeof host !== "string" || host === "" || typeof startedAt !== "string" || startedAt === "" || typeof token !== "string" || token === "") {
    return null;
  }
  return { pid, host, startedAt, token };
}

export function readFileLockSnapshot(path: string): FileLockSnapshot | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const owner = parseOwner(raw);
  if (owner !== null) return { kind: "owner", owner, raw };
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const pid = Number(trimmed);
    if (Number.isSafeInteger(pid) && pid > 0) return { kind: "legacy-pid", pid, raw };
  }
  try {
    return { kind: "unreadable", raw, mtimeMs: statSync(path).mtimeMs };
  } catch {
    return null;
  }
}

export function readFileLockOwner(path: string): FileLockOwner | null {
  const snapshot = readFileLockSnapshot(path);
  return snapshot?.kind === "owner" ? snapshot.owner : null;
}

function lockProcessIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

export function isFileLockSnapshotStale(
  snapshot: FileLockSnapshot,
  now = Date.now(),
  isProcessAlive: (pid: number) => boolean = lockProcessIsAlive,
  localHost = hostname(),
): boolean {
  if (snapshot.kind === "owner") {
    return snapshot.owner.host === localHost && !isProcessAlive(snapshot.owner.pid);
  }
  if (snapshot.kind === "legacy-pid") {
    return !isProcessAlive(snapshot.pid);
  }
  return now - snapshot.mtimeMs > STALE_LOCK_MS;
}

function sameFileLockSnapshot(current: FileLockSnapshot, observed: FileLockSnapshot): boolean {
  if (current.kind !== observed.kind) return false;
  if (current.kind === "owner" && observed.kind === "owner") return current.owner.token === observed.owner.token;
  if (current.kind === "legacy-pid" && observed.kind === "legacy-pid") {
    return current.pid === observed.pid && current.raw === observed.raw;
  }
  if (current.kind === "unreadable" && observed.kind === "unreadable") {
    return current.raw === observed.raw && current.mtimeMs === observed.mtimeMs;
  }
  return false;
}

function newOwner(tokenSuffix = "", host = hostname()): FileLockOwner {
  return {
    pid: process.pid,
    host,
    startedAt: new Date().toISOString(),
    token: `${tokenSuffix}${randomUUID()}`,
  };
}

export function releaseFileLock(path: string, token: string): void {
  try {
    const held = readFileLockOwner(path);
    if (held !== null && held.token === token) unlinkSync(path);
  } catch {
  }
}

/** see packages/engine/src/kernel/file-lock.ts - create the owner file exclusively, write every byte, and unlink it on any failure; false means the path already exists. */
function createOwnerFile(path: string, owner: FileLockOwner, options: FileLockOptions): boolean {
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
    if (code === "EEXIST") return false;
    throw options.createError?.(path, error) ?? error;
  }
  try {
    const bytes = Buffer.from(`${JSON.stringify(owner)}\n`, "utf8");
    const write = options.writeOwnerFile ?? ((handle: number, data: Buffer) => writeSync(handle, data));
    let offset = 0;
    while (offset < bytes.length) {
      const remaining = bytes.length - offset;
      const count = write(fd, bytes.subarray(offset));
      const chunk = count === undefined ? remaining : count;
      if (!Number.isInteger(chunk) || chunk <= 0 || chunk > remaining) throw new Error("short write");
      offset += chunk;
    }
    closeSync(fd);
    return true;
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
    }
    try {
      unlinkSync(path);
    } catch {
    }
    throw options.createError?.(path, error) ?? error;
  }
}

/** Recover an observed stale lock through the `${path}.recover` slot; returns false when another recoverer holds the slot. */
export function recoverStaleFileLock(path: string, observed: FileLockSnapshot, options: FileLockOptions): boolean {
  const recoveryPath = lockRecoveryPath(path);
  const recoveryOwner = newOwner("recover:", options.host);
  if (!createOwnerFile(recoveryPath, recoveryOwner, options)) return false;
  try {
    const current = readFileLockSnapshot(path);
    if (current === null) return true;
    if (!sameFileLockSnapshot(current, observed)) return true;
    unlinkSync(path);
    return true;
  } finally {
    releaseFileLock(recoveryPath, recoveryOwner.token);
  }
}

function acquireFileLock(path: string, options: FileLockOptions, owner: FileLockOwner): void {
  const wait = options.wait;
  const maxAttempts = wait ? wait.maxAttempts : STALE_LOCK_ATTEMPTS;
  const readSnapshot = options.readSnapshot ?? readFileLockSnapshot;
  const isProcessAlive = options.isProcessAlive ?? lockProcessIsAlive;
  const localHost = options.host ?? hostname();
  const pause = (): void => {
    if (!wait) return;
    const delayMs = wait.minDelayMs + Math.floor(Math.random() * (wait.maxDelayMs - wait.minDelayMs + 1));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
  };
  for (let attempt = 1; ; attempt++) {
    if (createOwnerFile(path, owner, options)) return;
    const held = readSnapshot(path);
    if (held === null) {
      if (!wait || attempt >= maxAttempts) throw options.heldError(path, null);
      pause();
      continue;
    }
    const stale = isFileLockSnapshotStale(held, Date.now(), isProcessAlive, localHost);
    const heldOwner = held.kind === "owner" ? held.owner : null;
    if (stale && attempt < maxAttempts) {
      if (!recoverStaleFileLock(path, held, options)) {
        throw options.recoveryError(lockRecoveryPath(path), readFileLockOwner(lockRecoveryPath(path)));
      }
      continue;
    }
    if (stale || !wait || attempt >= maxAttempts) throw options.heldError(path, heldOwner);
    pause();
  }
}

/** Exclusive file lock with owner token, stale detection and serialized recovery slot. */
export function withFileLockSync<T>(path: string, options: FileLockOptions, work: () => T): T {
  const owner = newOwner("", options.host);
  acquireFileLock(path, options, owner);
  try {
    return work();
  } finally {
    releaseFileLock(path, owner.token);
  }
}

/** Async counterpart sharing the same owner token and recovery protocol. */
export async function withFileLock<T>(path: string, options: FileLockOptions, work: () => Promise<T>): Promise<T> {
  const owner = newOwner("", options.host);
  acquireFileLock(path, options, owner);
  try {
    return await work();
  } finally {
    releaseFileLock(path, owner.token);
  }
}

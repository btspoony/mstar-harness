import { afterEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  StoreError,
  type FileLockOptions,
  readFileLockOwner,
  readFileLockSnapshot,
  recoverStaleFileLock,
  releaseFileLock,
  withCollaborationLockFile,
  withFileLockSync,
} from "../src/kernel/index.js";
import {
  VerificationError,
  withExclusiveFileLock,
} from "../src/domains/workflow/verification-shared.js";

const TEMP_DIRS: string[] = [];

function makeLockDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-file-lock-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

function ownerRecord(token: string, pid: number = process.pid, host: string = hostname()): string {
  return `${JSON.stringify({ pid, host, startedAt: "2026-01-01T00:00:00.000Z", token })}\n`;
}

const DEAD_PID = 424242;
const FILE_LOCK_MODULE = pathToFileURL(resolve(import.meta.dir, "../src/kernel/file-lock.ts")).href;

type RecovererOutcome = { result: boolean; code: number | null; stderr: string };

function readRecovererResult(resultPath: string): boolean {
  if (!existsSync(resultPath)) return false;
  const parsed: unknown = JSON.parse(readFileSync(resultPath, "utf8"));
  if (parsed === null || typeof parsed !== "object" || !("result" in parsed)) return false;
  return parsed.result === true;
}

function spawnRecoverer(
  lockPath: string,
  observed: unknown,
  resultPath: string,
): { child: ChildProcess; ready: Promise<void>; done: Promise<RecovererOutcome> } {
  const script = `
import { readFileSync, writeFileSync } from "node:fs";
import { recoverStaleFileLock } from ${JSON.stringify(FILE_LOCK_MODULE)};
const lockPath = ${JSON.stringify(lockPath)};
const observed = ${JSON.stringify(observed)};
const resultPath = ${JSON.stringify(resultPath)};
process.stdout.write("ready\\n");
readFileSync(0, "utf8");
const result = recoverStaleFileLock(lockPath, observed, {
  createError: (_path, error) => new Error(String(error)),
  heldError: () => new Error("held"),
  recoveryError: () => new Error("recovery"),
  isProcessAlive: (pid) => pid === process.pid,
});
writeFileSync(resultPath, JSON.stringify({ result }));
`;
  const child = spawn(process.execPath, ["-e", script], { stdio: ["pipe", "pipe", "pipe"] });
  const ready = Promise.withResolvers<void>();
  const done = Promise.withResolvers<RecovererOutcome>();
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk) => {
    stdout += String(chunk);
    if (stdout.includes("ready")) ready.resolve();
  });
  child.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });
  child.on("error", (error) => {
    ready.reject(error);
    done.resolve({ result: false, code: null, stderr: `${stderr}${String(error)}` });
  });
  child.on("close", (code) => {
    ready.reject(new Error(`recoverer exited before ready: ${stderr}`));
    done.resolve({ result: readRecovererResult(resultPath), code, stderr });
  });
  return { child, ready: ready.promise, done: done.promise };
}

function testOptions(overrides: Partial<FileLockOptions> = {}): FileLockOptions {
  return {
    createError: (path, error) => new Error(`create ${path}: ${String(error)}`),
    heldError: (path, owner) => new Error(`held ${path}: ${owner?.token ?? "legacy"}`),
    recoveryError: (path, holder) => new Error(`recovery ${path}: ${holder?.token ?? "unknown"}`),
    isProcessAlive: (pid) => pid === process.pid,
    ...overrides,
  };
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

describe("shared file-lock primitive", () => {
  test("concurrent stale recovery never deletes a replacement live lock", () => {
    const dir = makeLockDir("recover-race");
    const lockPath = join(dir, ".manifest.lock");
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
    const observed = readFileLockSnapshot(lockPath);
    expect(observed).not.toBeNull();
    expect(observed?.kind).toBe("owner");

    writeFileSync(lockPath, ownerRecord("live-token"), "utf8");
    expect(recoverStaleFileLock(lockPath, observed!, testOptions())).toBe(true);

    const current = readFileLockSnapshot(lockPath);
    expect(current?.kind).toBe("owner");
    expect(current?.kind === "owner" ? current.owner.token : null).toBe("live-token");
    expect(readFileSync(lockPath, "utf8")).toBe(ownerRecord("live-token"));
  });

  test("two recoverers sharing one stale snapshot: only the slot holder deletes it and a replacement live lock survives", () => {
    const dir = makeLockDir("recover-contention");
    const lockPath = join(dir, ".manifest.lock");
    const recoveryPath = `${lockPath}.recover`;
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
    const observed = readFileLockSnapshot(lockPath);
    expect(observed?.kind).toBe("owner");

    writeFileSync(recoveryPath, ownerRecord("recoverer-a"), "utf8");
    expect(recoverStaleFileLock(lockPath, observed!, testOptions())).toBe(false);
    expect(readFileLockOwner(lockPath)?.token).toBe("stale-token");
    expect(existsSync(recoveryPath)).toBe(true);

    releaseFileLock(recoveryPath, "recoverer-a");
    writeFileSync(lockPath, ownerRecord("live-token"), "utf8");
    expect(recoverStaleFileLock(lockPath, observed!, testOptions())).toBe(true);
    expect(readFileLockOwner(lockPath)?.token).toBe("live-token");
  });

  // see packages/engine/test/file-lock.test.ts - deterministic busy-slot and token-recheck tests prove recovery contention; this child-process race is a supplemental smoke test.
  test("supplemental smoke: two concurrent recoverers behind a barrier recover the stale lock once and never delete a replacement live lock", async () => {
    for (let round = 0; round < 3; round += 1) {
      const dir = makeLockDir(`recover-race-${round}`);
      const lockPath = join(dir, ".manifest.lock");
      const recoveryPath = `${lockPath}.recover`;
      writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
      const observed = readFileLockSnapshot(lockPath);
      expect(observed?.kind).toBe("owner");

      const resultPaths = [join(dir, "result-a"), join(dir, "result-b")];
      const recoverers = resultPaths.map((resultPath) => spawnRecoverer(lockPath, observed, resultPath));
      await Promise.all(recoverers.map((recoverer) => recoverer.ready));
      for (const recoverer of recoverers) recoverer.child.stdin?.end("go\n");

      const outcomes = await Promise.all(recoverers.map((recoverer) => recoverer.done));
      for (const outcome of outcomes) expect({ code: outcome.code, stderr: outcome.stderr }).toEqual({ code: 0, stderr: "" });
      expect(outcomes.some((outcome) => outcome.result)).toBe(true);
      expect(existsSync(lockPath)).toBe(false);
      expect(existsSync(recoveryPath)).toBe(false);

      writeFileSync(lockPath, ownerRecord("live-token"), "utf8");
      expect(recoverStaleFileLock(lockPath, observed!, testOptions())).toBe(true);
      expect(readFileLockOwner(lockPath)?.token).toBe("live-token");
      expect(readFileSync(lockPath, "utf8")).toBe(ownerRecord("live-token"));
    }
  }, 20_000);

  test("a busy recovery slot preserves the stale lock and reports a recovery error", () => {
    const dir = makeLockDir("recover-slot");
    const lockPath = join(dir, "held.lock");
    const recoveryPath = `${lockPath}.recover`;
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
    writeFileSync(recoveryPath, ownerRecord("recoverer-token"), "utf8");

    expect(() => withFileLockSync(lockPath, testOptions(), () => "never")).toThrow(
      `recovery ${recoveryPath}: recoverer-token`,
    );
    expect(existsSync(lockPath)).toBe(true);
    expect(existsSync(recoveryPath)).toBe(true);
  });

  test("bounded wait retries when a lock disappears before its snapshot can be read", () => {
    const dir = makeLockDir("wait-vanish");
    const lockPath = join(dir, ".manifest.lock");
    writeFileSync(lockPath, ownerRecord("vanished-token"), "utf8");
    let vanished = false;
    const result = withFileLockSync(
      lockPath,
      testOptions({
        wait: { maxAttempts: 3, minDelayMs: 1, maxDelayMs: 1 },
        readSnapshot: (path) => {
          if (!vanished) {
            vanished = true;
            rmSync(path, { force: true });
            return null;
          }
          return readFileLockSnapshot(path);
        },
      }),
      () => "acquired",
    );
    expect(result).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("bounded wait reports the held error after maxAttempts when the lock stays unreadable", () => {
    const dir = makeLockDir("wait-unreadable");
    const lockPath = join(dir, ".manifest.lock");
    mkdirSync(lockPath);
    expect(() =>
      withFileLockSync(lockPath, testOptions({ wait: { maxAttempts: 2, minDelayMs: 1, maxDelayMs: 1 } }), () => "never"),
    ).toThrow(`held ${lockPath}: legacy`);
    rmdirSync(lockPath);
  });

  test("without wait an unreadable lock refuses immediately", () => {
    const dir = makeLockDir("nowait-unreadable");
    const lockPath = join(dir, ".manifest.lock");
    mkdirSync(lockPath);
    expect(() => withFileLockSync(lockPath, testOptions(), () => "never")).toThrow(`held ${lockPath}: legacy`);
    rmdirSync(lockPath);
  });

  test("acquires, reads and releases a lock with a non-ASCII owner hostname", () => {
    const dir = makeLockDir("non-ascii-host");
    const lockPath = join(dir, ".manifest.lock");
    const host = "hôte-测试.local";
    let token = "";
    const result = withFileLockSync(lockPath, testOptions({ host }), () => {
      const owner = readFileLockOwner(lockPath);
      expect(owner?.host).toBe(host);
      token = owner?.token ?? "";
      return "acquired";
    });

    expect(result).toBe("acquired");
    expect(token).not.toBe("");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("a custom host option treats same-host dead owners as local and stale", () => {
    const dir = makeLockDir("custom-host");
    const lockPath = join(dir, ".manifest.lock");
    const host = "custom-build-host";
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID, host), "utf8");

    const result = withFileLockSync(lockPath, testOptions({ host }), () => {
      expect(readFileLockOwner(lockPath)?.host).toBe(host);
      return "acquired";
    });
    expect(result).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);

    writeFileSync(lockPath, ownerRecord("foreign-token", DEAD_PID, "other-host"), "utf8");
    expect(() => withFileLockSync(lockPath, testOptions({ host }), () => "never")).toThrow(
      `held ${lockPath}: foreign-token`,
    );
    expect(readFileLockOwner(lockPath)?.token).toBe("foreign-token");

    rmSync(lockPath, { force: true });
    writeFileSync(lockPath, ownerRecord("default-stale-token", DEAD_PID), "utf8");
    expect(withFileLockSync(lockPath, testOptions(), () => "acquired")).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("a short owner write fails without leaving a malformed lock file", () => {
    const dir = makeLockDir("short-write");
    const lockPath = join(dir, ".manifest.lock");
    let caught: unknown;
    try {
      withFileLockSync(
        lockPath,
        testOptions({
          createError: (_path, error) => new Error(`create: ${(error as Error).message}`),
          writeOwnerFile: (fd, bytes) => {
            writeSync(fd, bytes, 0, 4);
            return 0;
          },
        }),
        () => "never",
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("create: short write");
    expect(existsSync(lockPath)).toBe(false);
    expect(withFileLockSync(lockPath, testOptions(), () => "acquired")).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("a failed recovery owner write removes the recovery slot and preserves the stale lock", () => {
    const dir = makeLockDir("recover-write-fail");
    const lockPath = join(dir, ".manifest.lock");
    const recoveryPath = `${lockPath}.recover`;
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
    let caught: unknown;
    try {
      withFileLockSync(
        lockPath,
        testOptions({
          createError: (_path, error) => new Error(`create: ${(error as Error).message}`),
          writeOwnerFile: (fd, bytes) => {
            writeSync(fd, bytes, 0, 4);
            throw new Error("recovery disk full");
          },
        }),
        () => "never",
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("create: recovery disk full");
    expect(existsSync(recoveryPath)).toBe(false);
    expect(existsSync(lockPath)).toBe(true);
    expect(withFileLockSync(lockPath, testOptions(), () => "acquired")).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(recoveryPath)).toBe(false);
  });

  test("a failed owner write removes the lock file created by this attempt", () => {
    const dir = makeLockDir("write-fail");
    const lockPath = join(dir, ".manifest.lock");
    let caught: unknown;
    try {
      withFileLockSync(
        lockPath,
        testOptions({
          createError: (_path, error) => new Error(`create: ${(error as Error).message}`),
          writeOwnerFile: (fd) => {
            writeFileSync(fd, "partial");
            throw new Error("disk full");
          },
        }),
        () => "never",
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("create: disk full");
    expect(existsSync(lockPath)).toBe(false);
    expect(withFileLockSync(lockPath, testOptions(), () => "acquired")).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("non-owner release does not delete another owner's lock", () => {
    const dir = makeLockDir("release");
    const lockPath = join(dir, "owner.lock");
    writeFileSync(lockPath, ownerRecord("owner-a"), "utf8");

    releaseFileLock(lockPath, "other-owner");
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileLockOwner(lockPath)?.token).toBe("owner-a");

    releaseFileLock(lockPath, "owner-a");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("legacy PID-only dead lock older than the stale threshold is cleaned", () => {
    const dir = makeLockDir("legacy");
    const lockPath = join(dir, ".locked-paths.lock");
    writeFileSync(lockPath, `${DEAD_PID}\n`, "utf8");
    const oldTime = new Date(Date.now() - 60_000);
    utimesSync(lockPath, oldTime, oldTime);

    const result = withFileLockSync(lockPath, testOptions(), () => {
      expect(readFileLockOwner(lockPath)?.pid).toBe(process.pid);
      return "acquired";
    });

    expect(result).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);
  });
});

describe("lock consumers", () => {
  test("withExclusiveFileLock conflict throws verify.manifest-conflict", () => {
    const dir = makeLockDir("verification");
    const lockPath = join(dir, ".manifest.lock");
    writeFileSync(lockPath, ownerRecord("held-token"), "utf8");
    let ran = false;

    let caught: unknown;
    try {
      withExclusiveFileLock(lockPath, "Verification manifest is locked.", { manifest_path: join(dir, "manifest.json") }, () => {
        ran = true;
        return "never";
      });
    } catch (error) {
      caught = error;
    }

    expect(ran).toBe(false);
    expect(caught).toBeInstanceOf(VerificationError);
    const conflict = caught as VerificationError;
    expect(conflict.code).toBe("verify.manifest-conflict");
    expect(conflict.message).toBe("Verification manifest is locked.");
    expect(conflict.details).toEqual({ lock_path: lockPath, manifest_path: join(dir, "manifest.json") });
    expect(readFileLockOwner(lockPath)?.token).toBe("held-token");
  });

  test("withExclusiveFileLock stale lock with busy recovery slot reports recovery guidance", () => {
    const dir = makeLockDir("verification-recovery");
    const lockPath = join(dir, ".manifest.lock");
    const recoveryPath = `${lockPath}.recover`;
    const manifestPath = join(dir, "manifest.json");
    writeFileSync(lockPath, ownerRecord("stale-token", DEAD_PID), "utf8");
    writeFileSync(recoveryPath, ownerRecord("recovery-token"), "utf8");
    let ran = false;

    let caught: unknown;
    try {
      withExclusiveFileLock(lockPath, "Verification manifest is locked.", { manifest_path: manifestPath }, () => {
        ran = true;
        return "never";
      });
    } catch (error) {
      caught = error;
    }

    expect(ran).toBe(false);
    expect(caught).toBeInstanceOf(VerificationError);
    const conflict = caught as VerificationError;
    expect(conflict.code).toBe("verify.manifest-conflict");
    expect(conflict.message).toContain(".recover");
    expect(conflict.message).toContain(recoveryPath);
    expect(conflict.message).toContain("mstar verify");
    expect(conflict.message).toContain("remove the recovery slot");
    expect(conflict.message).toContain("retry");
    expect(conflict.details).toEqual({ lock_path: lockPath, recovery_path: recoveryPath, manifest_path: manifestPath });
    expect(readFileLockOwner(lockPath)?.token).toBe("stale-token");
    expect(readFileLockOwner(recoveryPath)?.token).toBe("recovery-token");
  });

  test("withCollaborationLockFile conflict throws collaboration.cutover-conflict", async () => {
    const dir = makeLockDir("collaboration");
    const lockPath = join(dir, "collaboration-cache-replace.lock");
    writeFileSync(lockPath, ownerRecord("held-token"), "utf8");
    let ran = false;

    let caught: unknown;
    try {
      await withCollaborationLockFile(lockPath, "remote cache replacement", async () => {
        ran = true;
        return "never";
      });
    } catch (error) {
      caught = error;
    }

    expect(ran).toBe(false);
    expect(caught).toBeInstanceOf(StoreError);
    expect((caught as StoreError).code).toBe("collaboration.cutover-conflict");
    expect((caught as StoreError).message).toContain(lockPath);
    expect((caught as StoreError).message).toContain("Nothing was inspected, claimed, fenced or published.");
    expect(readFileLockOwner(lockPath)?.token).toBe("held-token");
  });
});

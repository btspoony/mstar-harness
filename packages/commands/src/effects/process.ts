import { constants } from "node:os";
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
export type ProcessRequest = {
  argv: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  stdin?: string;
  stdinMode?: "inherit" | "ignore";
  signal: AbortSignal;
  processGroup?: boolean;
  maxTailBytes?: number;
};
/** `timeout` is set only by a supervisor that enforced a cap or wall-clock limit; this spawner enforces neither, so a signal it returns is never a timeout. */
export type ProcessResult = { exitCode: number | null; signal: string | null; stdout: string; stderr: string; timeout?: { observed: string } };

const PROCESS_GROUP_KILL_GRACE_MS = 300;

/** Fixed-cap byte buffer that retains only the trailing `maxBytes` of streamed output. */
export class RollingTailBuffer {
  private chunks: Buffer[] = [];
  private totalBytes = 0;

  constructor(private readonly maxBytes: number) {}

  push(chunk: Buffer): void {
    if (chunk.length === 0 || this.maxBytes <= 0) return;
    if (chunk.length >= this.maxBytes) {
      this.chunks = [Buffer.from(chunk.subarray(chunk.length - this.maxBytes))];
      this.totalBytes = this.maxBytes;
      return;
    }
    this.chunks.push(Buffer.from(chunk));
    this.totalBytes += chunk.length;
    while (this.totalBytes > this.maxBytes) {
      const overflow = this.totalBytes - this.maxBytes;
      const head = this.chunks[0]!;
      if (head.length <= overflow) {
        this.chunks.shift();
        this.totalBytes -= head.length;
      } else {
        this.chunks[0] = head.subarray(overflow);
        this.totalBytes -= overflow;
        break;
      }
    }
  }

  toUtf8(): string {
    if (this.chunks.length === 0) return "";
    return Buffer.concat(this.chunks, this.totalBytes).toString("utf8");
  }
}

/** Signal a spawned child's POSIX process group, falling back to direct child kill. */
export function signalProcessGroup(child: ChildProcess, sig: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, sig);
      return;
    } catch {
      void 0;
    }
  }
  try {
    child.kill(sig);
  } catch {
    void 0;
  }
}

function computedExitCode(exitCode: number | null, signal: string | null): number {
  if (exitCode !== null) return exitCode;
  if (signal !== null) return 128 + ((constants.signals as Record<string, number>)[signal] ?? 0);
  return 1;
}

/**
 * Classify a spawn failure. Runtime ENOENT messages differ per platform/Bun
 * build (thrown synchronously or delivered on the error event), so both are
 * normalized to one deterministic string.
 *
 * why: the spawn error names argv[0] even when the working directory is what
 * vanished, so the error itself cannot tell the two apart. Probe the directory
 * instead — otherwise a stale workspace is reported as a missing binary and the
 * suggested repair (install the tool) cannot succeed.
 */
export function spawnFailure(error: unknown, request: Pick<ProcessRequest, "argv" | "cwd">): Error {
  if (error !== null && typeof error === "object" && (error as NodeJS.ErrnoException).code === "ENOENT") {
    if (!existsSync(request.cwd)) {
      return Object.assign(new Error(`working directory not found: ${request.cwd}`), { code: "process.cwd-not-found", exitCode: 1, details: { cwd: request.cwd } });
    }
    const executable = request.argv[0]!;
    return Object.assign(new Error(`executable not found in $PATH: ${executable}`), { code: "process.not-found", exitCode: 127, executable });
  }
  return error as Error;
}

/** Run one admitted argv vector without shell interpretation or protocol-fd inheritance. */
export function spawnProcess(request: ProcessRequest): Promise<ProcessResult> {
  if (request.signal.aborted) {
    return Promise.reject(Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" }));
  }
  if (request.argv.length === 0) {
    return Promise.reject(new TypeError("process argv must include an executable"));
  }
  const useProcessGroup = request.processGroup === true;
  const maxTailBytes = request.maxTailBytes !== undefined && request.maxTailBytes > 0 ? request.maxTailBytes : undefined;
  const { promise, resolve, reject } = Promise.withResolvers<ProcessResult>();
  let child: ChildProcess | undefined;
  let settled = false;
  let aborted = false;
  let lastSignal: string | null = null;
  let abortTimer: NodeJS.Timeout | undefined;
  let resolveTimer: NodeJS.Timeout | undefined;
  const stdoutTail = maxTailBytes !== undefined ? new RollingTailBuffer(maxTailBytes) : undefined;
  const stderrTail = maxTailBytes !== undefined ? new RollingTailBuffer(maxTailBytes) : undefined;
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const readStdout = () => (stdoutTail !== undefined ? stdoutTail.toUtf8() : Buffer.concat(stdout).toString("utf8"));
  const readStderr = () => (stderrTail !== undefined ? stderrTail.toUtf8() : Buffer.concat(stderr).toString("utf8"));
  const destroyStreams = () => {
    child?.stdout?.destroy();
    child?.stderr?.destroy();
  };
  const cleanup = () => {
    request.signal.removeEventListener("abort", abort);
    if (abortTimer !== undefined) clearTimeout(abortTimer);
    if (resolveTimer !== undefined) clearTimeout(resolveTimer);
  };
  const finish = (result: ProcessResult) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolve(result);
  };
  const abort = () => {
    if (settled) return;
    aborted = true;
    if (child === undefined || child.pid === undefined) return;
    if (useProcessGroup) {
      signalProcessGroup(child, "SIGTERM");
      if (abortTimer === undefined) {
        abortTimer = setTimeout(() => {
          if (child !== undefined) signalProcessGroup(child, "SIGKILL");
          destroyStreams();
        }, PROCESS_GROUP_KILL_GRACE_MS);
        abortTimer.unref();
      }
      if (resolveTimer === undefined) {
        // see packages/commands/src/families/verify.ts
        // why: a grandchild inheriting pipe fds can keep `close` from firing after SIGTERM/SIGKILL, so force-settle once grace expires.
        resolveTimer = setTimeout(() => {
          destroyStreams();
          const resolvedSignal = lastSignal ?? "SIGKILL";
          finish({
            exitCode: computedExitCode(null, resolvedSignal),
            signal: resolvedSignal,
            stdout: readStdout(),
            stderr: readStderr(),
          });
        }, PROCESS_GROUP_KILL_GRACE_MS * 2 + 100);
        resolveTimer.unref();
      }
      return;
    }
    child.kill("SIGTERM");
    abortTimer = setTimeout(() => child?.kill("SIGKILL"), 2000);
    abortTimer.unref();
  };
  request.signal.addEventListener("abort", abort, { once: true });
  try {
    child = nodeSpawn(request.argv[0]!, request.argv.slice(1), {
      cwd: request.cwd,
      env: { ...request.env },
      shell: false,
      ...(useProcessGroup && process.platform !== "win32" ? { detached: true } : {}),
      stdio: [request.stdin !== undefined ? "pipe" : request.stdinMode === "ignore" ? "ignore" : "inherit", "pipe", "pipe"],
    });
  } catch (error) {
    cleanup();
    reject(spawnFailure(error, request));
    return promise;
  }
  child.stdout?.on("data", (chunk: Buffer) => {
    if (stdoutTail !== undefined) stdoutTail.push(chunk);
    else stdout.push(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderrTail !== undefined) stderrTail.push(chunk);
    else stderr.push(chunk);
  });
  child.once("error", (error) => {
    if (settled) return;
    cleanup();
    settled = true;
    reject(spawnFailure(error, request));
  });
  if (useProcessGroup) {
    child.once("exit", (exitCode, signal) => {
      if (signal !== null) lastSignal = signal;
      if (aborted) {
        signalProcessGroup(child!, "SIGKILL");
        destroyStreams();
        finish({
          exitCode: computedExitCode(exitCode, lastSignal),
          signal: lastSignal,
          stdout: readStdout(),
          stderr: readStderr(),
        });
      }
    });
  }
  child.once("close", (exitCode, signal) => {
    const resolvedSignal = signal ?? lastSignal;
    finish({
      exitCode: computedExitCode(exitCode, resolvedSignal),
      signal: resolvedSignal,
      stdout: readStdout(),
      stderr: readStderr(),
    });
  });
  if (request.signal.aborted) abort();
  // A child that exits before draining stdin makes this write fail with EPIPE;
  // that race is expected, so the stream error must not reach the process-level handler.
  // see packages/commands/test/process.test.ts
  child.stdin?.on("error", () => {});
  if (request.stdin !== undefined) child.stdin?.end(request.stdin);
  return promise;
}

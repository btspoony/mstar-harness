// see scripts/build-zcode-hooks.ts

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { emitHookStatus } from "./rex-status.mjs";

const AUTONOMOUS_MARKER_FILE = ".mstar-autonomous-stop";
const COUNTER_DIR_NAME =
  typeof process.getuid === "function" ? `mstar-verify-stop-${process.getuid()}` : "mstar-verify-stop";
const GIT_TOPLEVEL_TIMEOUT_MS = 2000;
const CHECK_TIMEOUT_MS = 115000;
const CHECK_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_TRIES = 3;
const MAX_STDERR_LINES = 80;
const MAX_STDERR_BYTES = 8000;

function readStdinJson(): Record<string, unknown> {
  try {
    const raw = readFileSync(0, "utf8");
    if (!raw.trim()) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_INDEX_FILE;
  return env;
}

function resolveGitToplevel(cwd: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: GIT_TOPLEVEL_TIMEOUT_MS,
    }).trim();
    if (out !== "") return resolve(out);
  } catch {
    return null;
  }
  return null;
}

function canonicalizePath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function displaySafe(text: string): string {
  return text.replace(/[\x00-\x1f\x7f]/g, (ch) => `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

function counterDirPath(): string {
  return join(tmpdir(), COUNTER_DIR_NAME);
}

function counterPathFor(canonicalRoot: string, sessionId: string): string {
  const digest = createHash("sha256").update(`${canonicalRoot}\0${sessionId}`).digest("hex").slice(0, 16);
  return join(counterDirPath(), `${digest}.json`);
}

function readTries(counterPath: string): number {
  try {
    const parsed: unknown = JSON.parse(readFileSync(counterPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return 0;
    const tries = (parsed as Record<string, unknown>).tries;
    return typeof tries === "number" && Number.isInteger(tries) && tries >= 0 ? tries : 0;
  } catch {
    return 0;
  }
}

function writeTries(counterPath: string, tries: number): void {
  mkdirSync(counterDirPath(), { recursive: true, mode: 0o700 });
  writeFileSync(counterPath, JSON.stringify({ tries, updatedAt: new Date().toISOString() }), "utf8");
}

function clearCounter(counterPath: string): void {
  try {
    rmSync(counterPath, { force: true });
  } catch {
    return;
  }
}

function combineCheckOutput(
  stdout: string | null | undefined,
  stderr: string | null | undefined,
  error: Error | undefined,
  signal: NodeJS.Signals | null,
): string {
  const out = typeof stdout === "string" ? stdout : "";
  const err = typeof stderr === "string" ? stderr : "";
  let combined = "";
  if (out !== "" && err !== "") {
    combined = out.endsWith("\n") ? `${out}${err}` : `${out}\n${err}`;
  } else {
    combined = out !== "" ? out : err;
  }
  if (combined.trim() === "") {
    if (error) return error.message;
    if (signal !== null) return `scripts/check.sh terminated by signal ${signal}`;
  }
  return combined;
}

function sliceUtf8Tail(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) {
    start++;
  }
  return buf.subarray(start).toString("utf8");
}

function formatFailureStderr(tries: number, exitDetail: string, combined: string): string {
  const safeDetail = displaySafe(exitDetail).slice(0, 200);
  const header =
    `[Morning Star verify-stop] scripts/check.sh failed (attempt ${tries}/${MAX_TRIES}, ${safeDetail}). ` +
    "Fix the failures below and re-verify (opt out: MSTAR_AUTONOMOUS_STOP=0).\n";
  const normalized = combined.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n+$/, "");
  if (normalized === "") return header;

  const headerBytes = Buffer.byteLength(header, "utf8");
  const fullBody = `${normalized}\n`;
  const allLines = normalized.split("\n");
  const maxUnmarkedLines = MAX_STDERR_LINES - 1;
  if (allLines.length <= maxUnmarkedLines && headerBytes + Buffer.byteLength(fullBody, "utf8") <= MAX_STDERR_BYTES) {
    return `${header}${fullBody}`;
  }

  const truncationNotice = "... (output truncated to tail)\n";
  const noticeBytes = Buffer.byteLength(truncationNotice, "utf8");
  const maxMarkedLines = MAX_STDERR_LINES - 2;
  let tailText = `${allLines.slice(-maxMarkedLines).join("\n")}\n`;
  const maxTailBytes = MAX_STDERR_BYTES - headerBytes - noticeBytes;
  if (Buffer.byteLength(tailText, "utf8") > maxTailBytes) {
    tailText = sliceUtf8Tail(tailText, maxTailBytes);
  }
  return `${header}${truncationNotice}${tailText}`;
}

const input = readStdinJson();
try {
  const rawAutonomousEnv = (process.env.MSTAR_AUTONOMOUS_STOP ?? "").trim().toLowerCase();
  if (rawAutonomousEnv === "0" || rawAutonomousEnv === "off") process.exit(0);

  const cwd = typeof input.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : process.cwd();
  const checkoutRoot = resolveGitToplevel(cwd) ?? resolve(cwd);

  const isAutonomous =
    process.env.CLAUDE_CODE_REMOTE === "true" ||
    rawAutonomousEnv === "1" ||
    isRegularFile(join(checkoutRoot, AUTONOMOUS_MARKER_FILE));
  if (!isAutonomous) process.exit(0);

  const checkScript = join(checkoutRoot, "scripts", "check.sh");
  if (!isRegularFile(checkScript)) process.exit(0);

  const sessionId = typeof input.session_id === "string" ? input.session_id : "";
  const canonicalRoot = canonicalizePath(checkoutRoot);
  const counterPath = counterPathFor(canonicalRoot, sessionId);

  const checkEnv = cleanGitEnv();
  checkEnv.MSTAR_STOP_HOOK = "1";
  emitHookStatus({ state: "working" });
  const result = spawnSync("bash", [checkScript], {
    cwd: checkoutRoot,
    encoding: "utf8",
    timeout: CHECK_TIMEOUT_MS,
    maxBuffer: CHECK_MAX_BUFFER_BYTES,
    env: checkEnv,
  });

  if (result.status === 0 && !result.error) {
    clearCounter(counterPath);
    emitHookStatus({ state: "done" });
    process.exit(0);
  }

  const nextTries = readTries(counterPath) + 1;
  if (nextTries > MAX_TRIES) {
    clearCounter(counterPath);
    const systemMessage =
      `[Morning Star verify-stop] Circuit breaker tripped after ${MAX_TRIES} failed attempts of scripts/check.sh in ${displaySafe(checkoutRoot)}. ` +
      "Stop allowed; report Blocked with the last failure output (opt out: MSTAR_AUTONOMOUS_STOP=0).";
    emitHookStatus({ state: "blocked" });
    writeSync(1, `${JSON.stringify({ systemMessage })}\n`);
    process.exit(0);
  }

  writeTries(counterPath, nextTries);
  const exitDetail =
    result.status !== null
      ? `exit ${result.status}`
      : result.signal !== null
        ? `signal ${result.signal}`
        : result.error
          ? `error ${result.error.message}`
          : "exit unknown";
  const combined = combineCheckOutput(result.stdout, result.stderr, result.error, result.signal);
  emitHookStatus({ state: "blocked" });
  writeSync(2, formatFailureStderr(nextTries, exitDetail, combined));
  process.exit(2);
} catch {
  process.exit(0);
}
process.exit(0);

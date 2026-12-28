import { spawn, type ChildProcess } from "node:child_process";

// A platform opener that never emits `spawn` or `error` would pend the caller
// forever, so the wait for its start is bounded.
// see packages/cli/test/mcp-effects.test.ts
const OPENER_TIMEOUT_MS = 5_000;

export interface BrowserOpenPlan {
  command: string;
  args: string[];
}

function openerError(message: string): Error {
  return Object.assign(new Error(`cannot open browser: ${message}`), { code: "capability.browser.unavailable" });
}

/**
 * Validate the URL and choose a non-shell opener invocation. On Windows
 * `cmd /c start` splits the URL at `&`, so the URL is passed as one argv entry
 * straight to the protocol handler; no shell parses it on any platform.
 */
export function planBrowserOpen(url: string, platform: NodeJS.Platform): BrowserOpenPlan {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw openerError(`malformed URL (${JSON.stringify(url)}); expected an absolute http: or https: URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw openerError(`unsupported URL protocol ${parsed.protocol} (${JSON.stringify(url)}); only http: and https: are allowed`);
  }
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  return { command: "xdg-open", args: [url] };
}

export function openBrowserBounded(url: string, signal?: AbortSignal): Promise<void> {
  let plan: BrowserOpenPlan;
  try {
    plan = planBrowserOpen(url, process.platform);
  } catch (error) {
    return Promise.reject(error);
  }
  return startBounded(plan.command, () => spawn(plan.command, plan.args, { stdio: "ignore", shell: false }), signal, OPENER_TIMEOUT_MS);
}

/**
 * Resolve once the opener starts. A missing opener, a stalled start, and an
 * aborted request all stop the wait instead of leaving it pending.
 */
export function startBounded(
  command: string,
  spawnChild: () => ChildProcess,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<void> {
  const unavailable = (detail: string) => Object.assign(
    new Error(`no platform opener (${command}) available: ${detail}`),
    { code: "capability.browser.unavailable" },
  );
  const cancelled = () => Object.assign(new Error("browser opener cancelled"), { code: "command.cancelled" });
  if (signal?.aborted) return Promise.reject(cancelled());
  return new Promise<void>((resolve, reject) => {
    let child: ChildProcess | undefined;
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error === undefined) {
        resolve();
        return;
      }
      child?.kill();
      reject(error);
    };
    const onAbort = () => finish(cancelled());
    timer = setTimeout(() => finish(unavailable(`did not start within ${timeoutMs}ms`)), timeoutMs);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      child = spawnChild();
    } catch (error) {
      finish(unavailable(error instanceof Error ? error.message : String(error)));
      return;
    }
    child.once("spawn", () => finish());
    child.once("error", (error: NodeJS.ErrnoException) => finish(unavailable(error.message)));
  });
}

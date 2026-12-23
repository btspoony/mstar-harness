import { expect, test } from "bun:test";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";

type PipedChild = ChildProcessByStdio<null, Readable, Readable>;

const CLI_ROOT = resolve(import.meta.dir, "..");
const BUNDLE = join(CLI_ROOT, "dist", "mstar-harness.js");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";

function viewServeUrl(child: PipedChild): Promise<string> {
  return new Promise((resolveUrl, reject) => {
    let buffer = "";
    let output = "";
    const timer = setTimeout(() => reject(new Error(`view serve startup timed out; output: ${output}`)), 10_000);
    const finish = (error: Error | null, url?: string) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolveUrl(url!);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        try {
          const envelope = JSON.parse(line) as { command?: string; status?: string; message?: string; data?: { url?: string } };
          if (envelope.command !== "view.serve") continue;
          if (envelope.status !== "ok" || typeof envelope.data?.url !== "string") {
            finish(new Error(`view serve failed: ${envelope.message ?? "no URL returned"}`));
            return;
          }
          finish(null, envelope.data.url);
          return;
        } catch {
          output += `${line}\n`;
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.once("error", (error) => finish(error));
    child.once("exit", (code) => finish(new Error(`view serve exited early (${code}); output: ${output}`)));
  });
}

function waitForExit(child: PipedChild): Promise<string> {
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => resolveExit("timeout"), 10_000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code === null ? "signal" : String(code));
    });
  });
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = connect({ host: "127.0.0.1", port });
    const done = (open: boolean) => {
      socket.destroy();
      resolvePort(open);
    };
    socket.setTimeout(2_000, () => done(true));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

test.skipIf(process.platform === "win32")(
  "SIGINT stops built view serve with exit code 130 and closes the port",
  async () => {
    expect(existsSync(BUNDLE)).toBe(true);
    const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-signal-")));
    const harness = join(base, ".mstar");
    for (const dir of ["notes", "iterations", "evidence"]) mkdirSync(join(harness, dir), { recursive: true });
    const child = spawn(
      NODE_BIN,
      [BUNDLE, "view", "serve", "--harness", harness, "--bind", "127.0.0.1", "--port", "0", "--lang", "en"],
      { cwd: base, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"] },
    );
    try {
      const url = await viewServeUrl(child);
      const port = Number(new URL(url).port);
      expect(port).toBeGreaterThan(0);
      expect(await portOpen(port)).toBe(true);

      child.kill("SIGINT");
      expect(await waitForExit(child)).toBe("130");
      expect(await portOpen(port)).toBe(false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      rmSync(base, { recursive: true, force: true });
    }
  },
  { timeout: 30_000 },
);

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpEffects } from "../src/mcp/effects.js";

function createTempHarnessRoot(): { root: string; harnessDir: string } {
  const root = mkdtempSync(join(tmpdir(), "mstar-mcp-view-effects-"));
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "notes"), { recursive: true });
  mkdirSync(join(harnessDir, "iterations"), { recursive: true });
  mkdirSync(join(harnessDir, "evidence"), { recursive: true });
  return { root, harnessDir };
}

type TcpProbeResult = "closed" | "open" | "timeout" | string;

function probeTcpClosed(port: number, timeoutMs = 2_000): Promise<TcpProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = createConnection({ host: "127.0.0.1", port });
    const done = (result: TcpProbeResult) => {
      if (settled) return;
      settled = true;
      socket.setTimeout(0);
      socket.off("connect", onConnect);
      socket.off("timeout", onTimeout);
      socket.destroy();
      resolve(result);
    };
    const onConnect = () => done("open");
    const onTimeout = () => done("timeout");
    const onError = (error: NodeJS.ErrnoException) => {
      done(error.code === "ECONNREFUSED" ? "closed" : (error.code ?? error.message));
    };
    socket.setTimeout(timeoutMs, onTimeout);
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

describe("createMcpEffects.startView", () => {
  test("starts a real loopback view server, serves authenticated HTML, and registers a closable connection-scoped handle", async () => {
    const { root, harnessDir } = createTempHarnessRoot();
    const services: Array<{ close(): Promise<void> }> = [];
    let activeHandle: { close(): Promise<void> } | undefined;
    let closed = false;
    try {
      const effects = createMcpEffects(services);
      const handle = await effects.startView({
        harnessDir,
        port: 0,
        bind: "127.0.0.1",
        lang: "en",
      });
      activeHandle = handle;

      expect(Number.isInteger(handle.port)).toBe(true);
      expect(handle.port).toBeGreaterThan(0);
      expect(typeof handle.close).toBe("function");

      const initialUrl = new URL(handle.url);
      expect(initialUrl.protocol).toBe("http:");
      expect(initialUrl.hostname).toBe("127.0.0.1");
      expect(Number(initialUrl.port)).toBe(handle.port);
      expect(initialUrl.searchParams.has("token")).toBe(true);

      expect(services).toHaveLength(1);

      const authResponse = await fetch(handle.url, { redirect: "manual" });
      expect(authResponse.status).toBe(302);
      const location = authResponse.headers.get("location");
      expect(location).toBeTruthy();
      const setCookie = authResponse.headers.get("set-cookie");
      expect(setCookie).toBeTruthy();
      const cookiePair = setCookie!.split(";")[0]!;
      expect(cookiePair.length).toBeGreaterThan(0);

      const pageUrl = new URL(location!, handle.url);
      expect(pageUrl.searchParams.has("token")).toBe(false);

      const pageResponse = await fetch(pageUrl, {
        headers: { cookie: cookiePair },
        redirect: "manual",
      });
      expect(pageResponse.status).toBe(200);
      expect(pageResponse.headers.get("content-type")).toContain("text/html");
      const html = await pageResponse.text();
      expect(html.toLowerCase()).toContain("<!doctype html");
      expect(html).toContain('data-ms-lang="en"');

      await Promise.all(services.map((service) => service.close()));
      closed = true;

      const probeResult = await probeTcpClosed(handle.port);
      expect(probeResult).toBe("closed");
    } finally {
      if (!closed) {
        const closables = [...services, ...(activeHandle ? [activeHandle] : [])];
        await Promise.allSettled(
          closables.map((closable) =>
            Promise.resolve().then(() => closable.close()),
          ),
        );
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
});

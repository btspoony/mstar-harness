import http from "node:http";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startView, type RunningView, type StartViewOptions } from "../src/view/server";

export type RawResponse = { status: number; headers: http.IncomingHttpHeaders; body: string };

export type SseConnection = {
  status: number;
  headers: http.IncomingHttpHeaders;
  readUntil(predicate: (buffer: string) => boolean, timeoutMs: number): Promise<string>;
  close(): void;
};

export type ViewSession = {
  view: RunningView;
  port: number;
  cookie: string;
  csrf: string;
  html: string;
  harnessDir: string;
};

export function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
}

export function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export function writeFile(harnessDir: string, relPath: string, content: string): string {
  const abs = join(harnessDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

export function makeHarnessDir(prefix: string, cleanup: string[], roots = ["notes", "iterations", "evidence"]): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanup.push(base);
  const harnessDir = join(base, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  for (const root of roots) mkdirSync(join(harnessDir, root), { recursive: true });
  return harnessDir;
}

export function request(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer },
): Promise<RawResponse> {
  const { promise, resolve, reject } = Promise.withResolvers<RawResponse>();
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      method: options.method ?? "GET",
      path: options.path,
      headers: options.headers,
    },
    (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    },
  );
  req.on("error", reject);
  if (options.body !== undefined) req.write(options.body);
  req.end();
  return promise;
}

export function sessionRequest(
  session: { port: number; cookie: string },
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer },
): Promise<RawResponse> {
  return request(session.port, {
    ...options,
    headers: {
      host: `127.0.0.1:${session.port}`,
      cookie: session.cookie,
      ...options.headers,
    },
  });
}

export function cookieFor(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!raw) throw new Error("missing set-cookie header");
  return raw.split(";")[0] ?? "";
}

export function csrfFromHtml(html: string): string {
  return /data-csrf="([^"]+)"/.exec(html)?.[1] ?? "";
}

export function openSse(port: number, cookie: string): Promise<SseConnection> {
  const { promise, resolve, reject } = Promise.withResolvers<SseConnection>();
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      method: "GET",
      path: "/api/events",
      headers: { host: `127.0.0.1:${port}`, cookie, accept: "text/event-stream" },
    },
    (res) => {
      let buffer = "";
      const waiters: Array<() => void> = [];
      res.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        for (const wake of waiters.splice(0)) wake();
      });
      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        async readUntil(predicate, timeoutMs) {
          const deadline = Date.now() + timeoutMs;
          while (!predicate(buffer)) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) return buffer;
            const wait = Promise.withResolvers<void>();
            waiters.push(wait.resolve);
            const timer = setTimeout(wait.resolve, remaining);
            timer.unref?.();
            await wait.promise;
          }
          return buffer;
        },
        close() {
          req.destroy();
        },
      });
    },
  );
  req.on("error", reject);
  req.end();
  return promise;
}

export async function openViewSession(
  running: RunningView[],
  options: StartViewOptions,
): Promise<ViewSession & { token: string; exchange: RawResponse; shell: RawResponse }> {
  const view = await startView(options);
  running.push(view);
  const parsed = new URL(view.url);
  const host = `127.0.0.1:${view.port}`;
  const exchange = await request(view.port, {
    path: `${parsed.pathname}${parsed.search}`,
    headers: { host },
  });
  const cookie = cookieFor(exchange.headers["set-cookie"]);
  const shell = await request(view.port, {
    path: exchange.headers.location ?? "/",
    headers: { host, cookie },
  });
  return {
    view,
    port: view.port,
    cookie,
    csrf: csrfFromHtml(shell.body),
    html: shell.body,
    harnessDir: options.harnessDir ?? "",
    token: parsed.searchParams.get("token") ?? "",
    exchange,
    shell,
  };
}

export async function postDecision(
  session: { port: number; cookie: string; csrf: string },
  body: unknown,
  overrides: { headers?: Record<string, string>; rawBody?: string } = {},
): Promise<RawResponse> {
  const payload = overrides.rawBody ?? JSON.stringify(body);
  return request(session.port, {
    method: "POST",
    path: "/api/decisions",
    headers: {
      host: `127.0.0.1:${session.port}`,
      cookie: session.cookie,
      "content-type": "application/json",
      "x-mstar-view-token": session.csrf,
      origin: `http://127.0.0.1:${session.port}`,
      "content-length": String(Buffer.byteLength(payload)),
      ...overrides.headers,
    },
    body: payload,
  });
}

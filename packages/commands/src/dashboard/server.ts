/**
 * Dashboard loopback server.
 *
 * The ONE HTTP boundary in front of the P6 read transport
 * `packages/commands/src/dashboard/store-read.ts`: fixed static routes serving the inlined
 * assets, the fixed `/api/...` route table mapped exactly to the
 * engine's `ReadEnvelope` DTOs, and the fixed boundary protections --
 * loopback binding only, Host/Origin checks, no CORS, the exact CSP, JSON
 * `no-store` + `nosniff`, and structured errors that never leak a stack or a
 * credential.
 *
 * Lifecycle: the store itself is opened per request by the engine read
 * boundary (contract §6); this server serializes requests so at most one read
 * transaction runs at a time, and `close()` stops new work and drains
 * in-flight work once, bounded.
 */
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  dashboardFailure,
  readDashboardView,
  resolveDashboardRoute,
} from "./store-read.js";
import { readProjectRow } from "@mstar-harness/engine/application";
import type { DashboardView } from "@mstar-harness/engine/application";
import { addMilestone, assignIssueMilestone, removeMilestone, updateMilestone } from "@mstar-harness/engine/application/issue";
import type { IssueReceipt, MilestonePatch, MilestoneReceipt, StoreContext } from "@mstar-harness/engine/kernel";
import { SddScriptError } from "@mstar-harness/engine/workflow";
import { dashboardCss, dashboardHtml, dashboardJs } from "./assets.generated.js";

/** The exact CSP the plan fixes; identical on every response. */
export const DASHBOARD_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

/** Bounded drain for in-flight requests during close. */
const CLOSE_DRAIN_MS = 5_000;

/** `startDashboard` options. There is deliberately no host/bind option. */
export type StartDashboardOptions = {
  harnessDir: string;
  /** TCP port; default 0 = OS-selected. */
  port?: number;
  /** Optional project selector validated before the server starts. */
  projectId?: string;
};

/** A running dashboard. `close()` is idempotent and bounded. */
export type RunningDashboard = {
  url: string;
  close(): Promise<void>;
};

/** One structured API failure body: code + message, nothing else. */
type ApiFailure = { error: { code: string; message: string } };

function fail(code: string, message: string): ApiFailure {
  return { error: { code, message } };
}

/** HTTP status for a structured failure, from its stable code. */
function statusForCode(code: string): number {
  if (code === "usage") return 400;
  if (code === "issue.not-found" || code === "not-found") return 404;
  // see docs/specs/architecture/overview.md - a CAS conflict is a routine outcome, not a server fault.
  if (code.endsWith(".revision-conflict")) return 409;
  if (
    code.startsWith("store.") ||
    code.startsWith("projection.") ||
    code.startsWith("collaboration.") ||
    code.startsWith("execution.") ||
    code.startsWith("remote.")
  ) {
    return 503;
  }
  return 500;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, requestHead: boolean): void {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": DASHBOARD_CSP,
    "content-length": String(payload.byteLength),
  });
  res.end(requestHead ? undefined : payload);
}

function sendStatic(
  res: http.ServerResponse,
  requestHead: boolean,
  contentType: string,
  body: string,
): void {
  const payload = Buffer.from(body, "utf8");
  res.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": DASHBOARD_CSP,
    "content-length": String(payload.byteLength),
  });
  res.end(requestHead ? undefined : payload);
}

/**
 * Validate an optional project selector against the store before listening.
 * Uses the P6 read boundary so every store refusal class (missing, staged,
 * schema/runtime) refuses before the server starts. Unknown project refuses.
 */
/** Enough escaping for a quoted attribute: the value is a filesystem path. */
function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** see packages/commands/src/dashboard/server.ts - readJsonBody enforces this bound. */
const MILESTONE_BODY_LIMIT = 16_384;

/** see docs/specs/architecture/overview.md - the bound on waiting for a milestone request body. */
const MILESTONE_BODY_DEADLINE_MS = 10_000;

/** see docs/specs/architecture/overview.md - the body is read outside the serialized queue. */
async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    req.destroy();
  }, MILESTONE_BODY_DEADLINE_MS);
  try {
    for await (const chunk of req) {
      const buffer = chunk as Buffer;
      size += buffer.length;
      if (size > MILESTONE_BODY_LIMIT) throw new SddScriptError("the request body is too large", 2);
      chunks.push(buffer);
    }
  } catch (error) {
    if (expired) throw new SddScriptError(`the request body did not arrive within ${MILESTONE_BODY_DEADLINE_MS}ms`, 2);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (expired) throw new SddScriptError(`the request body did not arrive within ${MILESTONE_BODY_DEADLINE_MS}ms`, 2);
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    return body as Record<string, unknown>;
  } catch {
    throw new SddScriptError("the request body must be one JSON object", 2);
  }
}

/** see packages/commands/src/dashboard/server.ts - one typed field, or a usage refusal. */
function requireField<T>(body: Record<string, unknown>, field: string, test: (value: unknown) => value is T): T {
  const value = body[field];
  if (!test(value)) throw new SddScriptError(`the milestone request requires a valid ${field}`, 2);
  return value;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** see packages/engine/src/domains/issue/milestone-store.ts - the route is a transport; the engine owns validation. */
async function writeMilestoneRequest(
  context: StoreContext,
  body: Record<string, unknown>,
): Promise<MilestoneReceipt | IssueReceipt> {
  const verb = requireField(
    body,
    "verb",
    (value): value is "create" | "update" | "remove" | "assign" =>
      value === "create" || value === "update" || value === "remove" || value === "assign",
  );
  const projectId = requireField(body, "projectId", isText);
  const operationId = requireField(body, "operationId", isText);
  const expectedStoreRevision = requireField(body, "expectedStoreRevision", isCount);
  const mutation = { operationId, expectedStoreRevision };
  switch (verb) {
    case "create": {
      const input = body.input as { name?: unknown; effortSessions?: unknown; ordinal?: unknown } | null;
      if (input === null || typeof input !== "object") throw new SddScriptError("the create verb requires an input object", 2);
      if (!isText(input.name)) throw new SddScriptError("the create verb requires a name", 2);
      if (input.effortSessions !== null && input.effortSessions !== undefined && typeof input.effortSessions !== "number") {
        throw new SddScriptError("effortSessions must be a number or null", 2);
      }
      if (!isCount(input.ordinal)) throw new SddScriptError("the create verb requires an ordinal", 2);
      return addMilestone(context, {
        projectId,
        name: input.name,
        effortSessions: typeof input.effortSessions === "number" ? input.effortSessions : null,
        ordinal: input.ordinal,
      }, mutation);
    }
    case "update": {
      const milestoneId = requireField(body, "milestoneId", isText);
      const patch = body.patch as { name?: unknown; effortSessions?: unknown; status?: unknown } | null;
      if (patch === null || typeof patch !== "object") throw new SddScriptError("the update verb requires a patch object", 2);
      return updateMilestone(context, projectId, milestoneId, patch as MilestonePatch, mutation);
    }
    case "remove":
      return removeMilestone(context, projectId, requireField(body, "milestoneId", isText), mutation);
    case "assign": {
      const issueId = requireField(body, "issueId", isText);
      const issueRevision = requireField(body, "issueRevision", isCount);
      const milestoneId = body.milestoneId === null ? null : requireField(body, "milestoneId", isText);
      return assignIssueMilestone(context, issueId, { projectId, milestoneId, reason: "assigned from the project page" }, {
        ...mutation,
        actor: "project-manager",
        expectedRevision: issueRevision,
      });
    }
  }
}

/** see packages/engine/src/application/store-read.ts - the selector is proved against its own project row. */
async function assertProjectExists(context: StoreContext, projectId: string): Promise<void> {
  const found = await readProjectRow(context, projectId);
  // see packages/engine/src/application/store-read.ts - only a row the collaboration domain holds satisfies `--project`;
  // a counted project id without a row (a remote selection the cache never registered) is not a project.
  if (found === null || found.project === null) {
    throw new Error(`Unknown project ${JSON.stringify(projectId)}: no project row exists. ` + "Check the id with `mstar project list` and retry.");
  }
}

/**
 * Start the dashboard on `127.0.0.1`. Resolves only after the socket listens;
 * the resolved URL carries the actual (possibly OS-selected) port.
 */
export async function startDashboard(options: StartDashboardOptions): Promise<RunningDashboard> {
  const port = options.port ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`--port must be an integer between 0 and 65535 \u2014 got ${JSON.stringify(String(port))}`);
  }
  const context = { harnessDir: options.harnessDir };
  const token = randomUUID();
  if (options.projectId !== undefined) await assertProjectExists(context, options.projectId);

  // Serialized request execution: at most one read transaction runs at a time
  // (plan D2 "serialized request transactions"); new work after close is
  // refused. simplify: FIFO chain — the store's own read transactions are the
  // bottleneck, so per-route concurrency would not add throughput; upgrade:
  // revisit when a dashboard latency profile shows workers waiting on the queue.
  let closed = false;
  let tail: Promise<void> = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    if (closed) return Promise.reject(new Error("dashboard is shutting down"));
    const run = tail.then(work, work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const server = http.createServer((req, res) => {
    // see docs/specs/architecture/overview.md - only the request work is serialized; the body is
    // drained outside the queue so a slow upload cannot hold the slot every read waits on.
    void (async () => {
      const admitted = admitRequest(req, res);
      if (admitted === null) return;
      const { requestHead, method, pathname, url } = admitted;
      let body: Record<string, unknown> | null = null;
      if (pathname === "/api/milestones" && method === "POST") {
        try {
          body = await readJsonBody(req);
        } catch (error) {
          const failure = dashboardFailure(error);
          const message = failure.message.split(options.harnessDir).join("{HARNESS_DIR}");
          sendJson(res, statusForCode(failure.code), fail(failure.code, message), requestHead);
          return;
        }
      }
      await enqueue(() => handleRequest(res, { requestHead, method, pathname, url, body }));
    })().catch(() => {
      /* handled in handleRequest; a post-close race just ends the response */
      if (!res.headersSent) res.destroy();
    });
  });

  /** see docs/specs/architecture/overview.md - the transport guards, answered before any work is queued. */
  function admitRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): { requestHead: boolean; method: string; pathname: string; url: URL } | null {
    const requestHead = req.method === "HEAD";
    const method = requestHead ? "GET" : req.method ?? "";
    const host = req.headers.host ?? "";
    const port = (server.address() as AddressInfo).port;
    const expectedHost = `127.0.0.1:${port}`;
    const cookieName = `mstar-dashboard-token-${port}`;
    // DNS-rebinding guard: the Host header must be the actual loopback origin.
    if (host !== expectedHost) {
      sendJson(res, 403, fail("forbidden", `Host header must be ${expectedHost}`), requestHead);
      return null;
    }
    const origin = req.headers.origin;
    // No CORS ever: a cross-origin browser context is refused outright; an
    // absent Origin (direct navigation, curl) is the same-origin case.
    if (origin !== undefined && origin !== `http://${expectedHost}`) {
      sendJson(res, 403, fail("forbidden", `Origin ${JSON.stringify(origin)} is not the dashboard origin`), requestHead);
      return null;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${expectedHost}`);
    } catch {
      sendJson(res, 403, fail("forbidden", "a valid dashboard token is required"), requestHead);
      return null;
    }
    const cookieToken = (req.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    const queryToken = url.searchParams.get("token");
    if (queryToken !== token && cookieToken !== token) {
      sendJson(res, 403, fail("forbidden", "a valid dashboard token is required"), requestHead);
      return null;
    }
    if (queryToken === token) {
      res.setHeader("set-cookie", `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict`);
    }
    return { requestHead, method, pathname: url.pathname, url };
  }

  async function handleRequest(
    res: http.ServerResponse,
    admitted: { requestHead: boolean; method: string; pathname: string; url: URL; body: Record<string, unknown> | null },
  ): Promise<void> {
    const { requestHead, method, pathname, url, body } = admitted;

    // Fixed static routes only: no filesystem serving, no traversal, no
    // arbitrary Markdown/HTML rendering.
    if (pathname === "/" || pathname === "/assets/app.js" || pathname === "/assets/app.css") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, 405, fail("method-not-allowed", "only GET and HEAD are accepted for static resources"), requestHead);
        return;
      }
      if (pathname === "/") {
        // The prototype's identity line states the harness directory beside the package.
        // It is the one fact the bundle cannot carry: the directory is a runtime decision,
        // not a build-time constant. It rides a data attribute rather than an inline
        // script because this server sends `script-src 'self'` — an inline assignment is
        // blocked silently, which is how the first attempt shipped a `undefined`.
        //
        // The marker is checked: a `replace` whose needle is absent returns the input
        // unchanged, so a shell that ever lost its `<html …>` prefix would ship a page
        // with no directory and no error — the same silent failure one layer up.
        const marker = "<html ";
        if (!dashboardHtml.includes(marker)) {
          sendJson(res, 500, fail("shell-marker-missing", `the dashboard shell carries no ${JSON.stringify(marker)} prefix`), requestHead);
          return;
        }
        const shell = dashboardHtml.replace(
          marker,
          `<html data-harness-dir="${escapeHtmlAttribute(options.harnessDir)}" `,
        );
        sendStatic(res, requestHead, "text/html; charset=utf-8", shell);
      }
      else if (pathname === "/assets/app.js") sendStatic(res, requestHead, "text/javascript; charset=utf-8", dashboardJs);
      else sendStatic(res, requestHead, "text/css; charset=utf-8", dashboardCss);
      return;
    }

    // Route resolution (including the encoded-traversal id refusal) happens
    // before any store access, and its usage throws become structured 400s.
    try {
      // see docs/specs/architecture/overview.md - /api/milestones carries both halves: POST is
      // the write route, GET the milestone read the project page's body renders.
      if (pathname === "/api/milestones" && method === "POST") {
        if (body === null) {
          sendJson(res, 400, fail("usage", "the milestone route requires one JSON object body"), requestHead);
          return;
        }
        const receipt = await writeMilestoneRequest(context, body);
        sendJson(res, 200, { data: receipt }, requestHead);
        return;
      }
      const route = resolveDashboardRoute(pathname);
      if (route === null) {
        sendJson(res, 404, fail("not-found", `no dashboard route matches ${JSON.stringify(pathname)}`), requestHead);
        return;
      }
      // HEAD is accepted for static resources only; the API is GET-only and a
      // HEAD request must not reach the store read.
      if (requestHead || method !== "GET") {
        sendJson(res, 405, fail("method-not-allowed", "no dashboard read route accepts a write: only GET is accepted here (milestone writes go to POST /api/milestones)"), requestHead);
        return;
      }

      const params: Record<string, string> = {};
      for (const key of new Set(url.searchParams.keys())) {
        if (key !== "token") params[key] = url.searchParams.get(key) ?? "";
      }
      const envelope = await readDashboardView({ context, view: route.view as DashboardView, params, id: route.id });
      if (envelope.data === null) {
        // A workflow row lives in the execution projection alone: with no valid
        // generation it cannot be read at all, so the honest answer is the
        // envelope itself (its projection block carries the disclosure the view
        // renders) rather than a 404 claiming the record does not exist. A null
        // payload alongside a published generation is a genuinely absent record.
        if (route.view === "workflow-detail" && envelope.projection.generation === null) {
          sendJson(res, 200, envelope, requestHead);
          return;
        }
        sendJson(res, 404, fail("not-found", "no such record"), requestHead);
        return;
      }
      sendJson(res, 200, envelope, requestHead);
    } catch (error) {
      // Structured code/message only; never a stack or a local filesystem
      // path: store refusals embed the database location, so scrub it.
      const failure = dashboardFailure(error);
      const message = failure.message.split(options.harnessDir).join("{HARNESS_DIR}");
      sendJson(res, statusForCode(failure.code), fail(failure.code, message), requestHead);
    }
  }

  return await new Promise<RunningDashboard>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        reject(Object.assign(new Error(`Port ${port} is already in use on 127.0.0.1. Choose another --port or omit it for an OS-selected port.`), { code: error.code }));
        return;
      }
      reject(error);
    });
    server.listen(port, "127.0.0.1", () => {
      const actualPort = (server.address() as AddressInfo).port;
      // The selector belongs in the served URL: the shell reads
      // `location.search` as its initial Issues filter, and `--open` opens
      // exactly this URL, so both the list and the flow panel are scoped.
      const query = new URLSearchParams({
        ...(options.projectId === undefined ? {} : { project: options.projectId }),
        token,
      });
      const url = `http://127.0.0.1:${actualPort}/?${query.toString()}`;
      let closePromise: Promise<void> | null = null;
      resolve({
        url,
        close(): Promise<void> {
          if (closePromise !== null) return closePromise;
          closed = true;
          closePromise = new Promise<void>((resolveClose) => {
            const timer = setTimeout(() => server.closeAllConnections(), CLOSE_DRAIN_MS);
            server.close(() => {
              clearTimeout(timer);
              resolveClose();
            });
            // An idle keep-alive socket (an open browser tab) must not hold the
            // drain: close those now and keep the timer as the backstop for
            // requests that are genuinely in flight.
            server.closeIdleConnections();
          });
          return closePromise;
        },
      });
    });
  });
}

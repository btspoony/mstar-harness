import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { initializeCollaborationStore, initializeStore, readCollaborationAuthority, resolveCollaborationLocation, writeCollaborationBinding } from "@mstar-harness/engine/kernel";

const HOME = mkdtempSync(path.join(tmpdir(), "mstar-dashboard-lifetime-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME, { recursive: true, force: true });
});
import { getCommandDefinitions } from "../src/index.js";
import { getDashboardCommandDefinitions } from "../src/families/dashboard.js";
import { startDashboard, type RunningDashboard } from "../src/dashboard/server.js";
import type { CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { readDashboardView } from "../src/dashboard/store-read.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

function dashboardDefinition() {
  const definition = getCommandDefinitions().find(({ id }) => id === "dashboard");
  if (definition === undefined) throw new Error("dashboard command definition is missing");
  return definition;
}

const refusalEffects: CommandEffects = {
  async readInput() { return ""; },
  async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
  async startDashboard() { throw new Error("must not start a listener after a refusal"); },
  async startView() { throw new Error("must not start a viewer after a refusal"); },
  async openBrowser() { throw new Error("must not open a browser after a refusal"); },
};

function context(cwd: string, effects: CommandEffects = refusalEffects, controlRoot: string | null = cwd): InvocationContext {
  return {
    cwd,
    controlRoot,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects,
  };
}

async function workspace(prefix: string): Promise<string> {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${path.basename(root)}.git`], {
    cwd: root,
    stdio: ["ignore", "ignore", "ignore"],
  });
  execFileSync(
    "git",
    ["config", `url.${root}.insteadOf`, `https://github.com/acme/${path.basename(root)}.git`],
    { cwd: root, stdio: ["ignore", "ignore", "ignore"] },
  );
  writeFileSync(path.join(root, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = path.join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const store = await initializeStore({ harnessDir });
  store.close();
  await initializeCollaborationStore(resolveCollaborationLocation({ harnessDir }));
  const lane = new DatabaseSync(resolveCollaborationLocation({ harnessDir }).dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    lane.close();
  }
  writeCollaborationBinding({ harnessDir }, await readCollaborationAuthority({ harnessDir }));
  return harnessDir;
}

function serviceEffects(handles: RunningDashboard[], onOpen?: (url: string) => Promise<void>): CommandEffects {
  return {
    async readInput() { return ""; },
    async spawn() { throw new Error("dashboard must not spawn a process"); },
    async startDashboard(request) {
      const handle = await startDashboard({
        harnessDir: request.harnessDir,
        port: request.port,
      });
      handles.push(handle);
      return handle;
    },
    async startView() {
      throw new Error("dashboard lifetime tests must not start a viewer");
    },
    async openBrowser(url) {
      if (onOpen !== undefined) await onOpen(url);
    },
  };
}

describe("dashboard collaboration views", () => {
  test("collaboration views answer while retired execution views refuse as unknown", async () => {
    const harnessDir = await workspace("dashboard-active-");
    const context = { harnessDir };
    try {
      const overview = await readDashboardView({ context, view: "overview" });
      expect(overview.data).toBeDefined();
      const issues = await readDashboardView({ context, view: "issues" });
      expect(issues.data).toBeDefined();
      const flow = await readDashboardView({ context, view: "issue-flow" });
      expect(flow.data).toBeDefined();
      const milestones = await readDashboardView({ context, view: "milestones" });
      expect(milestones.data).toBeDefined();

      for (const retired of ["workflows", "workflow-detail", "iterations", "iteration-detail", "runtime"]) {
        await expect(readDashboardView({ context, view: retired as never })).rejects.toMatchObject({ exitCode: 2 });
      }
    } finally {
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });
});

describe("dashboard connection lifetime", () => {
  test("service lifetime reuses one same-root/port handle until connection close", async () => {
    const harnessDir = await workspace("dashboard-lifetime-");
    const handles: RunningDashboard[] = [];
    const effects = serviceEffects(handles);
    try {
      const definition = dashboardDefinition();
      const invocation = context(harnessDir, effects);
      const first = await definition.execute({ port: 0 }, invocation);
      expect(first).toMatchObject({ status: "ok", data: { lifetime: "connection" } });
      if (first.status !== "ok") throw new Error(first.message);
      const firstData = first.data as { url: string; lifetime: string };
      expect(new URL(firstData.url).hostname).toBe("127.0.0.1");
      expect(new URL(firstData.url).port).not.toBe("");
      const response = await fetch(firstData.url);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("Morning Star Dashboard");

      const duplicate = await definition.execute({ port: 0 }, invocation);
      expect(duplicate).toMatchObject({ status: "ok", data: { url: firstData.url, lifetime: "connection" } });
      expect(handles).toHaveLength(1);

      await handles[0]!.close();
      await expect(fetch(firstData.url)).rejects.toThrow();
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("preserves native loopback bind conflicts without closing the existing service", async () => {
    const harnessDir = await workspace("dashboard-conflict-");
    const existing = await startDashboard({ harnessDir, port: 0 });
    const handles: RunningDashboard[] = [];
    try {
      const port = Number(new URL(existing.url).port);
      const result = await dashboardDefinition().execute({ port }, context(harnessDir, serviceEffects(handles)));
      expect(result).toMatchObject({ status: "refused", code: "EADDRINUSE", exitCode: 1 });
      const response = await fetch(existing.url);
      expect(response.status).toBe(200);
      expect(handles).toHaveLength(0);
    } finally {
      await existing.close();
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("optional browser capability is not used unless requested", async () => {
    const harnessDir = await workspace("dashboard-optional-browser-");
    const handles: RunningDashboard[] = [];
    try {
      const result = await dashboardDefinition().execute({ port: 0 }, context(harnessDir, serviceEffects(handles)));
      expect(result).toMatchObject({ status: "ok", data: { lifetime: "connection" } });
      expect(handles).toHaveLength(1);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });
  test("cancellation before service start performs no service effect", async () => {
    const harnessDir = await workspace("dashboard-cancel-");
    const handles: RunningDashboard[] = [];
    const controller = new AbortController();
    controller.abort();
    try {
      const invocation = { ...context(harnessDir, serviceEffects(handles)), signal: controller.signal };
      const result = await dashboardDefinition().execute({ port: 0, open: true }, invocation);
      expect(result).toMatchObject({ status: "error", code: "command.cancelled" });
      expect(handles).toHaveLength(0);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("cancellation while the service starts stops that listener instead of leaking it", async () => {
    const harnessDir = await workspace("dashboard-cancel-during-");
    const handles: RunningDashboard[] = [];
    const controller = new AbortController();
    // Abort while the service effect is in flight: the listener is started and
    // published, then the request observes the cancellation. That handle
    // belongs to this aborted call, so it must be closed and evicted.
    const effects = serviceEffects(handles);
    const starting = { ...effects, async startDashboard(request: Parameters<CommandEffects["startDashboard"]>[0]) {
      const handle = await effects.startDashboard(request);
      controller.abort();
      return handle;
    } };
    try {
      const invocation = { ...context(harnessDir, starting), signal: controller.signal };
      const result = await dashboardDefinition().execute({ port: 0 }, invocation);
      expect(result).toMatchObject({ status: "error", code: "command.cancelled" });
      expect(handles).toHaveLength(1);
      await expect(fetch(handles[0]!.url)).rejects.toThrow();
      // The evicted handle is not reused after a later, non-cancelled call.
      const restarted = await dashboardDefinition().execute({ port: 0 }, context(harnessDir, effects));
      expect(restarted).toMatchObject({ status: "ok" });
      expect(handles).toHaveLength(2);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("a cancelled starter does not close a shared startup another caller is awaiting", async () => {
    const harnessDir = await workspace("dashboard-cancel-shared-");
    const handles: RunningDashboard[] = [];
    const upstream = serviceEffects(handles);
    const effects: CommandEffects = {
      ...upstream,
      async startDashboard(request: Parameters<CommandEffects["startDashboard"]>[0]) {
        const handle = await upstream.startDashboard(request);
        starterAbort.abort();
        return handle;
      },
    };
    // A starts the listener; B joins the SAME startup promise before it
    // settles. When A observes its cancellation the slot still has B as an
    // active waiter (and B will deliver the URL), so A must leave the
    // listener running instead of closing it out from under B.
    const starterAbort = new AbortController();
    try {
      const starter = dashboardDefinition().execute({ port: 0 }, { ...context(harnessDir, effects), signal: starterAbort.signal });
      const joiner = await dashboardDefinition().execute({ port: 0 }, context(harnessDir, effects));
      expect(joiner).toMatchObject({ status: "ok", data: { lifetime: "connection" } });
      const cancelled = await starter;
      expect(cancelled).toMatchObject({ status: "error", code: "command.cancelled" });
      expect(handles).toHaveLength(1);
      const joinerData: unknown = joiner.data;
      if (typeof joinerData !== "object" || joinerData === null || !("url" in joinerData) || typeof joinerData.url !== "string") {
        throw new Error("the joiner envelope did not carry a dashboard url");
      }
      const url: string = joinerData.url;
      const response = await fetch(url);
      expect(response.status).toBe(200);
      await handles[0]!.close();
      await expect(fetch(url)).rejects.toThrow();
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("cancellation after a reused service starts leaves the shared listener running", async () => {
    const harnessDir = await workspace("dashboard-cancel-reused-");
    const handles: RunningDashboard[] = [];
    const first = await dashboardDefinition().execute({ port: 0 }, context(harnessDir, serviceEffects(handles)));
    expect(first).toMatchObject({ status: "ok" });
    const controller = new AbortController();
    controller.abort();
    try {
      // Same root/port: the call reuses the live handle. A cancelled reuse must
      // NOT stop a service the connection still owns.
      const result = await dashboardDefinition().execute({ port: 0 }, { ...context(harnessDir, serviceEffects(handles)), signal: controller.signal });
      expect(result).toMatchObject({ status: "error", code: "command.cancelled" });
      expect(handles).toHaveLength(1);
      const response = await fetch(handles[0]!.url);
      expect(response.status).toBe(200);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("a cancelled opener reports cancellation and leaves the delivered listener running", async () => {
    const harnessDir = await workspace("dashboard-opener-cancel-");
    const handles: RunningDashboard[] = [];
    const effects = serviceEffects(handles, async () => {
      throw Object.assign(new Error("browser opener cancelled"), { code: "command.cancelled" });
    });
    try {
      const result = await dashboardDefinition().execute({ port: 0, open: true }, context(harnessDir, effects));
      expect(result).toMatchObject({ status: "error", code: "command.cancelled" });
      expect(handles).toHaveLength(1);
      const response = await fetch(handles[0]!.url);
      expect(response.status).toBe(200);
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });

  test("optional browser failure is typed and closes its unrequested service", async () => {
    const harnessDir = await workspace("dashboard-opener-");
    const handles: RunningDashboard[] = [];
    const effects = serviceEffects(handles, async () => {
      throw Object.assign(new Error("platform opener unavailable"), { code: "capability.browser.unavailable" });
    });
    try {
      const result = await dashboardDefinition().execute({ port: 0, open: true }, context(harnessDir, effects));
      expect(result).toMatchObject({ status: "error", code: "capability.browser.unavailable", exitCode: 1 });
      expect(handles).toHaveLength(1);
      await expect(fetch(handles[0]!.url)).rejects.toThrow();
    } finally {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(harnessDir, { recursive: true, force: true });
    }
  });
});

describe("dashboard family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "dashboard").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});

describe("dashboard command definition", () => {
  test("declares the service effect and the milestone write route", () => {
    const definition = getDashboardCommandDefinitions()[0]!;
    expect(definition.id).toBe("dashboard");
    expect(definition.effects).toEqual(["service"]);
    expect(definition.description).toContain("milestone write route");
    expect(definition.cli.options.map((option) => option.key)).not.toContain("project");
    expect(definition.input.safeParse({ project: "proj-a" }).success).toBe(false);
  });

  test("refuses dashboard.harness-unavailable when no harness root resolves", async () => {
    // see packages/commands/src/families/dashboard.ts (failure) — a real Git checkout with
    // no .mstar anywhere and no --harness: nothing resolves a root, so the command refuses
    // before it opens a listener.
    const root = mkdtempSync(path.join(tmpdir(), "mstar-dashboard-refusal-"));
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const definition = getDashboardCommandDefinitions()[0]!;
      const parsed = definition.input.parse({});
      const envelope: CommandEnvelope = await definition.execute(parsed, context(root, refusalEffects, null));
      expect(envelope.status).toBe("refused");
      expect(envelope.code).toBe("dashboard.harness-unavailable");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

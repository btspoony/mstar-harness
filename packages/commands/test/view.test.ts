import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendOwnerDecision } from "@mstar-harness/engine/view";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { CommandDefinition, CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { getViewCommandDefinitions } from "../src/families/view.js";
import { selectExactViewBundle, type PacketCatalog } from "../src/view/decisions.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("expected object value");
  return value as Record<string, unknown>;
}

const cleanup: string[] = [];
let savedHome: string | undefined;
let savedUserProfile: string | undefined;
let savedProcessLang: string | undefined;
let isolatedHome = "";

beforeEach(() => {
  savedHome = process.env.HOME;
  savedUserProfile = process.env.USERPROFILE;
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  isolatedHome = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-family-home-")));
  cleanup.push(isolatedHome);
  process.env.HOME = isolatedHome;
  delete process.env.USERPROFILE;
  delete process.env.MSTAR_PROCESS_LANG;
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  if (savedUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = savedUserProfile;
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function harnessRoot(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-family-")));
  cleanup.push(base);
  const harness = join(base, ".mstar");
  mkdirSync(harness, { recursive: true });
  return harness;
}

function emptyDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mstar-view-no-root-"));
  cleanup.push(dir);
  return dir;
}

function decisionHarness(): string {
  const harness = harnessRoot();
  for (const dir of ["notes/2026-12-23/alpha", "notes/2026-12-23/beta", "iterations", "evidence"]) {
    mkdirSync(join(harness, dir), { recursive: true });
  }
  for (const [bundle, title] of [["alpha", "Deciding Shared Review"], ["beta", "Shared Review Plan"]] as const) {
    writeFileSync(
      join(harness, `notes/2026-12-23/${bundle}/goal-contract.md`),
      `---
revision: r1
decisions:
  - key: ${bundle}-choice
    title: ${bundle} choice
    prompt: Pick ${bundle}.
    options:
      - id: A
        label: Option A
        recommended: true
---
# ${title}
`,
      "utf8",
    );
  }
  return harness;
}

type FakeViewEffects = CommandEffects & {
  starts: Array<Record<string, unknown>>;
  closed: string[];
  stderr: string[];
  browsers: string[];
};

function effects(): FakeViewEffects {
  const starts: Array<Record<string, unknown>> = [];
  const closed: string[] = [];
  const stderr: string[] = [];
  const browsers: string[] = [];
  const fake = {
    starts,
    closed,
    stderr,
    browsers,
    async readInput() { return ""; },
    async spawn() { throw new Error("must not spawn"); },
    async startDashboard() { throw new Error("must not start a dashboard"); },
    async startView(request: Record<string, unknown>) {
      starts.push(request);
      const port = 4100 + starts.length;
      const url = `http://127.0.0.1:${port}/?token=synthetic`;
      return { url, port, async close() { closed.push(url); } };
    },
    async openBrowser(url: string) { browsers.push(url); },
    writeStderr(message: string) { stderr.push(message); },
  };
  return fake as unknown as FakeViewEffects;
}

function invocation(
  cwd: string,
  fake: FakeViewEffects = effects(),
  controlRoot: string | null = null,
  signal: AbortSignal = new AbortController().signal,
): InvocationContext {
  return {
    cwd,
    controlRoot,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal,
    effects: fake,
  };
}

function definition(id: string): CommandDefinition {
  const found = getViewCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing view definition ${id}`);
  return found;
}

describe("view family definitions", () => {
  test("publishes view serve, view decisions, view list, and view decide with the approved paths and effects", () => {
    const definitions = getViewCommandDefinitions();
    expect(definitions.map((entry) => entry.id)).toEqual(["view.serve", "view.decisions", "view.list", "view.decide"]);
    const serve = definition("view.serve");
    expect(serve.cli.path).toEqual(["view", "serve"]);
    expect(serve.effects).toEqual(["service"]);
    const decisions = definition("view.decisions");
    expect(decisions.cli.path).toEqual(["view", "decisions"]);
    expect(decisions.effects).toEqual(["read"]);
    const list = definition("view.list");
    expect(list.cli.path).toEqual(["view", "list"]);
    expect(list.effects).toEqual(["read"]);
    const decide = definition("view.decide");
    expect(decide.cli.path).toEqual(["view", "decide"]);
    expect(decide.effects).toEqual(["write"]);
  });

  test("serve publishes its bind, port, target, file, lang, switch, and harness options with defaults and choices", () => {
    const serve = definition("view.serve");
    expect(serve.cli.options.map((option) => option.key).sort()).toEqual(
      ["bind", "file", "harness", "lang", "open", "port", "qr", "readOnly", "target", "trustProxy"].sort(),
    );
    const flags = Object.fromEntries(serve.cli.options.map((option) => [option.key, option.flags]));
    expect(flags.bind).toContain("--bind");
    expect(flags.port).toContain("--port");
    expect(flags.target).toContain("--target");
    expect(flags.file).toContain("--file");
    expect(flags.lang).toContain("--lang");
    expect(flags.open).toContain("--open");
    expect(flags.qr).toContain("--qr");
    expect(flags.readOnly).toContain("--read-only");
    expect(flags.trustProxy).toContain("--trust-proxy");
    expect(flags.harness).toContain("--harness");

    const defaults = record(serve.input.parse({}));
    expect(defaults).toMatchObject({
      bind: "127.0.0.1",
      port: 0,
      lang: "auto",
      open: false,
      qr: false,
      readOnly: false,
      trustProxy: false,
    });
    expect(defaults.harness).toBeUndefined();
    for (const bind of ["127.0.0.1", "tailscale", "lan", "100.64.1.20"]) {
      expect(serve.input.safeParse({ bind }).success).toBe(true);
    }
    for (const lang of ["auto", "zh", "en"]) expect(serve.input.safeParse({ lang }).success).toBe(true);
    expect(serve.input.safeParse({ lang: "fr" }).success).toBe(false);
    expect(serve.input.safeParse({ port: 70000 }).success).toBe(false);
    expect(serve.input.safeParse({ port: -1 }).success).toBe(false);
    expect(serve.input.safeParse({ open: "yes" }).success).toBe(false);
    expect(serve.input.safeParse({ target: "pr:42" }).success).toBe(true);
    expect(serve.input.safeParse({ target: "pr:42", file: "prototypes/p1.html" }).success).toBe(true);
    expect(serve.input.safeParse({ file: "" }).success).toBe(false);
    expect(serve.input.safeParse({ unexpected: true }).success).toBe(false);
  });

  test("decisions publishes only the read-only filters and wait options with safe defaults", () => {
    const decisions = definition("view.decisions");
    expect(decisions.cli.options.map((option) => option.key).sort()).toEqual(["bundle", "harness", "pending", "since", "timeout", "wait"]);
    const flags = Object.fromEntries(decisions.cli.options.map((option) => [option.key, option.flags]));
    expect(flags.pending).toContain("--pending");
    expect(flags.bundle).toContain("--bundle");
    expect(flags.wait).toContain("--wait");
    expect(flags.timeout).toContain("--timeout");
    expect(flags.since).toContain("--since");
    expect(flags.harness).toContain("--harness");

    const defaults = record(decisions.input.parse({}));
    expect(defaults.pending).toBe(false);
    expect(defaults.wait).toBe(false);
    expect(defaults.timeout).toBe(300);
    expect(defaults.since).toBeUndefined();
    expect(defaults.bundle).toBeUndefined();
    expect(defaults.harness).toBeUndefined();
    expect(decisions.input.parse({ pending: true, bundle: "pkt-1", wait: true, timeout: 10, since: "OD-001", harness: "/tmp/harness/.mstar" })).toMatchObject({
      pending: true,
      bundle: "pkt-1",
      wait: true,
      timeout: 10,
      since: "OD-001",
      harness: "/tmp/harness/.mstar",
    });
    expect(decisions.input.safeParse({ pending: "yes" }).success).toBe(false);
    expect(decisions.input.safeParse({ timeout: 0 }).success).toBe(false);
    expect(decisions.input.safeParse({ timeout: 90000 }).success).toBe(false);
    expect(decisions.input.safeParse({ since: "" }).success).toBe(false);
    expect(decisions.input.safeParse({ port: 4123 }).success).toBe(false);
  });

  test("list publishes root, pending, and harness options with safe defaults", () => {
    const list = definition("view.list");
    expect(list.cli.options.map((option) => option.key).sort()).toEqual(["harness", "pending", "root"]);
    const defaults = record(list.input.parse({}));
    expect(defaults.pending).toBe(false);
    expect(defaults.root).toBeUndefined();
    expect(defaults.harness).toBeUndefined();
    expect(list.input.safeParse({ root: "notes", pending: true }).success).toBe(true);
    expect(list.input.safeParse({ root: "plans" }).success).toBe(false);
  });
});

describe("view family discovery and navigation", () => {
  test("the canonical catalogue publishes all view ids with explicit outcome classifications", () => {
    const ids = getCommandDefinitions()
      .filter((entry) => entry.cli.path[0] === "view")
      .map((entry) => entry.id);
    expect(ids).toEqual(["view.serve", "view.decisions", "view.list", "view.decide"]);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});

describe("view family structured refusals", () => {
  test("executeCommand answers invalid view input with the shared usage envelope", async () => {
    const context = invocation(process.cwd());
    const serve = await executeCommand("view.serve", { lang: "fr" }, context);
    expect(serve).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
    });
    expect(Array.isArray(serve.details?.diagnostics)).toBe(true);
    if (Array.isArray(serve.details?.diagnostics)) expect(serve.details.diagnostics.length).toBeGreaterThan(0);

    const decisions = await executeCommand("view.decisions", { bundle: 42 }, context);
    expect(decisions).toMatchObject({
      version: 1,
      command: "view.decisions",
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
    });
  });

  test("serve and decisions refuse without a harness root before touching effects", async () => {
    const fake = effects();
    const context = invocation(emptyDir(), fake);
    const serve = await executeCommand("view.serve", {}, context);
    const recovery = Reflect.get(serve, "recovery");
    expect(typeof recovery).toBe("string");
    expect(String(recovery).length).toBeGreaterThan(0);
    expect(serve).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "refused",
      code: "view.harness-unavailable",
      exitCode: 1,
      message: expect.any(String),
    });

    const decisions = await executeCommand("view.decisions", {}, context);
    expect(decisions).toMatchObject({
      version: 1,
      command: "view.decisions",
      status: "refused",
      code: "view.harness-unavailable",
      exitCode: 1,
    });
    expect(fake.starts).toHaveLength(0);
    expect(fake.stderr).toHaveLength(0);
  });
});

describe("view serve service handle", () => {
  test("reuses one handle per connection and full listener configuration", async () => {
    const harness = harnessRoot();
    const fake = effects();
    const context = invocation(process.cwd(), fake);

    const first = await executeCommand("view.serve", { harness }, context);
    const second = await executeCommand("view.serve", { harness }, context);
    expect(first).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "ok",
      code: "view.started",
      exitCode: 0,
      data: { url: "http://127.0.0.1:4101/?token=synthetic", lifetime: "connection" },
    });
    expect(second).toMatchObject({
      status: "ok",
      data: { url: "http://127.0.0.1:4101/?token=synthetic", lifetime: "connection" },
    });
    expect(fake.starts).toHaveLength(1);
    expect(fake.starts[0]).toMatchObject({ harnessDir: harness, port: 0, bind: "127.0.0.1" });
    expect(fake.closed).toEqual([]);
    expect(fake.stderr).toEqual([]);
    expect(fake.browsers).toEqual([]);

    const lan = await executeCommand("view.serve", { harness, bind: "lan" }, context);
    expect(lan.status).toBe("ok");
    expect(fake.starts).toHaveLength(2);

    const readOnly = await executeCommand("view.serve", { harness, readOnly: true }, context);
    expect(readOnly.status).toBe("ok");
    expect(fake.starts).toHaveLength(3);
    expect(fake.starts[2]).toMatchObject({ harnessDir: harness, readOnly: true });

    const targeted = await executeCommand(
      "view.serve",
      { harness, target: "notes:2026-12-23/alpha", file: "goal-contract.md", lang: "en", trustProxy: true },
      context,
    );
    expect(targeted.status).toBe("ok");
    expect(fake.starts).toHaveLength(4);
    expect(fake.starts[3]).toMatchObject({
      harnessDir: harness,
      target: "notes:2026-12-23/alpha",
      file: "goal-contract.md",
      lang: "en",
      trustProxy: true,
    });

    const reused = await executeCommand(
      "view.serve",
      { harness, target: "notes:2026-12-23/alpha", file: "goal-contract.md", lang: "en", trustProxy: true },
      context,
    );
    expect(reused.status).toBe("ok");
    expect(fake.starts).toHaveLength(4);

    const differentFile = await executeCommand(
      "view.serve",
      { harness, target: "notes:2026-12-23/alpha", file: "prototypes/p2.html", lang: "en", trustProxy: true },
      context,
    );
    expect(differentFile.status).toBe("ok");
    expect(fake.starts).toHaveLength(5);

    const other = effects();
    const fresh = await executeCommand("view.serve", { harness }, invocation(process.cwd(), other));
    expect(fresh.status).toBe("ok");
    expect(other.starts).toHaveLength(1);
  });

  test("a reused delivered listener survives openBrowser failure and stays reusable", async () => {
    const harness = harnessRoot();
    const fake = effects();
    let openAttempts = 0;
    Reflect.set(fake, "openBrowser", async () => {
      openAttempts++;
      throw Object.assign(new Error("no browser available"), { code: "capability.browser.unavailable" });
    });
    const context = invocation(process.cwd(), fake);

    const first = await executeCommand("view.serve", { harness }, context);
    expect(first.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.closed).toEqual([]);

    const failedOpen = await executeCommand("view.serve", { harness, open: true }, context);
    expect(openAttempts).toBe(1);
    expect(failedOpen).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "error",
      code: "capability.browser.unavailable",
      exitCode: 1,
    });
    expect(fake.starts).toHaveLength(1);
    expect(fake.closed).toEqual([]);

    const reused = await executeCommand("view.serve", { harness }, context);
    expect(reused.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.closed).toEqual([]);
  });

  test("cancelling an undelivered in-flight start closes that handle", async () => {
    const harness = harnessRoot();
    const starts: unknown[] = [];
    const closed: string[] = [];
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const handle = {
      url: "http://127.0.0.1:4199/?token=cancelled",
      port: 4199,
      async close() { closed.push("closed"); },
    };
    const fake = effects();
    Reflect.set(fake, "startView", (request: unknown) => {
      starts.push(request);
      started.resolve();
      return gate.promise.then(() => handle);
    });
    const controller = new AbortController();
    const context = invocation(process.cwd(), fake, null, controller.signal);
    const pending = executeCommand("view.serve", { harness }, context);
    await started.promise;
    expect(starts).toHaveLength(1);
    controller.abort();
    gate.resolve();
    const result = await pending;
    expect(result).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "error",
      code: "command.cancelled",
      exitCode: 1,
    });
    expect(closed).toEqual(["closed"]);
  });
});

describe("view target recovery", () => {
  test("target refusals point to bundle ids that view list returns", async () => {
    const harness = decisionHarness();
    const context = invocation(process.cwd(), effects());
    const listing = await executeCommand("view.list", { harness }, context);
    expect(listing.status).toBe("ok");
    const bundles = record(Reflect.get(listing, "data")).bundles;
    expect(Array.isArray(bundles)).toBe(true);
    const bundleIds = (bundles as Array<Record<string, unknown>>).map((entry) => entry.bundleId);
    expect(bundleIds).toContain("notes:2026-12-23/alpha");
    expect(bundleIds).toContain("notes:2026-12-23/beta");

    for (const [bundle, code] of [
      ["No Such Bundle", "view.target-not-found"],
      ["Shared Review", "view.target-ambiguous"],
    ] as const) {
      const refusal = await executeCommand("view.decisions", { harness, bundle }, context);
      expect(refusal).toMatchObject({ status: "refused", code, exitCode: 1 });
      const recovery = String(record(refusal.details).recovery);
      expect(recovery).toContain("mstar view list");
      expect(recovery).not.toMatch(/title/i);
      expect(bundleIds.length).toBeGreaterThan(0);
    }
  });

  test("view list returns bundle summaries, supports --root and --pending, and never touches store.db", async () => {
    const harness = decisionHarness();
    const storePath = join(harness, "store.db");
    writeFileSync(storePath, "sentinel-store", "utf8");
    writeFileSync(join(harness, "notes/2026-12-23/standalone.md"), "# Standalone\n", "utf8");
    mkdirSync(join(harness, "evidence/run-1"), { recursive: true });
    writeFileSync(
      join(harness, "evidence/run-1/manifest.json"),
      JSON.stringify({ verdict: "pass", checkpoints: ["cp-1"] }),
      "utf8",
    );
    writeFileSync(join(harness, "evidence/run-1/report.md"), "# Report\n", "utf8");
    const alphaDir = join(harness, "notes/2026-12-23/alpha");
    appendOwnerDecision(alphaDir, {
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "alpha-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    appendOwnerDecision(alphaDir, {
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "request-changes",
    });

    const context = invocation(process.cwd(), effects());
    const all = await executeCommand("view.list", { harness }, context);
    expect(all.status).toBe("ok");
    const bundles = record(Reflect.get(all, "data")).bundles as Array<Record<string, unknown>>;
    const alpha = bundles.find((entry) => entry.bundleId === "notes:2026-12-23/alpha");
    expect(alpha).toMatchObject({
      root: "notes",
      relPath: "2026-12-23/alpha",
      standalone: false,
      pendingCount: 0,
      approvedCount: 1,
      changesRequestedCount: 1,
      fileCount: 1,
      deeplinkPath: "/p/notes/2026-12-23/alpha",
      primaryFile: "goal-contract.md",
      latestCheckpoint: null,
      latestVerdict: null,
      openMemoCount: 0,
    });
    expect(typeof alpha?.updatedAt).toBe("string");
    expect(Number.isNaN(Date.parse(String(alpha?.updatedAt)))).toBe(false);
    expect(alpha?.stageSummary).toBeUndefined();
    expect(readFileSync(storePath, "utf8")).toBe("sentinel-store");
    const standalone = bundles.find((entry) => entry.bundleId === "notes:2026-12-23/standalone.md");
    expect(standalone).toMatchObject({
      standalone: true,
      pendingCount: 0,
      approvedCount: 0,
      changesRequestedCount: 0,
      deeplinkPath: "/p/notes/2026-12-23/standalone.md",
    });
    const ev = bundles.find((entry) => entry.bundleId === "evidence:run-1");
    expect(ev).toBeDefined();
    expect(ev?.evidence).toBeDefined();
    expect(ev).toMatchObject({
      deeplinkPath: "/p/evidence/run-1",
      latestVerdict: "pass",
    });
    expect(ev?.stageSummary).toBeUndefined();

    const evidenceOnly = await executeCommand("view.list", { harness, root: "evidence" }, context);
    expect(evidenceOnly.status).toBe("ok");
    const evBundles = record(Reflect.get(evidenceOnly, "data")).bundles as Array<Record<string, unknown>>;
    expect(evBundles.map((entry) => entry.bundleId)).toEqual(["evidence:run-1"]);

    const pendingOnly = await executeCommand("view.list", { harness, pending: true }, context);
    expect(pendingOnly.status).toBe("ok");
    const pendingBundles = record(Reflect.get(pendingOnly, "data")).bundles as Array<Record<string, unknown>>;
    expect(pendingBundles.map((entry) => entry.bundleId)).toEqual(["notes:2026-12-23/beta"]);
  });

  test("view decisions --wait wakes on appended receipts, honors --since, times out, and cancels cleanly", async () => {
    const harness = decisionHarness();
    const storePath = join(harness, "store.db");
    writeFileSync(storePath, "sentinel-store", "utf8");
    const alphaDir = join(harness, "notes/2026-12-23/alpha");
    const context = invocation(process.cwd(), effects());

    const first = appendOwnerDecision(alphaDir, {
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "alpha-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    const second = appendOwnerDecision(alphaDir, {
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });

    const missingBundle = await executeCommand(
      "view.decisions",
      { harness, wait: true, since: first.receiptId, timeout: 5 },
      context,
    );
    expect(missingBundle).toMatchObject({
      status: "refused",
      code: "view.since-requires-bundle",
      exitCode: 1,
    });
    expect(String(record(missingBundle.details).recovery)).toContain("--bundle");

    const immediate = await executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/alpha", wait: true, since: first.receiptId, timeout: 5 },
      context,
    );
    expect(immediate.status).toBe("ok");
    const immediateData = record(Reflect.get(immediate, "data"));
    expect(immediateData.waited).toBe(false);
    expect((immediateData.newRecords as Array<Record<string, unknown>>).map((r) => r.receiptId)).toEqual([second.receiptId]);

    const immediatePending = await executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/alpha", wait: true, pending: true, since: first.receiptId, timeout: 5 },
      context,
    );
    expect(immediatePending.status).toBe("ok");
    const immediatePendingData = record(Reflect.get(immediatePending, "data"));
    expect(immediatePendingData.records).toEqual([]);
    expect((immediatePendingData.newRecords as Array<Record<string, unknown>>).map((r) => r.receiptId)).toEqual([second.receiptId]);

    const betaDir = join(harness, "notes/2026-12-23/beta");
    const waitPromise = executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 5 },
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const appended = appendOwnerDecision(betaDir, {
      bundleId: "notes:2026-12-23/beta",
      decisionKey: "beta-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    const woken = await waitPromise;
    expect(woken.status).toBe("ok");
    const wokenData = record(Reflect.get(woken, "data"));
    expect(wokenData.waited).toBe(true);
    expect((wokenData.newRecords as Array<Record<string, unknown>>).map((r) => r.decisionId)).toEqual([appended.decisionId]);
    const remaining = wokenData.decisions as Array<Record<string, unknown>>;
    expect(remaining.some((decision) => decision.decisionKey === "beta-choice")).toBe(false);

    const newBundleWait = executeCommand(
      "view.decisions",
      { harness, wait: true, timeout: 5 },
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const gammaDir = join(harness, "notes/2026-12-23/gamma");
    mkdirSync(gammaDir, { recursive: true });
    writeFileSync(join(gammaDir, "goal-contract.md"), "---\nrevision: r1\n---\n# Gamma\n", "utf8");
    const gammaReceipt = appendOwnerDecision(gammaDir, {
      bundleId: "notes:2026-12-23/gamma",
      decisionKey: "approve",
      targetRevision: "r1",
      action: "approve",
    });
    const gammaWoken = await newBundleWait;
    expect(gammaWoken.status).toBe("ok");
    const gammaData = record(Reflect.get(gammaWoken, "data"));
    expect(gammaData.waited).toBe(true);
    expect((gammaData.newRecords as Array<Record<string, unknown>>).map((r) => r.decisionId)).toEqual([gammaReceipt.decisionId]);

    const timedOut = await executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 0.08 },
      context,
    );
    expect(timedOut).toMatchObject({
      status: "refused",
      code: "view.wait-timeout",
      exitCode: 1,
    });
    expect(String(record(timedOut.details).recovery)).toContain("mstar view decisions --wait");

    const controller = new AbortController();
    const aborting = executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 10 },
      invocation(process.cwd(), effects(), null, controller.signal),
    );
    setTimeout(() => controller.abort(), 50);
    const cancelled = await aborting;
    expect(cancelled).toMatchObject({
      status: "error",
      code: "command.cancelled",
      exitCode: 1,
    });
    expect(readFileSync(storePath, "utf8")).toBe("sentinel-store");
  });

  test("view decisions --wait returns view.decision-read-error on symlinked owner-decisions.md", async () => {
    const harness = decisionHarness();
    const context = invocation(process.cwd(), effects());
    const external = join(emptyDir(), "external-decisions.md");
    writeFileSync(external, "# External\n", "utf8");
    const betaDir = join(harness, "notes/2026-12-23/beta");
    const waitPromise = executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 5 },
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    symlinkSync(external, join(betaDir, "owner-decisions.md"));
    const result = await waitPromise;
    expect(result).toMatchObject({
      status: "refused",
      code: "view.decision-read-error",
      exitCode: 1,
    });
  });

  test("serve forwards view.file-not-found refusals with their recovery text", async () => {
    const harness = decisionHarness();
    const fake = effects();
    Reflect.set(fake, "startView", async () => {
      throw Object.assign(new Error("file missing.md is not in target packet notes:2026-12-23/alpha"), {
        code: "view.file-not-found",
        recovery: "Available files in notes:2026-12-23/alpha: goal-contract.md. Pass one with --file <subPath>.",
      });
    });
    const refusal = await executeCommand(
      "view.serve",
      { harness, target: "notes:2026-12-23/alpha", file: "missing.md" },
      invocation(process.cwd(), fake),
    );
    expect(refusal).toMatchObject({ status: "refused", code: "view.file-not-found", exitCode: 1 });
    expect(String(Reflect.get(refusal, "message"))).toContain("goal-contract.md");
    expect(String(record(refusal.details).recovery)).toContain("mstar view list");
    expect(String(record(refusal.details).hint)).toContain("goal-contract.md");
  });

  test("view decisions returns durable receipt ids while decisions stays pending-only", async () => {
    const harness = decisionHarness();
    const seeded = appendOwnerDecision(join(harness, "notes/2026-12-23/alpha"), {
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "alpha-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    expect(seeded.receiptId).toBe("OD-001");
    const context = invocation(process.cwd(), effects());
    const full = await executeCommand("view.decisions", { harness }, context);
    expect(full.status).toBe("ok");
    const data = record(Reflect.get(full, "data"));
    const records = data.records as Array<Record<string, unknown>>;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      receiptId: "OD-001",
      decisionId: seeded.decisionId,
      bundleId: "notes:2026-12-23/alpha",
    });
    expect(Object.hasOwn(data, "allDecisions")).toBe(false);
    const decisions = data.decisions as Array<Record<string, unknown>>;
    expect(decisions.some((decision) => decision.decisionKey === "alpha-choice")).toBe(false);
    expect(decisions.some((decision) => decision.decisionKey === "beta-choice")).toBe(true);

    const pending = await executeCommand("view.decisions", { harness, pending: true }, context);
    expect(record(Reflect.get(pending, "data")).records).toEqual([]);
  });

  test("view decisions excludes iteration packets and stays pending-only under --pending", async () => {
    const harness = decisionHarness();
    mkdirSync(join(harness, "iterations/iter-1"), { recursive: true });
    writeFileSync(
      join(harness, "iterations/iter-1/direction-lock.md"),
      `---
revision: r1
decisions:
  - key: iter-1-choice
    title: Iteration Choice
    prompt: Pick an iteration option.
    options:
      - id: A
        label: Option A
        recommended: true
---
# Iteration Lock
`,
      "utf8",
    );
    appendOwnerDecision(join(harness, "iterations/iter-1"), {
      bundleId: "iterations:iter-1",
      decisionKey: "iter-1-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
    });
    const context = invocation(process.cwd(), effects());
    const full = await executeCommand("view.decisions", { harness }, context);
    expect(full.status).toBe("ok");
    const data = record(Reflect.get(full, "data"));
    const decisions = data.decisions as Array<Record<string, unknown>>;
    expect(decisions.every((decision) => decision.bundleId !== "iterations:iter-1")).toBe(true);
    expect(decisions.some((decision) => decision.decisionKey === "iter-1-choice")).toBe(false);
    expect(data.records).toEqual([]);

    const pending = await executeCommand("view.decisions", { harness, pending: true }, context);
    expect(record(Reflect.get(pending, "data")).records).toEqual([]);
  });
});

describe("view serve language preference resolution", () => {
  test("passes resolved global config language and separates listener keys when config changes", async () => {
    const harness = harnessRoot();
    mkdirSync(join(isolatedHome, ".mstar"), { recursive: true });
    writeFileSync(join(isolatedHome, ".mstar", "config.ini"), "[language]\nprocess=zh\n", "utf8");
    const fake = effects();
    const context = invocation(process.cwd(), fake);

    const first = await executeCommand("view.serve", { harness }, context);
    expect(first.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.starts[0]).toMatchObject({ harnessDir: harness, lang: "zh" });

    const reused = await executeCommand("view.serve", { harness, lang: "auto" }, context);
    expect(reused.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);

    writeFileSync(join(harness, "config.ini"), "[language]\nprocess=en\n", "utf8");
    const switched = await executeCommand("view.serve", { harness, lang: "auto" }, context);
    expect(switched.status).toBe("ok");
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts[1]).toMatchObject({ harnessDir: harness, lang: "en" });
  });

  test("refuses invalid MSTAR_PROCESS_LANG for auto while keeping explicit --lang authoritative", async () => {
    const harness = harnessRoot();
    process.env.MSTAR_PROCESS_LANG = "fr";
    const fake = effects();
    const context = invocation(process.cwd(), fake);

    const refused = await executeCommand("view.serve", { harness, lang: "auto" }, context);
    expect(refused).toMatchObject({
      version: 1,
      command: "view.serve",
      status: "refused",
      code: "language.invalid-value",
      exitCode: 1,
    });
    const recovery = String(record(refused.details).recovery ?? Reflect.get(refused, "recovery") ?? "");
    expect(recovery).toContain("MSTAR_PROCESS_LANG");
    expect(recovery).toContain("config.ini");
    expect(recovery).toContain(".mstarc");
    expect(recovery).toContain("mstar view serve --lang");
    expect(recovery).toContain("mstar harness config --process-lang");
    expect(fake.starts).toHaveLength(0);

    const explicit = await executeCommand("view.serve", { harness, lang: "en" }, context);
    expect(explicit.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.starts[0]).toMatchObject({ harnessDir: harness, lang: "en" });
  });
});

describe("view serve QR delivery", () => {
  test("--qr writes a terminal QR through the non-stdout effect and returns a valid envelope", async () => {
    const harness = harnessRoot();
    const fake = effects();
    const logged: string[] = [];
    const originalLog = console.log;
    console.log = (...values: unknown[]) => {
      logged.push(values.map(String).join(" "));
    };
    try {
      const result: CommandEnvelope = await executeCommand("view.serve", { harness, qr: true }, invocation(process.cwd(), fake));
      expect(result).toMatchObject({
        version: 1,
        command: "view.serve",
        status: "ok",
        code: "view.started",
        exitCode: 0,
        data: { url: "http://127.0.0.1:4101/?token=synthetic", lifetime: "connection" },
      });
      expect(fake.stderr).toHaveLength(1);
      const qr = fake.stderr[0]!;
      expect(qr.trim().length).toBeGreaterThan(0);
      expect(qr.split("\n").length).toBeGreaterThan(3);
      expect(qr).not.toContain('{"version"');
      expect(logged).toEqual([]);
      expect(() => JSON.parse(JSON.stringify(result))).not.toThrow();
    } finally {
      console.log = originalLog;
    }
  });
});

describe("view decide CLI-only command", () => {
  test("view.decide refuses without a harness root and enforces exact bundle boundaries", async () => {
    const fake = effects();
    const missingHarness = await executeCommand(
      "view.decide",
      { bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      invocation(emptyDir(), fake),
    );
    expect(missingHarness).toMatchObject({
      version: 1,
      command: "view.decide",
      status: "refused",
      code: "view.harness-unavailable",
      exitCode: 1,
    });

    const harness = decisionHarness();
    const context = invocation(process.cwd(), fake);
    writeFileSync(join(harness, "notes/2026-12-23/standalone.md"), "# Standalone\n", "utf8");
    mkdirSync(join(harness, "evidence/2026-12-23/alpha"), { recursive: true });
    writeFileSync(
      join(harness, "evidence/2026-12-23/alpha/goal-contract.md"),
      "---\nrevision: r1\ndecisions:\n  - key: ev-choice\n    title: ev choice\n    prompt: Pick ev.\n    options:\n      - id: A\n        label: Option A\n        recommended: true\n---\n# Evidence Alpha\n",
      "utf8",
    );
    mkdirSync(join(harness, "iterations/iter-1"), { recursive: true });
    writeFileSync(
      join(harness, "iterations/iter-1/direction-lock.md"),
      "---\nrevision: r1\ndecisions:\n  - key: iter-choice\n    title: iter choice\n    prompt: Pick iter.\n    options:\n      - id: A\n        label: Option A\n        recommended: true\n---\n# Iteration\n",
      "utf8",
    );

    const fuzzy = await executeCommand(
      "view.decide",
      { harness, bundle: "Deciding Shared Review", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(fuzzy).toMatchObject({ status: "refused", code: "view.target-not-found", exitCode: 1 });

    const filePathSelector = await executeCommand(
      "view.decide",
      { harness, bundle: "notes/2026-12-23/alpha/goal-contract.md", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(filePathSelector).toMatchObject({ status: "refused", code: "view.target-not-found", exitCode: 1 });

    const ambiguousCatalog: PacketCatalog = {
      packets: [
        {
          root: "notes",
          bundleId: "notes:shared-rel",
          title: "Notes Shared",
          relPath: "shared-rel",
          pendingCount: 0,
          approvedCount: 0,
          changesRequestedCount: 0,
          files: [],
        },
        {
          root: "evidence",
          bundleId: "evidence:shared-rel",
          title: "Evidence Shared",
          relPath: "shared-rel",
          pendingCount: 0,
          approvedCount: 0,
          changesRequestedCount: 0,
          files: [],
        },
      ],
      capabilities: [],
      decisions: [],
      allDecisions: [],
    };
    const ambiguous = selectExactViewBundle(ambiguousCatalog, "shared-rel");
    expect(ambiguous).toMatchObject({
      ok: false,
      refusal: { status: 409, code: "view.target-ambiguous" },
    });

    const iterationRefused = await executeCommand(
      "view.decide",
      { harness, bundle: "iterations:iter-1", key: "iter-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(iterationRefused).toMatchObject({ status: "refused", code: "view.iterations-read-only", exitCode: 1 });

    const standaloneRefused = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/standalone.md", key: "approve", revision: "r1", action: "approve" },
      context,
    );
    expect(standaloneRefused).toMatchObject({ status: "refused", code: "view.standalone-browse-only", exitCode: 1 });

    const staleRefused = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r9", action: "select", option: "A" },
      context,
    );
    expect(staleRefused).toMatchObject({ status: "refused", code: "view.stale-decision", exitCode: 1 });

    const invalidAction = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "NOPE" },
      context,
    );
    expect(invalidAction).toMatchObject({ status: "refused", code: "view.invalid-action", exitCode: 1 });

    const first = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(first.status).toBe("ok");
    const firstReceipt = record(record(Reflect.get(first, "data")).receipt);

    const badSupersedes = await executeCommand(
      "view.decide",
      {
        harness,
        bundle: "notes:2026-12-23/alpha",
        key: "alpha-choice",
        revision: "r1",
        action: "select",
        option: "A",
        supersedes: "dec-does-not-exist",
      },
      context,
    );
    expect(badSupersedes).toMatchObject({ status: "refused", code: "view.unknown-supersedes", exitCode: 1 });

    const missingSupersedes = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(missingSupersedes).toMatchObject({ status: "refused", code: "view.unknown-supersedes", exitCode: 1 });
    expect(typeof firstReceipt.decisionId).toBe("string");
  });

  test("view.decide records decisions by exact bundleId and unique relPath, supports supersede, and wakes view decisions --wait", async () => {
    const harness = decisionHarness();
    const context = invocation(process.cwd(), effects());

    const byId = await executeCommand(
      "view.decide",
      {
        harness,
        bundle: "notes:2026-12-23/alpha",
        key: "alpha-choice",
        revision: "r1",
        action: "select",
        option: "A",
        note: "looks good",
      },
      context,
    );
    expect(byId).toMatchObject({
      version: 1,
      command: "view.decide",
      status: "ok",
      code: "view.decided",
      exitCode: 0,
    });
    const byIdData = record(Reflect.get(byId, "data"));
    const firstReceipt = record(byIdData.receipt);
    expect(firstReceipt).toMatchObject({
      receiptId: "OD-001",
      bundleId: "notes:2026-12-23/alpha",
      decisionKey: "alpha-choice",
      targetRevision: "r1",
      action: "select",
      selectedOption: "A",
      note: "looks good",
    });
    expect(String(firstReceipt.decisionId)).toMatch(/^dec-/);
    expect(byIdData.recordsCount).toBe(1);

    const superseded = await executeCommand(
      "view.decide",
      {
        harness,
        bundle: "notes:2026-12-23/alpha",
        key: "alpha-choice",
        revision: "r1",
        action: "select",
        option: "A",
        note: "confirmed",
        supersedes: String(firstReceipt.decisionId),
      },
      context,
    );
    expect(superseded).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const supersededData = record(Reflect.get(superseded, "data"));
    const secondReceipt = record(supersededData.receipt);
    expect(secondReceipt).toMatchObject({
      receiptId: "OD-002",
      supersedes: firstReceipt.decisionId,
    });
    expect(supersededData.recordsCount).toBe(2);

    const waitPromise = executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 5 },
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const byRelPath = await executeCommand(
      "view.decide",
      {
        harness,
        bundle: "2026-12-23/beta",
        key: "approve",
        revision: "r1",
        action: "approve",
      },
      context,
    );
    expect(byRelPath).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const betaReceipt = record(record(Reflect.get(byRelPath, "data")).receipt);
    expect(betaReceipt).toMatchObject({
      receiptId: "OD-001",
      bundleId: "notes:2026-12-23/beta",
      action: "approve",
    });

    const woken = await waitPromise;
    expect(woken.status).toBe("ok");
    const wokenData = record(Reflect.get(woken, "data"));
    expect(wokenData.waited).toBe(true);
    expect((wokenData.newRecords as Array<Record<string, unknown>>).map((r) => r.decisionId)).toEqual([betaReceipt.decisionId]);
  });
});

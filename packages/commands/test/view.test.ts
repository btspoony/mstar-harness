import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendOwnerDecision } from "@mstar-harness/engine/view";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { CommandDefinition, CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { getViewCommandDefinitions } from "../src/families/view.js";
import { selectExactViewBundle, type PacketCatalog } from "../src/view/decisions.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";
import { makeHarnessDir, sleep, writeFile } from "./view.test-support.js";

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("expected object value");
  return value as Record<string, unknown>;
}

function dataOf(value: unknown): Record<string, unknown> {
  return record(Reflect.get(value, "data"));
}

function receiptOf(value: unknown): Record<string, unknown> {
  return record(dataOf(value).receipt);
}

function ids(value: unknown, key: string): unknown[] {
  return (value as Array<Record<string, unknown>>).map((entry) => entry[key]);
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
  return makeHarnessDir("mstar-view-family-", cleanup);
}

function emptyDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mstar-view-no-root-"));
  cleanup.push(dir);
  return dir;
}

function contractFile(key: string, title: string, prompt: string, body: string): string {
  return `---
revision: r1
decisions:
  - key: ${key}
    title: ${title}
    prompt: ${prompt}
    options:
      - id: A
        label: Option A
        recommended: true
---
# ${body}
`;
}

function decisionHarness(): string {
  const harness = harnessRoot();
  for (const [bundle, title] of [["alpha", "Deciding Shared Review"], ["beta", "Shared Review Plan"]] as const) {
    writeFile(
      harness,
      `notes/2026-12-23/${bundle}/goal-contract.md`,
      contractFile(`${bundle}-choice`, `${bundle} choice`, `Pick ${bundle}.`, title),
    );
  }
  return harness;
}

function decisionRecord(
  bundleDir: string,
  bundleId: string,
  decisionKey: string,
  action: string,
  extra: { selectedOption?: string } = {},
) {
  return appendOwnerDecision(bundleDir, { bundleId, decisionKey, targetRevision: "r1", action, ...extra });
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
      ["bind", "bundle", "embed", "file", "frameAncestors", "harness", "lang", "open", "port", "qr", "readOnly", "target", "trustProxy"].sort(),
    );
    const flags = Object.fromEntries(serve.cli.options.map((option) => [option.key, option.flags]));
    for (const [key, flag] of [
      ["bind", "--bind"],
      ["port", "--port"],
      ["target", "--target"],
      ["file", "--file"],
      ["lang", "--lang"],
      ["open", "--open"],
      ["qr", "--qr"],
      ["readOnly", "--read-only"],
      ["trustProxy", "--trust-proxy"],
      ["harness", "--harness"],
    ] as const) {
      expect(flags[key]).toContain(flag);
    }

    const defaults = record(serve.input.parse({}));
    expect(defaults).toMatchObject({
      bind: "127.0.0.1",
      port: 0,
      lang: "auto",
      open: false,
      qr: false,
      readOnly: false,
    });
    expect(defaults.harness).toBeUndefined();
    expect(defaults.trustProxy).toBeUndefined();
    expect(serve.input.safeParse({ trustProxy: "review.example.com" }).success).toBe(true);
    expect(serve.input.safeParse({ trustProxy: true }).success).toBe(false);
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
    for (const [key, flag] of [
      ["pending", "--pending"],
      ["bundle", "--bundle"],
      ["wait", "--wait"],
      ["timeout", "--timeout"],
      ["since", "--since"],
      ["harness", "--harness"],
    ] as const) {
      expect(flags[key]).toContain(flag);
    }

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

  test("the retired dashboard command is absent while view serve stays published", () => {
    const definitions = getCommandDefinitions();
    expect(definitions.some((entry) => entry.id === "dashboard")).toBe(false);
    expect(definitions.some((entry) => entry.cli.path.join(" ") === "dashboard")).toBe(false);
    const serve = definitions.find((entry) => entry.id === "view.serve");
    expect(serve?.cli.path).toEqual(["view", "serve"]);
    expect(serve?.cli.options.some((option) => option.flags.includes("--embed"))).toBe(true);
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
    const serve = (args: Record<string, unknown> = {}, ctx = context) =>
      executeCommand("view.serve", { harness, ...args }, ctx);

    const first = await serve();
    const second = await serve();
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

    const lan = await serve({ bind: "lan" });
    expect(lan.status).toBe("ok");
    expect(fake.starts).toHaveLength(2);

    const readOnly = await serve({ readOnly: true });
    expect(readOnly.status).toBe("ok");
    expect(fake.starts).toHaveLength(3);
    expect(fake.starts[2]).toMatchObject({ harnessDir: harness, readOnly: true });

    const targetedArgs = { target: "notes:2026-12-23/alpha", file: "goal-contract.md", lang: "en", trustProxy: "review.example.com" };
    const targeted = await serve(targetedArgs);
    expect(targeted.status).toBe("ok");
    expect(fake.starts).toHaveLength(4);
    expect(fake.starts[3]).toMatchObject({
      harnessDir: harness,
      target: "notes:2026-12-23/alpha",
      file: "goal-contract.md",
      lang: "en",
      trustProxy: [{ host: "review.example.com", port: null, scheme: null }],
    });

    const reused = await serve(targetedArgs);
    expect(reused.status).toBe("ok");
    expect(fake.starts).toHaveLength(4);

    const reordered = await serve({ ...targetedArgs, trustProxy: "review.example.com,review.example.com" });
    expect(reordered.status).toBe("ok");
    expect(fake.starts).toHaveLength(4);

    const differentProxy = await serve({ ...targetedArgs, trustProxy: "other.example.com" });
    expect(differentProxy.status).toBe("ok");
    expect(fake.starts).toHaveLength(5);

    const differentFile = await serve({ ...targetedArgs, file: "prototypes/p2.html" });
    expect(differentFile.status).toBe("ok");
    expect(fake.starts).toHaveLength(6);

    const other = effects();
    const fresh = await serve({}, invocation(process.cwd(), other));
    expect(fresh.status).toBe("ok");
    expect(other.starts).toHaveLength(1);
  });

  test("refuses bare --trust-proxy and invalid allowlist entries before starting a listener", async () => {
    const harness = harnessRoot();
    const fake = effects();
    const context = invocation(process.cwd(), fake);
    const bare = await executeCommand("view.serve", { harness, trustProxy: true }, context);
    expect(bare.status).toBe("usage");
    expect(Reflect.get(bare, "code")).toBe("command.invalid-input");
    expect(String(record(record(bare).details).recovery)).toMatch(/--trust-proxy|--help/);
    for (const trustProxy of ["*,review.example.com", "review.example.com/path", "ftp://review.example.com", "review.example.com:70000"]) {
      const result = await executeCommand("view.serve", { harness, trustProxy }, context);
      expect(result.status, JSON.stringify(trustProxy)).toBe("usage");
      expect(Reflect.get(result, "code")).toBe("command.invalid-input");
      const details = record(result).details;
      const recovery = record(details).recovery;
      expect(typeof recovery).toBe("string");
      expect(String(recovery)).toContain("--trust-proxy");
    }
    expect(fake.starts).toHaveLength(0);

    const disabled = await executeCommand("view.serve", { harness, trustProxy: "" }, context);
    expect(disabled.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.starts[0]).toMatchObject({ trustProxy: [] });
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
    const serve = (args: Record<string, unknown> = {}) => executeCommand("view.serve", { harness, ...args }, context);

    const first = await serve();
    expect(first.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.closed).toEqual([]);

    const failedOpen = await serve({ open: true });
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

    const reused = await serve();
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
    writeFile(harness, "notes/2026-12-23/standalone.md", "# Standalone\n");
    writeFile(harness, "evidence/run-1/manifest.json", JSON.stringify({ verdict: "pass", checkpoints: ["cp-1"] }));
    writeFile(harness, "evidence/run-1/report.md", "# Report\n");
    const alphaDir = join(harness, "notes/2026-12-23/alpha");
    decisionRecord(alphaDir, "notes:2026-12-23/alpha", "alpha-choice", "select", { selectedOption: "A" });
    decisionRecord(alphaDir, "notes:2026-12-23/alpha", "approve", "request-changes");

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

    const first = decisionRecord(alphaDir, "notes:2026-12-23/alpha", "alpha-choice", "select", { selectedOption: "A" });
    const second = decisionRecord(alphaDir, "notes:2026-12-23/alpha", "approve", "approve");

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
    const immediateData = dataOf(immediate);
    expect(immediateData.waited).toBe(false);
    expect(ids(immediateData.newRecords, "receiptId")).toEqual([second.receiptId]);

    const immediatePending = await executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/alpha", wait: true, pending: true, since: first.receiptId, timeout: 5 },
      context,
    );
    expect(immediatePending.status).toBe("ok");
    const immediatePendingData = dataOf(immediatePending);
    expect(immediatePendingData.records).toEqual([]);
    expect(ids(immediatePendingData.newRecords, "receiptId")).toEqual([second.receiptId]);

    const betaDir = join(harness, "notes/2026-12-23/beta");
    const waitPromise = executeCommand(
      "view.decisions",
      { harness, bundle: "notes:2026-12-23/beta", wait: true, timeout: 5 },
      context,
    );
    await sleep(120);
    const appended = decisionRecord(betaDir, "notes:2026-12-23/beta", "beta-choice", "select", { selectedOption: "A" });
    const woken = await waitPromise;
    expect(woken.status).toBe("ok");
    const wokenData = dataOf(woken);
    expect(wokenData.waited).toBe(true);
    expect(ids(wokenData.newRecords, "decisionId")).toEqual([appended.decisionId]);
    expect(ids(wokenData.decisions, "decisionKey")).not.toContain("beta-choice");

    const newBundleWait = executeCommand(
      "view.decisions",
      { harness, wait: true, timeout: 5 },
      context,
    );
    await sleep(120);
    const gammaDir = join(harness, "notes/2026-12-23/gamma");
    writeFile(harness, "notes/2026-12-23/gamma/goal-contract.md", "---\nrevision: r1\n---\n# Gamma\n");
    const gammaReceipt = decisionRecord(gammaDir, "notes:2026-12-23/gamma", "approve", "approve");
    const gammaWoken = await newBundleWait;
    expect(gammaWoken.status).toBe("ok");
    const gammaData = dataOf(gammaWoken);
    expect(gammaData.waited).toBe(true);
    expect(ids(gammaData.newRecords, "decisionId")).toEqual([gammaReceipt.decisionId]);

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
    await sleep(120);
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
    const seeded = decisionRecord(join(harness, "notes/2026-12-23/alpha"), "notes:2026-12-23/alpha", "alpha-choice", "select", { selectedOption: "A" });
    expect(seeded.receiptId).toBe("OD-001");
    const context = invocation(process.cwd(), effects());
    const full = await executeCommand("view.decisions", { harness }, context);
    expect(full.status).toBe("ok");
    const data = dataOf(full);
    const records = data.records as Array<Record<string, unknown>>;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      receiptId: "OD-001",
      decisionId: seeded.decisionId,
      bundleId: "notes:2026-12-23/alpha",
    });
    expect(Object.hasOwn(data, "allDecisions")).toBe(false);
    expect(ids(data.decisions, "decisionKey")).not.toContain("alpha-choice");
    expect(ids(data.decisions, "decisionKey")).toContain("beta-choice");

    const pending = await executeCommand("view.decisions", { harness, pending: true }, context);
    expect(dataOf(pending).records).toEqual([]);
  });

  test("view decisions excludes iteration packets and stays pending-only under --pending", async () => {
    const harness = decisionHarness();
    writeFile(
      harness,
      "iterations/iter-1/direction-lock.md",
      contractFile("iter-1-choice", "Iteration Choice", "Pick an iteration option.", "Iteration Lock"),
    );
    decisionRecord(join(harness, "iterations/iter-1"), "iterations:iter-1", "iter-1-choice", "select", { selectedOption: "A" });
    const context = invocation(process.cwd(), effects());
    const full = await executeCommand("view.decisions", { harness }, context);
    expect(full.status).toBe("ok");
    const data = dataOf(full);
    const decisions = data.decisions as Array<Record<string, unknown>>;
    expect(decisions.every((decision) => decision.bundleId !== "iterations:iter-1")).toBe(true);
    expect(decisions.some((decision) => decision.decisionKey === "iter-1-choice")).toBe(false);
    expect(data.records).toEqual([]);

    const pending = await executeCommand("view.decisions", { harness, pending: true }, context);
    expect(dataOf(pending).records).toEqual([]);
  });

  test("view decisions --pending exposes supersedesDecisionId and priorRevision for a revised decision", async () => {
    const harness = decisionHarness();
    const alphaDir = join(harness, "notes/2026-12-23/alpha");
    const first = decisionRecord(alphaDir, "notes:2026-12-23/alpha", "alpha-choice", "select", { selectedOption: "A" });
    writeFile(
      harness,
      "notes/2026-12-23/alpha/goal-contract.md",
      contractFile("alpha-choice", "alpha choice", "Pick alpha.", "Deciding Shared Review").replace("revision: r1", "revision: r2"),
    );
    const context = invocation(process.cwd(), effects());
    const pending = await executeCommand("view.decisions", { harness, pending: true }, context);
    expect(pending.status).toBe("ok");
    const decisions = dataOf(pending).decisions as Array<Record<string, unknown>>;
    const revised = decisions.find((decision) => decision.decisionKey === "alpha-choice");
    expect(revised).toBeDefined();
    expect(revised?.targetRevision).toBe("r2");
    expect(revised?.supersedesDecisionId).toBe(first.decisionId);
    expect(revised?.priorRevision).toBe("r1");
  });
});

describe("view serve language preference resolution", () => {
  test("passes resolved global config language and separates listener keys when config changes", async () => {
    const harness = harnessRoot();
    writeFile(isolatedHome, ".mstar/config.ini", "[language]\nprocess=zh\n");
    const fake = effects();
    const context = invocation(process.cwd(), fake);

    const first = await executeCommand("view.serve", { harness }, context);
    expect(first.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);
    expect(fake.starts[0]).toMatchObject({ harnessDir: harness, lang: "zh" });

    const reused = await executeCommand("view.serve", { harness, lang: "auto" }, context);
    expect(reused.status).toBe("ok");
    expect(fake.starts).toHaveLength(1);

    writeFile(harness, "config.ini", "[language]\nprocess=en\n");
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
    for (const token of [
      "MSTAR_PROCESS_LANG",
      "config.ini",
      ".mstarc",
      "mstar view serve --lang",
      "mstar harness config --process-lang",
    ]) {
      expect(recovery).toContain(token);
    }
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
    writeFile(harness, "notes/2026-12-23/standalone.md", "# Standalone\n");
    writeFile(
      harness,
      "evidence/2026-12-23/alpha/goal-contract.md",
      contractFile("ev-choice", "ev choice", "Pick ev.", "Evidence Alpha"),
    );
    writeFile(
      harness,
      "iterations/iter-1/direction-lock.md",
      contractFile("iter-choice", "iter choice", "Pick iter.", "Iteration"),
    );

    for (const [label, args, code] of [
      ["fuzzy title", { bundle: "Deciding Shared Review", key: "alpha-choice", revision: "r1", action: "select", option: "A" }, "view.target-not-found"],
      ["file path selector", { bundle: "notes:2026-12-23/alpha/goal-contract.md", key: "alpha-choice", revision: "r1", action: "select", option: "A" }, "view.target-not-found"],
      ["iteration packet", { bundle: "iterations:iter-1", key: "iter-choice", revision: "r1", action: "select", option: "A" }, "view.iterations-read-only"],
      ["standalone note", { bundle: "notes:2026-12-23/standalone.md", key: "approve", revision: "r1", action: "approve" }, "view.standalone-browse-only"],
      ["stale revision", { bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r9", action: "select", option: "A" }, "view.stale-decision"],
      ["invalid option", { bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "NOPE" }, "view.invalid-action"],
    ] as const) {
      const refused = await executeCommand("view.decide", { harness, ...args }, context);
      expect(refused, label).toMatchObject({ status: "refused", code, exitCode: 1 });
    }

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


    const first = await executeCommand(
      "view.decide",
      { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A" },
      context,
    );
    expect(first.status).toBe("ok");
    const firstReceipt = receiptOf(first);

    for (const extra of [{ supersedes: "dec-does-not-exist" }, {}] as const) {
      const refused = await executeCommand(
        "view.decide",
        { harness, bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A", ...extra },
        context,
      );
      expect(refused).toMatchObject({ status: "refused", code: "view.unknown-supersedes", exitCode: 1 });
      const recovery = String(record(refused.details).recovery);
      expect(recovery).toContain("mstar view decisions --pending");
      expect(recovery).toContain("supersedesDecisionId");
      expect(recovery).toContain("--supersedes");
    }
    expect(typeof firstReceipt.decisionId).toBe("string");
  });

  test("view.decide records decisions by exact bundleId and unique relPath, supports supersede, and wakes view decisions --wait", async () => {
    const harness = decisionHarness();
    const context = invocation(process.cwd(), effects());

    const decide = (args: Record<string, unknown>) => executeCommand("view.decide", { harness, ...args }, context);

    const byId = await decide({ bundle: "notes:2026-12-23/alpha", key: "alpha-choice", revision: "r1", action: "select", option: "A", note: "looks good" });
    expect(byId).toMatchObject({
      version: 1,
      command: "view.decide",
      status: "ok",
      code: "view.decided",
      exitCode: 0,
    });
    const byIdData = dataOf(byId);
    const firstReceipt = receiptOf(byId);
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

    const superseded = await decide({
      bundle: "notes:2026-12-23/alpha",
      key: "alpha-choice",
      revision: "r1",
      action: "select",
      option: "A",
      note: "confirmed",
      supersedes: String(firstReceipt.decisionId),
    });
    expect(superseded).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const supersededData = dataOf(superseded);
    const secondReceipt = receiptOf(superseded);
    expect(secondReceipt).toMatchObject({ receiptId: "OD-002", supersedes: firstReceipt.decisionId });
    expect(supersededData.recordsCount).toBe(2);

    const waitPromise = executeCommand("view.decisions", { harness, bundle: "notes/2026-12-23/beta", wait: true, timeout: 5 }, context);
    await sleep(120);
    const byRelPath = await decide({ bundle: "2026-12-23/beta", key: "approve", revision: "r1", action: "approve" });
    expect(byRelPath).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const betaReceipt = receiptOf(byRelPath);
    expect(betaReceipt).toMatchObject({ receiptId: "OD-001", bundleId: "notes:2026-12-23/beta", action: "approve" });

    const woken = await waitPromise;
    expect(woken.status).toBe("ok");
    const wokenData = dataOf(woken);
    expect(wokenData.waited).toBe(true);
    expect(ids(wokenData.newRecords, "decisionId")).toEqual([betaReceipt.decisionId]);
  });
});
